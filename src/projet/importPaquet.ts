/**
 * Import d'un paquet .zip dans un projet : contrôle, fusion, rangement des photos.
 * Partagé par l'import manuel (écran Échanges) et la collecte du transit SharePoint (lot 5).
 */
import { controlerDonnees, fusionner, type ResultatFusion } from '../domaine/fusion';
import { estCodeNiveauAutorise } from '../domaine/niveaux';
import { calculerEmpreinte, type EspaceProjet } from './EspaceProjet';
import { lireEnTete, lirePhotos, type EnTetePaquet } from './paquet';

export interface ImportPrepare {
  entete: EnTetePaquet;
  fusion: ResultatFusion;
  /** Rien à importer : tout le contenu du paquet est déjà présent. */
  rien: boolean;
  /**
   * Photos déjà présentes dont le fichier n'a pas la taille attendue (fichier tronqué par
   * l'ancienne lecture des paquets, incident du 09/12/2026) : le paquet en fournit une copie saine.
   */
  aReparer: Set<string>;
}

/** Photos du paquet déjà présentes sur l'appareil, mais dont le fichier rangé n'a pas la bonne taille. */
async function photosAReparer(espace: EspaceProjet, paquet: EnTetePaquet): Promise<Set<string>> {
  const locales = new Map(espace.donnees().photos.map((p) => [p.id, p]));
  const ids = new Set<string>();
  for (const p of paquet.donnees.photos ?? []) {
    const locale = locales.get(p.id);
    if (!locale || locale.empreinte !== p.empreinte) continue;
    const taille = await espace
      .lirePhoto(locale)
      .then((f) => f.size)
      .catch(() => -1);
    if (taille !== p.taille) ids.add(p.id);
  }
  return ids;
}

/** Erreur en cours d'import : ce qui a déjà été rangé est conservé (compte rendu partiel). */
export class ErreurImport extends Error {
  constructor(
    message: string,
    readonly compteRendu: string[],
  ) {
    super(message);
    this.name = 'ErreurImport';
  }
}

/** Lit l'en-tête du paquet, vérifie qu'il concerne ce projet et calcule la fusion (sans rien écrire). */
export async function preparerImport(espace: EspaceProjet, paquet: Blob): Promise<ImportPrepare> {
  const entete = await lireEnTete(paquet);
  if (entete.manifeste.projet.id !== espace.projet.id) {
    throw new Error(`Ce paquet concerne un autre projet : « ${entete.manifeste.projet.nom} » (${entete.manifeste.projet.dossier}).`);
  }
  const problemes = controlerDonnees(entete.donnees, estCodeNiveauAutorise);
  if (problemes.length) {
    throw new Error(`Paquet refusé : données non conformes (${problemes.slice(0, 5).join(' ; ')}${problemes.length > 5 ? '…' : ''}). Rien n'a été importé.`);
  }
  const fusion = fusionner(espace.donnees(), entete.donnees);
  const aReparer = await photosAReparer(espace, entete);
  const rien =
    fusion.niveaux.length + fusion.plans.length + fusion.locaux.length + fusion.reperes.length +
      fusion.photosNouvelles.length + fusion.photosModifiees.length + aReparer.size === 0;
  return { entete, fusion, rien, aReparer };
}

/** Applique la fusion et range les photos du paquet. Renvoie le compte rendu. */
export async function executerImport(
  espace: EspaceProjet,
  paquet: Blob,
  nomPaquet: string,
  prepare: ImportPrepare,
  auteur: string,
  progression: (texte: string) => void,
): Promise<string[]> {
  const { entete, fusion, aReparer } = prepare;
  const compteRendu: string[] = [];
  try {
    progression('Mise à jour des plans, locaux et repères…');
    // Photos dont l'image a changé sur l'autre appareil (photo tournée) : fichier à remplacer.
    const empreintesAvant = new Map(espace.photos.map((p) => [p.id, p.empreinte]));
    const aRemplacer = new Map(fusion.photosModifiees.filter((p) => empreintesAvant.get(p.id) !== p.empreinte).map((p) => [p.id, p]));
    compteRendu.push(...(await espace.appliquerFusion(fusion, (id) => entete.pdfs.get(id), auteur)));
    const voulues = new Map(fusion.photosNouvelles.map((p) => [p.id, p]));
    // Photos déjà connues, annotées ou dotées d'une note vocale sur l'autre appareil : seuls
    // leurs fichiers annexes sont repris du paquet.
    const annexes = new Set(fusion.photosModifiees.filter((p) => p.annotations?.length || p.noteVocale).map((p) => p.id));
    let faites = 0;
    let reparees = 0;
    const debut = performance.now();
    // Le fichier reçu doit être exactement celui pris sur l'autre appareil (même empreinte).
    const controler = async (id: string, fichier: Blob, empreinte: string) => {
      if ((await calculerEmpreinte(fichier)) !== empreinte) {
        throw new Error(`Le fichier de la photo ${id.slice(0, 8)} est abîmé dans le paquet (empreinte différente). Refaites le paquet sur le téléphone.`);
      }
    };
    if (voulues.size || annexes.size || aReparer.size || aRemplacer.size) {
      await lirePhotos(paquet, new Set([...voulues.keys(), ...annexes, ...aReparer, ...aRemplacer.keys()]), async (id, fichier, miniature, recues) => {
        const nouvelleImage = aRemplacer.get(id);
        if (nouvelleImage) {
          await controler(id, fichier, nouvelleImage.empreinte);
          await espace.remplacerImage(id, { jpeg: fichier, miniature, largeur: nouvelleImage.largeur, hauteur: nouvelleImage.hauteur });
        }
        if (aReparer.has(id)) {
          const meta = entete.donnees.photos.find((p) => p.id === id)!;
          await controler(id, fichier, meta.empreinte);
          await espace.reparerFichierPhoto(id, fichier);
          reparees++;
        }
        if (annexes.has(id)) {
          await espace.ecrireAnnexesImportees(id, recues);
          return;
        }
        if (!voulues.has(id)) return;
        await controler(id, fichier, voulues.get(id)!.empreinte);
        await espace.ajouterPhotoImportee(voulues.get(id)!, fichier, miniature, recues);
        voulues.delete(id);
        faites++;
        progression(`Photos rangées : ${faites}/${fusion.photosNouvelles.length}`);
      });
    }
    if (faites) {
      compteRendu.unshift(
        `${faites} photo${faites > 1 ? 's' : ''} rangée${faites > 1 ? 's' : ''} en ${((performance.now() - debut) / 1000).toFixed(0)} s`,
      );
    }
    if (reparees) {
      compteRendu.push(`${reparees} photo${reparees > 1 ? 's' : ''} incomplète${reparees > 1 ? 's' : ''} (import interrompu précédent) réparée${reparees > 1 ? 's' : ''}`);
    }
    if (voulues.size) {
      compteRendu.push(
        `Attention : ${voulues.size} photo(s) décrite(s) dans le paquet sans leur fichier (déjà transmises dans un paquet précédent non importé ?). Sur le téléphone, réexportez en cochant « inclure aussi les photos déjà exportées ».`,
      );
    }
    compteRendu.unshift(`Paquet importé : ${nomPaquet}`);
    return compteRendu;
  } catch (e) {
    throw new ErreurImport(e instanceof Error ? e.message : String(e), compteRendu);
  }
}
