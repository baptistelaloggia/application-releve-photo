/**
 * Paquets .zip d'échange entre appareils (lot 4, CONCEPTION §A.4-4 et §A.6 quinquies).
 *
 * Contenu, dans cet ordre (l'import lit chaque fichier à part, d'après le répertoire central du zip,
 * sans charger le paquet en mémoire) :
 *   manifeste.json            projet, sens, auteur, date
 *   donnees.json              niveaux, plans, locaux, repères (+ photos pour un retour de terrain)
 *   plans/{id}.pdf            plan courant de chaque niveau
 *   miniatures/{id}.jpg       pour chaque photo transmise, sa miniature,
 *   annotees/{id}.jpg         sa copie annotée (s'il y a des annotations),
 *   notes/{id}.m4a|webm|ogg   sa note vocale (s'il y en a une)…
 *   photos/{id}.jpg|mp4|webm  …puis la photo ou la vidéo elle-même
 *
 * Le paquet est écrit au fil de l'eau dans le stockage interne du navigateur, puis proposé
 * au téléchargement ou au partage : 300 photos (environ 400 Mo) ne passent jamais en mémoire.
 */
import { inflateSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { dateLocale } from '../domaine/nommage';
import type { DonneesProjet } from '../domaine/fusion';
import type { Photo, Projet } from '../domaine/types';
import { extensionPhoto, type AnnexesRecues, type EspaceProjet } from './EspaceProjet';

export const FORMAT_PAQUET = 'releve-photo-paquet';
export const VERSION_PAQUET = 1;

/** « vers-telephone » : plans, locaux et repères pour une visite ; « vers-serveur » : retour de terrain, avec les photos. */
export type SensPaquet = 'vers-telephone' | 'vers-serveur';

export interface Manifeste {
  format: typeof FORMAT_PAQUET;
  version: number;
  sens: SensPaquet;
  projet: Projet;
  creeLe: string;
  creePar: string;
  nbPhotos: number;
}

export interface EnTetePaquet {
  manifeste: Manifeste;
  donnees: DonneesProjet;
  pdfs: Map<string, Blob>;
}

const encodeur = new TextEncoder();

/** Nom du fichier : « 2026-XXX_Nom_retour-terrain_2026-11-13_1430.zip ». */
function nomPaquet(projet: Projet, sens: SensPaquet, d = new Date()) {
  const heure = `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  return `${projet.dossier}_${sens === 'vers-telephone' ? 'pour-telephone' : 'retour-terrain'}_${dateLocale(d)}_${heure}.zip`;
}

/** Destination du paquet en cours d'écriture. */
interface Sortie {
  ecrire(morceau: Uint8Array): Promise<void>;
  terminer(): Promise<File>;
  abandonner(): Promise<void>;
}

/**
 * Écriture dans le stockage interne du navigateur (sans limite de mémoire). Chaque export a son
 * propre fichier temporaire : un fichier resté verrouillé par un essai précédent (double clic,
 * export interrompu) ne bloque plus le suivant (« NoModificationAllowedError », 16/11/2026).
 * Renvoie null si ce stockage est indisponible.
 */
async function sortieInterne(nom: string): Promise<Sortie | null> {
  try {
    const dossier = await (await navigator.storage.getDirectory()).getDirectoryHandle('paquets', { create: true });
    for await (const ancien of dossier.keys()) await dossier.removeEntry(ancien).catch(() => undefined);
    const handle = await dossier.getFileHandle(`${Date.now()}-${crypto.randomUUID().slice(0, 8)}.zip`, { create: true });
    const flux = await handle.createWritable();
    return {
      ecrire: (m) => flux.write(m as Uint8Array<ArrayBuffer>),
      terminer: async () => {
        await flux.close();
        return new File([await handle.getFile()], nom, { type: 'application/zip' });
      },
      abandonner: () => flux.abort().catch(() => undefined),
    };
  } catch {
    return null;
  }
}

/** Repli : paquet construit en mémoire (sans risque pour un paquet sans photos). */
function sortieMemoire(nom: string): Sortie {
  const morceaux: Uint8Array[] = [];
  return {
    ecrire: async (m) => void morceaux.push(m),
    terminer: async () => new File(morceaux as Uint8Array<ArrayBuffer>[], nom, { type: 'application/zip' }),
    abandonner: async () => void (morceaux.length = 0),
  };
}

/**
 * Prépare un paquet. photosATransmettre : pour un retour de terrain, les photos dont le JPEG est
 * joint (les autres ne sont transmises que par leurs données : classement, commentaire).
 */
export async function exporterPaquet(
  espace: EspaceProjet,
  sens: SensPaquet,
  auteur: string,
  photosATransmettre: Photo[],
  progression: (texte: string) => void,
): Promise<{ fichier: File; nom: string; enMemoire: boolean; incident?: string }> {
  const nom = nomPaquet(espace.projet, sens);
  progression('Préparation du paquet…');
  const interne = await sortieInterne(nom);
  if (interne) {
    try {
      return { ...(await construirePaquet(espace, sens, auteur, photosATransmettre, progression, interne, nom)), enMemoire: false };
    } catch (e) {
      // Le stockage interne du navigateur a refusé l'écriture (constaté le 16/11/2026 sur un PC :
      // « NoModificationAllowedError ») : nouvel essai, le paquet étant construit en mémoire.
      if (!(e instanceof DOMException)) throw e;
      progression('Nouvel essai, en mémoire…');
      const r = await construirePaquet(espace, sens, auteur, photosATransmettre, progression, sortieMemoire(nom), nom);
      return { ...r, enMemoire: true, incident: `${e.name} : ${e.message}` };
    }
  }
  return { ...(await construirePaquet(espace, sens, auteur, photosATransmettre, progression, sortieMemoire(nom), nom)), enMemoire: true };
}

async function construirePaquet(
  espace: EspaceProjet,
  sens: SensPaquet,
  auteur: string,
  photosATransmettre: Photo[],
  progression: (texte: string) => void,
  sortie: Sortie,
  nom: string,
): Promise<{ fichier: File; nom: string }> {

  // Le zip produit ses morceaux au fil de l'eau ; on les écrit dans l'ordre, et l'on attend
  // l'écriture après chaque fichier pour ne pas accumuler les données en mémoire.
  let ecritures: Promise<void> = Promise.resolve();
  let erreur: unknown = null;
  const zip = new Zip((e, morceau) => {
    if (e) erreur = e;
    else ecritures = ecritures.then(() => sortie.ecrire(morceau));
  });
  const ajouter = async (chemin: string, contenu: Uint8Array, compresser: boolean) => {
    const f = compresser ? new ZipDeflate(chemin, { level: 6 }) : new ZipPassThrough(chemin);
    zip.add(f);
    f.push(contenu, true);
    await ecritures;
    if (erreur) throw erreur;
  };

  try {
    const avecPhotos = sens === 'vers-serveur';
    const donnees: DonneesProjet = { ...espace.donnees(), photos: avecPhotos ? espace.photos : [] };
    const manifeste: Manifeste = {
      format: FORMAT_PAQUET,
      version: VERSION_PAQUET,
      sens,
      projet: espace.projet,
      creeLe: new Date().toISOString(),
      creePar: auteur,
      nbPhotos: avecPhotos ? photosATransmettre.length : 0,
    };
    await ajouter('manifeste.json', encodeur.encode(JSON.stringify(manifeste, null, 2)), true);
    await ajouter('donnees.json', encodeur.encode(JSON.stringify(donnees)), true);
    for (const [i, plan] of espace.plans.entries()) {
      progression(`Plans : ${i + 1}/${espace.plans.length}`);
      await ajouter(`plans/${plan.id}.pdf`, new Uint8Array(await (await espace.lirePlan(plan)).arrayBuffer()), false);
    }
    if (avecPhotos) {
      for (const [i, photo] of photosATransmettre.entries()) {
        progression(`Photos : ${i + 1}/${photosATransmettre.length}`);
        const miniature = await espace.lireMiniature(photo).catch(() => null);
        if (miniature) await ajouter(`miniatures/${photo.id}.jpg`, new Uint8Array(await miniature.arrayBuffer()), false);
        const annotee = await espace.lireAnnotee(photo).catch(() => null);
        if (annotee) await ajouter(`annotees/${photo.id}.jpg`, new Uint8Array(await annotee.arrayBuffer()), false);
        const note = await espace.lireNoteVocale(photo).catch(() => null);
        if (note && photo.noteVocale) await ajouter(`notes/${photo.id}.${photo.noteVocale.extension}`, new Uint8Array(await note.arrayBuffer()), false);
        await ajouter(`photos/${photo.id}.${extensionPhoto(photo)}`, new Uint8Array(await (await espace.lirePhoto(photo)).arrayBuffer()), false);
      }
    }
    zip.end();
    await ecritures;
    if (erreur) throw erreur;
    return { fichier: await sortie.terminer(), nom };
  } catch (e) {
    await sortie.abandonner();
    throw e;
  }
}

/** Une entrée du paquet, d'après le répertoire central du zip. */
interface EntreeZip {
  nom: string;
  methode: number;
  taille: number;
  tailleCompressee: number;
  decalage: number;
}

async function octets(paquet: Blob, debut: number, fin: number) {
  return new Uint8Array(await paquet.slice(debut, fin).arrayBuffer());
}

/**
 * Lit le répertoire central du zip (à la fin du fichier) : la liste des fichiers avec leur
 * taille et leur position. On ne lit donc jamais le contenu d'une photo pour trouver le
 * fichier suivant : une photo dont les octets ressemblent par hasard à un en-tête de zip
 * (« PK\x03\x04 ») ne peut plus dérégler la lecture, comme le faisait la lecture en continu.
 */
async function repertoireCentral(paquet: Blob): Promise<EntreeZip[]> {
  const pasUnZip = () => new Error("Ce fichier n'est pas un paquet .zip valide (fichier incomplet ou abîmé ?).");
  const t = paquet.size;
  const finDebut = Math.max(0, t - 22 - 65535);
  const fin = await octets(paquet, finDebut, t);
  const vf = new DataView(fin.buffer);
  let eocd = -1;
  for (let i = fin.length - 22; i >= 0; i--) {
    if (vf.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw pasUnZip();
  let nb = vf.getUint16(eocd + 10, true);
  let tailleRep = vf.getUint32(eocd + 12, true);
  let debutRep = vf.getUint32(eocd + 16, true);
  // Zip64 (paquet de plus de 4 Go ou de plus de 65 535 fichiers).
  if (eocd >= 20 && vf.getUint32(eocd - 20, true) === 0x07064b50) {
    const pos64 = Number(vf.getBigUint64(eocd - 20 + 8, true));
    const e64 = await octets(paquet, pos64, pos64 + 56);
    const v64 = new DataView(e64.buffer);
    if (v64.getUint32(0, true) !== 0x06064b50) throw pasUnZip();
    nb = Number(v64.getBigUint64(32, true));
    tailleRep = Number(v64.getBigUint64(40, true));
    debutRep = Number(v64.getBigUint64(48, true));
  }
  if (debutRep + tailleRep > t) throw pasUnZip();
  const rep = await octets(paquet, debutRep, debutRep + tailleRep);
  const v = new DataView(rep.buffer);
  const decodeur = new TextDecoder();
  const entrees: EntreeZip[] = [];
  let i = 0;
  for (let n = 0; n < nb; n++) {
    if (i + 46 > rep.length || v.getUint32(i, true) !== 0x02014b50) throw pasUnZip();
    const methode = v.getUint16(i + 10, true);
    let tailleCompressee = v.getUint32(i + 20, true);
    let taille = v.getUint32(i + 24, true);
    const lNom = v.getUint16(i + 28, true);
    const lExtra = v.getUint16(i + 30, true);
    const lComm = v.getUint16(i + 32, true);
    let decalage = v.getUint32(i + 42, true);
    const nom = decodeur.decode(rep.subarray(i + 46, i + 46 + lNom));
    // Champ supplémentaire zip64 : les valeurs à 0xFFFFFFFF y sont données sur 8 octets.
    let x = i + 46 + lNom;
    const finExtra = x + lExtra;
    while (x + 4 <= finExtra) {
      const id = v.getUint16(x, true);
      const l = v.getUint16(x + 2, true);
      if (id === 0x0001) {
        let k = x + 4;
        if (taille === 0xffffffff) (taille = Number(v.getBigUint64(k, true))), (k += 8);
        if (tailleCompressee === 0xffffffff) (tailleCompressee = Number(v.getBigUint64(k, true))), (k += 8);
        if (decalage === 0xffffffff) decalage = Number(v.getBigUint64(k, true));
      }
      x += 4 + l;
    }
    entrees.push({ nom, methode, taille, tailleCompressee, decalage });
    i = finExtra + lComm;
  }
  return entrees;
}

/** Contenu d'une entrée du paquet (lu à part, sans charger le reste du fichier). */
async function lireEntree(paquet: Blob, e: EntreeZip): Promise<Blob> {
  const entete = await octets(paquet, e.decalage, e.decalage + 30);
  const v = new DataView(entete.buffer);
  if (entete.length < 30 || v.getUint32(0, true) !== 0x04034b50) {
    throw new Error(`Paquet abîmé : en-tête introuvable pour « ${e.nom} ».`);
  }
  const debut = e.decalage + 30 + v.getUint16(26, true) + v.getUint16(28, true);
  const donnees = paquet.slice(debut, debut + e.tailleCompressee);
  if (donnees.size !== e.tailleCompressee) throw new Error(`Paquet incomplet : « ${e.nom} » est tronqué.`);
  if (e.methode === 0) return donnees;
  if (e.methode === 8) return new Blob([inflateSync(new Uint8Array(await donnees.arrayBuffer())) as Uint8Array<ArrayBuffer>]);
  throw new Error(`Paquet illisible : « ${e.nom} » utilise une compression inconnue (${e.methode}).`);
}

/**
 * Parcourt les fichiers du paquet, dans l'ordre où ils ont été écrits, et appelle surFichier
 * pour chacun. surNom permet d'ignorer un fichier sans le lire ; surFichier peut renvoyer
 * false pour arrêter la lecture.
 */
async function parcourir(
  paquet: Blob,
  surFichier: (nom: string, contenu: Blob) => Promise<boolean | void> | boolean | void,
  surNom?: (nom: string) => boolean,
) {
  for (const e of await repertoireCentral(paquet)) {
    if (e.nom.endsWith('/')) continue;
    if (surNom && !surNom(e.nom)) continue;
    let contenu: Blob;
    try {
      contenu = await lireEntree(paquet, e);
    } catch (err) {
      throw new Error(`Lecture de « ${e.nom} » impossible : ${err instanceof Error ? err.message : String(err)}`);
    }
    if ((await surFichier(e.nom, contenu)) === false) return;
  }
}

/** Lit l'en-tête du paquet (manifeste, données, plans), sans lire les photos. */
export async function lireEnTete(paquet: Blob): Promise<EnTetePaquet> {
  let manifeste: Manifeste | null = null;
  let donnees: DonneesProjet | null = null;
  const pdfs = new Map<string, Blob>();
  await parcourir(
    paquet,
    async (nom, contenu) => {
      if (nom === 'manifeste.json') manifeste = JSON.parse(await contenu.text());
      else if (nom === 'donnees.json') donnees = JSON.parse(await contenu.text());
      else if (nom.startsWith('plans/')) pdfs.set(nom.slice(6, -4), new Blob([contenu], { type: 'application/pdf' }));
    },
    (nom) => !/^(miniatures|annotees|notes|photos)\//.test(nom),
  );
  const m = manifeste as Manifeste | null;
  if (!m || m.format !== FORMAT_PAQUET || !donnees) {
    throw new Error("Ce fichier n'est pas un paquet de l'application Relevé photo.");
  }
  if (m.version > VERSION_PAQUET) {
    throw new Error("Ce paquet vient d'une version plus récente de l'application : mettez l'application à jour.");
  }
  return { manifeste: m, donnees, pdfs };
}

/** Identifiant d'un fichier du paquet : « photos/{id}.jpg » → id (les identifiants n'ont pas de point). */
const idFichier = (nom: string) => nom.slice(nom.indexOf('/') + 1).split('.')[0];

/**
 * Lit les photos du paquet et appelle surPhoto pour chaque photo voulue (avec sa miniature et
 * ses fichiers annexes), avec au plus `simultanees` enregistrements en cours.
 */
export async function lirePhotos(
  paquet: Blob,
  voulues: Set<string>,
  surPhoto: (id: string, fichier: Blob, miniature: Blob | null, annexes: AnnexesRecues) => Promise<void>,
  simultanees = 4,
): Promise<void> {
  const avant = new Map<string, { miniature?: Blob; annotee?: Blob; note?: Blob }>();
  const enCours = new Set<Promise<void>>();
  let erreur: unknown = null;
  await parcourir(paquet, async (nom, contenu) => {
    const dossier = nom.split('/')[0];
    const id = idFichier(nom);
    if (!voulues.has(id)) return;
    if (dossier === 'miniatures' || dossier === 'annotees' || dossier === 'notes') {
      const cle = dossier === 'miniatures' ? 'miniature' : dossier === 'annotees' ? 'annotee' : 'note';
      const type = dossier === 'notes' ? '' : 'image/jpeg';
      avant.set(id, { ...avant.get(id), [cle]: new Blob([contenu], { type }) });
      return;
    }
    if (dossier !== 'photos') return;
    const a = avant.get(id) ?? {};
    const tache = surPhoto(id, new Blob([contenu]), a.miniature ?? null, { annotee: a.annotee ?? null, note: a.note ?? null })
      .catch((e) => {
        erreur ??= e;
      })
      .finally(() => {
        avant.delete(id);
        enCours.delete(tache);
      });
    enCours.add(tache);
    while (enCours.size >= simultanees) await Promise.race(enCours);
    if (erreur) return false;
  });
  await Promise.all(enCours);
  if (erreur) throw erreur;
}

/*
 * Pas de bouton « Partager » : Chrome et Edge refusent de partager un fichier .zip
 * (« NotAllowedError », constaté le 16/11/2026 sur PC et sur Android ; le partage de
 * fichiers est limité aux images, vidéos, PDF et textes). Le paquet est téléchargé.
 */

export function telechargerPaquet(fichier: File, nom: string) {
  const url = URL.createObjectURL(fichier);
  const a = document.createElement('a');
  a.href = url;
  a.download = nom;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
