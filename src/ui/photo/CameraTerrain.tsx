import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Photo } from '../../domaine/types';
import type { EspaceProjet } from '../../projet/EspaceProjet';
import {
  cameraDisponible,
  fermerCamera,
  objectifsArriere,
  ouvrirCamera,
  prendrePhoto,
  regler,
  relireCapacites,
  retenirObjectif,
  texteErreurCamera,
  type Appareil,
} from '../../photo/camera';
import type { QuartDeTour } from '../../photo/compression';
import { analyserImage, luminositeVisee, SEUIL_SOMBRE, type AnalysePhoto } from '../../photo/nettete';
import {
  DEBIT_AUDIO,
  DEBIT_VIDEO,
  DUREE_MAX_VIDEO,
  demarrerEnregistrement,
  dureeLisible,
  enregistrementDisponible,
  formatVideo,
  type Enregistreur,
} from '../../photo/enregistrement';
import { retirerPhotosExportees } from '../../stockage/registre';
import { texteErreur } from '../commun';
import { useRetour } from '../retour';
import { EditeurAnnotations } from './EditeurAnnotations';
import { Miniature } from './Miniature';
import { MosaiquePhotos } from './MosaiquePhotos';
import { appliquerPhrase, BoutonDicter, compteRenduPhrase } from './Dictee';

interface Props {
  espace: EspaceProjet;
  auteur: string;
  /** Ce qui est photographié : « P012 · R+2 · SF202 SANIT. F » ou « Panier à classer ». */
  titre: string;
  /** Photos en cours de compression et d'enregistrement. */
  enAttente: number;
  /** Enregistre une photo ; renvoie la photo enregistrée (null en cas d'échec). */
  surCapture: (photo: Blob, source: 'appli' | 'appareil', prisLe: Date, nettete?: number, quart?: QuartDeTour) => Promise<Photo | null>;
  /** Après la suppression d'une photo floue depuis la visée. */
  surModifie?: () => void;
  /** Enregistre une vidéo. */
  surVideo: (video: Blob, source: 'appli' | 'appareil', prisLe: Date) => Promise<Photo | null>;
  surFermer: () => void;
  /** Reçoit la fonction de fermeture (pour le bouton Retour du téléphone). */
  fermeture?: MutableRefObject<(() => void) | null>;
  /**
   * Suivi dans le temps (lot 6), sur les repères de suivi seulement (20/11/2026) : photos du repère
   * proposées en calque, et celle affichée d'office (la plus récente d'un jour précédent).
   */
  calques?: Photo[];
  reference?: Photo | null;
}

type Mode = 'photo' | 'video';

/**
 * Visée plein écran : déclencheur, rafale, mode vidéo, retour au plan.
 * Après une prise de vue, trois raccourcis sur la dernière : « Annoter », « Note » (commentaire au
 * clavier) et « Dicter ». Les outils (lampe, flash, ×0,5) sont en bas à droite, sous le pouce.
 */
/** Durée pendant laquelle une photo nette reste figée à l'écran, pour vérification (09/12/2026 : 3 s). */
const DUREE_REVUE = 3000;

/**
 * Téléphone tenu en paysage alors que l'écran est resté en portrait (rotation automatique de
 * l'écran désactivée, 10/12/2026) : la photo doit être tournée d'un quart de tour.
 * Sur Android, l'accélération « avec gravité » pointe vers le haut : x ≈ +9,8 quand le haut du
 * téléphone est tourné vers la gauche, −9,8 vers la droite. [À VÉRIFIER sur le téléphone]
 */
function quartSelonGravite(g: { x: number; y: number } | null): QuartDeTour {
  if (!g) return 0;
  const angleEcran = screen.orientation?.angle ?? 0;
  if (angleEcran !== 0) return 0; // l'écran a tourné avec le téléphone : la visée est déjà droite
  if (Math.abs(g.x) < 5 || Math.abs(g.x) < Math.abs(g.y) * 1.3) return 0;
  return g.x > 0 ? -1 : 1;
}

/** Lampe, flash et grand angle : le dernier choix est repris à l'ouverture (préférence de l'appareil). */
interface OptionsCamera {
  torche: boolean;
  flash: boolean;
  grandAngle: boolean;
}
const CLE_OPTIONS = 'releve.camera.options';
function lireOptions(): OptionsCamera {
  try {
    const o = JSON.parse(localStorage.getItem(CLE_OPTIONS) ?? '{}') as Partial<OptionsCamera>;
    return { torche: o.torche === true, flash: o.flash === true, grandAngle: o.grandAngle === true };
  } catch {
    return { torche: false, flash: false, grandAngle: false };
  }
}
function ecrireOptions(o: Partial<OptionsCamera>) {
  try {
    localStorage.setItem(CLE_OPTIONS, JSON.stringify({ ...lireOptions(), ...o }));
  } catch {
    // Stockage indisponible (navigation privée…) : le choix vaut pour cette ouverture seulement.
  }
}

/** Photo qui vient d'être prise, figée à l'écran avec le verdict de netteté. */
interface Revue {
  numero: number;
  analyse: AnalysePhoto | null;
  /** Photo enregistrée (pour la supprimer si elle est floue). */
  photo: Promise<Photo | null>;
}

export function CameraTerrain({ espace, auteur, titre, enAttente, surCapture, surVideo, surFermer, surModifie, fermeture, calques = [], reference }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const appareil = useRef<Appareil | null>(null);
  const flux = useRef<MediaStream | null>(null);
  /** Objectif demandé (grand angle…) ; null : caméra arrière par défaut. */
  const [objectif, setObjectif] = useState<string | null | undefined>(undefined);
  const [objectifs, setObjectifs] = useState<MediaDeviceInfo[]>([]);
  const [capacites, setCapacites] = useState<Appareil['capacites'] | null>(null);
  const [torche, setTorche] = useState(false);
  const [flash, setFlash] = useState(() => lireOptions().flash);
  const [grandAngle, setGrandAngle] = useState(false);
  /** Lampe et zoom mémorisés : réappliqués une fois par ouverture, dès que la caméra les annonce. */
  const reapplique = useRef({ torche: false, zoom: false });
  const [sombre, setSombre] = useState(false);
  const gravite = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const mouvement = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (a?.x != null && a.y != null) gravite.current = { x: a.x, y: a.y };
    };
    window.addEventListener('devicemotion', mouvement);
    return () => window.removeEventListener('devicemotion', mouvement);
  }, []);
  const [mosaique, setMosaique] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useRetour(mosaique, () => setMosaique(false), 3);
  useRetour(note !== null, () => void enregistrerNote(), 4);
  const [revue, setRevue] = useState<Revue | null>(null);
  const toileRevue = useRef<HTMLCanvasElement>(null);
  const numeroRevue = useRef(0);
  const micro = useRef<MediaStream | null>(null);
  const [erreur, setErreur] = useState<string | null>(cameraDisponible() ? null : 'Caméra non disponible dans ce navigateur.');
  const [pret, setPret] = useState(false);
  const [prises, setPrises] = useState(0);
  const [eclair, setEclair] = useState(false);
  const [mode, setMode] = useState<Mode>('photo');
  const [derniere, setDerniere] = useState<Photo | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // Calque (repère de suivi) : photo choisie en transparence, la plus récente d'un jour précédent d'office.
  const [calqueId, setCalqueId] = useState<string | null>(reference?.id ?? null);
  const [choixCalque, setChoixCalque] = useState(false);
  const photoCalque = calques.find((p) => p.id === calqueId) ?? null;
  const [calque, setCalque] = useState<string | null>(null);
  const [opacite, setOpacite] = useState(0.4);
  useEffect(() => {
    setCalque(null);
    if (!photoCalque) return;
    let url: string | null = null;
    let annule = false;
    espace
      .lirePhoto(photoCalque)
      .then((b) => {
        if (annule) return;
        url = URL.createObjectURL(b);
        setCalque(url);
      })
      .catch(() => undefined);
    return () => {
      annule = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [espace, photoCalque?.id]);
  const [annoter, setAnnoter] = useState<Photo | null>(null);
  const [tournage, setTournage] = useState<{ debut: number; secondes: number } | null>(null);
  const enregistreur = useRef<{ rec: Enregistreur; prisLe: Date; minuteur: number } | null>(null);
  // Chaque appui sur le déclencheur est mis en file : aucun n'est perdu en rafale,
  // même si la photo précédente est encore en cours de prise.
  const file = useRef<Promise<void>>(Promise.resolve());
  const [enPrise, setEnPrise] = useState(0);

  useEffect(() => {
    if (!cameraDisponible()) return;
    let annule = false;
    setPret(false);
    ouvrirCamera(objectif)
      .then((a) => {
        if (annule) return fermerCamera(a.flux);
        appareil.current = a;
        flux.current = a.flux;
        setCapacites(a.capacites);
        setTorche(false);
        setGrandAngle(false);
        reapplique.current = { torche: false, zoom: false };
        if (video.current) {
          video.current.srcObject = a.flux;
          void video.current.play().then(() => {
            if (annule) return;
            setPret(true);
            // Lampe, flash et zoom : souvent annoncés seulement une fois les images reçues (Android).
            for (const delai of [300, 1200, 3000]) {
              window.setTimeout(() => {
                if (annule || appareil.current !== a) return;
                void relireCapacites(a).then((c) => !annule && setCapacites({ ...c }));
              }, delai);
            }
          });
        }
        // Les objectifs ne sont nommés qu'une fois la caméra autorisée.
        objectifsArriere()
          .then((o) => !annule && setObjectifs(o))
          .catch(() => undefined);
      })
      .catch((e) => !annule && setErreur(texteErreurCamera(e)));
    return () => {
      annule = true;
      fermerCamera(flux.current);
      appareil.current = null;
      flux.current = null;
    };
  }, [objectif]);
  useEffect(
    () => () => {
      enregistreur.current?.rec.annuler();
      fermerCamera(micro.current);
      micro.current = null;
    },
    [],
  );

  // Dernier mode utilisé (lampe, ×0,5) : réappliqué dès que la caméra l'annonce.
  useEffect(() => {
    const a = appareil.current;
    if (!a || !capacites) return;
    const o = lireOptions();
    if (o.torche && capacites.torche && !reapplique.current.torche) {
      reapplique.current.torche = true;
      void regler(a, { torche: true })
        .then(() => setTorche(true))
        .catch(() => undefined);
    }
    if (o.grandAngle && capacites.zoom && capacites.zoom.min < 1 && !reapplique.current.zoom) {
      reapplique.current.zoom = true;
      void regler(a, { zoom: capacites.zoom.min })
        .then(() => setGrandAngle(true))
        .catch(() => undefined);
    }
  }, [capacites]);

  // Messages passagers : effacés au bout de 5 s.
  useEffect(() => {
    if (!info) return;
    const m = window.setTimeout(() => setInfo(null), 5000);
    return () => window.clearTimeout(m);
  }, [info]);

  // Visée sombre : on conseille la lampe (photos floues en sous-sol, 09/12/2026).
  useEffect(() => {
    if (!pret) return;
    const toile = document.createElement('canvas');
    const minuteur = window.setInterval(() => {
      const l = video.current ? luminositeVisee(video.current, toile) : null;
      if (l !== null) setSombre(l < SEUIL_SOMBRE);
    }, 1000);
    return () => window.clearInterval(minuteur);
  }, [pret]);

  async function basculerTorche() {
    if (!appareil.current) return;
    try {
      await regler(appareil.current, { torche: !torche });
      setTorche(!torche);
      ecrireOptions({ torche: !torche });
    } catch {
      setInfo("La lampe n'a pas pu être allumée sur ce téléphone.");
    }
  }

  /** Grand angle : zoom 0,5× si la caméra le propose, sinon objectif arrière suivant. */
  async function basculerGrandAngle() {
    const a = appareil.current;
    if (!a) return;
    if (a.capacites.zoom && a.capacites.zoom.min < 1) {
      try {
        await regler(a, { zoom: grandAngle ? 1 : a.capacites.zoom.min });
        setGrandAngle(!grandAngle);
        ecrireOptions({ grandAngle: !grandAngle });
      } catch {
        setInfo("Le grand angle n'a pas pu être activé.");
      }
      return;
    }
    if (objectifs.length < 2) return;
    const i = objectifs.findIndex((o) => o.deviceId === a.objectif);
    const suivant = objectifs[(i + 1) % objectifs.length];
    retenirObjectif(suivant.deviceId);
    ecrireOptions({ grandAngle: suivant.deviceId !== objectifs[0].deviceId });
    setObjectif(suivant.deviceId);
  }
  /** Sans zoom au-dessous de 1 : le grand angle est un autre objectif arrière (le premier est l'objectif principal). */
  const autreObjectif = objectifs.findIndex((o) => o.deviceId === appareil.current?.objectif) > 0;
  const zoomGrandAngle = !!capacites?.zoom && capacites.zoom.min < 1;
  const grandAngleActif = zoomGrandAngle ? grandAngle : autreObjectif;

  /** Commentaire de la dernière photo, saisi au clavier : enregistré à la fermeture de la note. */
  async function enregistrerNote() {
    const texte = note;
    setNote(null);
    if (texte === null || !derniere) return;
    const actuelle = espace.photos.find((p) => p.id === derniere.id);
    if (!actuelle || (actuelle.commentaire ?? '') === texte.trim()) return;
    try {
      await espace.commenterPhoto(derniere.id, texte.trim());
      setDerniere(espace.photos.find((p) => p.id === derniere.id) ?? derniere);
      await retirerPhotosExportees(espace.projet.id, [derniere.id]);
    } catch (e) {
      setErreur(texteErreur(e));
    }
  }

  /** Fige la photo qui vient d'être prise et vérifie qu'elle n'est pas floue. */
  async function montrerRevue(blob: Blob, prisLe: Date, quart: QuartDeTour) {
    const numero = ++numeroRevue.current;
    let analyse: AnalysePhoto | null = null;
    try {
      const image = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      try {
        analyse = analyserImage(image);
        const t = toileRevue.current;
        if (t && numero === numeroRevue.current) {
          const e = Math.min(1, 1280 / Math.max(image.width, image.height));
          t.width = Math.round(image.width * e);
          t.height = Math.round(image.height * e);
          t.getContext('2d')?.drawImage(image, 0, 0, t.width, t.height);
        }
      } finally {
        image.close();
      }
    } catch {
      // Image illisible ici : enregistrée sans contrôle.
    }
    const photo = surCapture(blob, 'appli', prisLe, analyse?.nettete, quart);
    suivre(photo);
    if (numero !== numeroRevue.current) return;
    setRevue({ numero, analyse, photo });
    if (analyse?.floue) navigator.vibrate?.([80, 60, 80]);
    else window.setTimeout(() => setRevue((r) => (r?.numero === numero ? null : r)), DUREE_REVUE);
  }

  async function supprimerRevue() {
    const r = revue;
    setRevue(null);
    if (!r) return;
    const p = await r.photo;
    if (!p) return;
    try {
      await espace.supprimerPhoto(p.id);
      setPrises((n) => Math.max(0, n - 1));
      setDerniere((d) => (d?.id === p.id ? null : d));
      surModifie?.();
      setInfo('Photo floue supprimée : reprenez-la.');
    } catch (e) {
      setErreur(texteErreur(e));
    }
  }

  /** La dernière prise de vue, une fois enregistrée, reçoit les raccourcis « Annoter », « Note » et « Dicter ». */
  const suivre = (p: Promise<Photo | null>) => void p.then((ph) => ph && setDerniere(ph));

  function declencher() {
    if (!appareil.current || !video.current) return;
    const prisLe = new Date();
    // Orientation lue à l'appui, pas à la fin de la prise (le téléphone peut déjà bouger).
    const quart = quartSelonGravite(gravite.current);
    setEclair(true);
    window.setTimeout(() => setEclair(false), 120);
    navigator.vibrate?.(30);
    setEnPrise((n) => n + 1);
    file.current = file.current.then(async () => {
      try {
        if (!appareil.current || !video.current) return;
        const photo = await prendrePhoto(appareil.current, video.current, flash);
        await montrerRevue(photo, prisLe, quart);
        setPrises((n) => n + 1);
      } catch (e) {
        setErreur(texteErreurCamera(e));
      } finally {
        setEnPrise((n) => n - 1);
      }
    });
  }

  /** Mode vidéo : définition 720p (la photo garde la pleine résolution par ImageCapture). [À VÉRIFIER sur votre téléphone] */
  async function changerMode(m: Mode) {
    if (tournage || m === mode) return;
    setMode(m);
    const piste = flux.current?.getVideoTracks()[0];
    try {
      await piste?.applyConstraints(
        m === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : { width: { ideal: 1920 }, height: { ideal: 1440 } },
      );
    } catch {
      // Caméra qui refuse le changement : on garde la définition actuelle.
    }
  }

  async function demarrerVideo() {
    const piste = flux.current?.getVideoTracks()[0];
    if (!piste) return;
    setErreur(null);
    if (!micro.current) {
      try {
        micro.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      } catch {
        setErreur('Micro refusé : la vidéo sera enregistrée sans le son.');
      }
    }
    try {
      const pistes = new MediaStream([piste, ...(micro.current?.getAudioTracks() ?? [])]);
      const rec = demarrerEnregistrement(pistes, formatVideo(), { videoBitsPerSecond: DEBIT_VIDEO, audioBitsPerSecond: DEBIT_AUDIO * 2 });
      const debut = Date.now();
      const minuteur = window.setInterval(() => {
        const s = (Date.now() - debut) / 1000;
        setTournage({ debut, secondes: s });
        if (s >= DUREE_MAX_VIDEO) void arreterVideo();
      }, 250);
      enregistreur.current = { rec, prisLe: new Date(), minuteur };
      setTournage({ debut, secondes: 0 });
      navigator.vibrate?.(60);
    } catch (e) {
      setErreur(`Enregistrement vidéo impossible (${texteErreur(e)}).`);
    }
  }

  async function arreterVideo() {
    const e = enregistreur.current;
    if (!e) return;
    enregistreur.current = null;
    window.clearInterval(e.minuteur);
    setTournage(null);
    navigator.vibrate?.([30, 60, 30]);
    try {
      const { fichier } = await e.rec.arreter();
      if (fichier.size) {
        const p = surVideo(fichier, 'appli', e.prisLe);
        file.current = file.current.then(() => p.then(() => undefined));
        suivre(p);
        setPrises((n) => n + 1);
      }
    } catch (err) {
      setErreur(`Vidéo non enregistrée (${texteErreur(err)}).`);
    }
  }

  // Fermer la visée seulement quand les prises demandées sont enregistrées.
  const fermer = async () => {
    await arreterVideo();
    if (note !== null) await enregistrerNote();
    void file.current.then(surFermer);
  };
  if (fermeture) fermeture.current = () => void fermer();
  useEffect(
    () => () => {
      if (fermeture) fermeture.current = null;
    },
    [fermeture],
  );

  const enVideo = mode === 'video';
  return (
    <div className="camera" role="dialog" aria-label="Appareil photo">
      <video ref={video} playsInline muted className="camera-video" />
      {calque && <img src={calque} alt="" className="camera-calque" style={{ opacity: opacite }} />}
      {eclair && <div className="camera-eclair" />}
      <div
        className={`camera-revue${revue ? ' visible' : ''}${revue?.analyse?.floue ? ' floue' : ''}`}
        aria-hidden={!revue}
        onClick={() => !revue?.analyse?.floue && setRevue(null)}
      >
        <canvas ref={toileRevue} />
        {revue && (
          <div className="camera-verdict" role="status">
            {revue.analyse?.floue ? (
              <>
                <strong>⚠ Photo floue</strong>
                <span>
                  Netteté {revue.analyse.nettete}/100{revue.analyse.sombre ? ' · trop sombre' : ''}.
                  {capacites?.torche && !torche ? ' Allumez la lampe 🔦,' : ''} tenez le téléphone immobile.
                </span>
                <div className="boutons">
                  <button className="principal" onClick={() => void supprimerRevue()}>
                    🗑 Supprimer et reprendre
                  </button>
                  <button onClick={() => setRevue(null)}>Garder</button>
                </div>
              </>
            ) : (
              <span>
                {revue.analyse ? `✓ Nette (${revue.analyse.nettete}/100)` : 'Photo enregistrée'}
                {revue.analyse?.sombre ? ' · sombre' : ''}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="camera-haut">
        <button className="camera-fermer" onClick={() => void fermer()}>
          ✕ Retour au plan
        </button>
        <div className="camera-titre">{titre}</div>
        {tournage && <div className="camera-tournage">● {dureeLisible(tournage.secondes)}</div>}
      </div>
      <div className="camera-outils">
        {capacites?.torche && (
          <button className={`petit${torche ? ' actif' : ''}`} aria-pressed={torche} onClick={() => void basculerTorche()} title="Lampe du téléphone">
            🔦 Lampe
          </button>
        )}
        {capacites?.flash && (
          <button
            className={`petit${flash ? ' actif' : ''}`}
            aria-pressed={flash}
            onClick={() => {
              setFlash(!flash);
              ecrireOptions({ flash: !flash });
            }}
            title="Flash à la prise de vue"
          >
            ⚡ Flash
          </button>
        )}
        {(zoomGrandAngle || objectifs.length > 1) && (
          <button
            className={`petit${grandAngleActif ? ' actif' : ''}`}
            aria-pressed={grandAngleActif}
            onClick={() => void basculerGrandAngle()}
            title="Grand angle (zoom ×0,5)"
          >
            ⤢ ×0,5
          </button>
        )}
        {calques.length > 0 && (
          <button
            className="petit"
            aria-pressed={choixCalque}
            onClick={() => setChoixCalque(!choixCalque)}
            title="Photo précédente en transparence, pour reprendre le même cadrage"
          >
            {photoCalque ? '◐' : '○'} Calque{photoCalque ? ` du ${new Date(photoCalque.prisLe).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })}` : ''}
          </button>
        )}
        {photoCalque && (
          <input
            type="range"
            min={0.1}
            max={0.8}
            step={0.05}
            value={opacite}
            aria-label="Transparence du calque"
            onChange={(e) => setOpacite(Number(e.target.value))}
          />
        )}
      </div>
      {choixCalque && (
        <div className="camera-choix-calque" role="group" aria-label="Photo en calque">
          <button className={`petit${calqueId === null ? ' actif' : ''}`} onClick={() => setCalqueId(null)}>
            Aucun
          </button>
          {[...calques].reverse().map((p) => (
            <button
              key={p.id}
              className={`vignette-calque${p.id === calqueId ? ' actif' : ''}`}
              aria-label={`Calque : photo du ${new Date(p.prisLe).toLocaleString('fr-FR')}`}
              aria-pressed={p.id === calqueId}
              onClick={() => setCalqueId(p.id)}
            >
              <Miniature espace={espace} photo={p} taille={56} />
              <span>{new Date(p.prisLe).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}</span>
            </button>
          ))}
        </div>
      )}
      {sombre && !torche && !revue && (
        <div className="camera-info camera-sombre" role="status">
          Peu de lumière : risque de photo floue.{' '}
          {capacites?.torche ? (
            <button className="petit" onClick={() => void basculerTorche()}>
              🔦 Allumer la lampe
            </button>
          ) : (
            'Tenez le téléphone immobile.'
          )}
        </div>
      )}
      {info && <div className="camera-info" role="status">{info}</div>}
      {erreur && <div className="camera-erreur">{erreur}</div>}
      {derniere && !tournage && (
        <div className="camera-derniere">
          <span className="visuellement-cache">Dernière {derniere.type === 'video' ? 'vidéo' : 'photo'} :</span>
          {derniere.type !== 'video' && (
            <button className="petit" onClick={() => setAnnoter(espace.photos.find((p) => p.id === derniere.id) ?? derniere)}>
              ✏️ Annoter
            </button>
          )}
          <button
            className={`petit${espace.photos.find((p) => p.id === derniere.id)?.commentaire ? ' actif' : ''}`}
            aria-pressed={note !== null}
            onClick={() => (note === null ? setNote(espace.photos.find((p) => p.id === derniere.id)?.commentaire ?? '') : void enregistrerNote())}
          >
            📝 Note
          </button>
          <BoutonDicter
            surPhrase={async (texte, erreurDictee) => {
              try {
                const r = await appliquerPhrase(espace, derniere.id, texte);
                setDerniere(espace.photos.find((p) => p.id === derniere.id) ?? derniere);
                setInfo(compteRenduPhrase(r, erreurDictee));
                await retirerPhotosExportees(espace.projet.id, [derniere.id]);
              } catch (e) {
                setErreur(texteErreur(e));
              }
            }}
          />
        </div>
      )}
      {note !== null && derniere && (
        <div className="camera-note">
          <textarea
            autoFocus
            rows={3}
            enterKeyHint="done"
            aria-label="Commentaire de la dernière photo"
            placeholder="Commentaire de la photo (Entrée pour valider)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void enregistrerNote();
              }
            }}
            onBlur={() => void enregistrerNote()}
          />
        </div>
      )}
      <div className="camera-bas">
        <div className="camera-gauche">
          <span className="camera-compteur" aria-live="polite">
            {prises > 0 && `${prises} prise${prises > 1 ? 's' : ''}`}
            {enPrise + enAttente > 0 && ` · enregistrement ${enPrise + enAttente}…`}
          </span>
          {enregistrementDisponible() && (
            <div className="camera-modes" role="radiogroup" aria-label="Mode">
              {(['photo', 'video'] as const).map((m) => (
                <button
                  key={m}
                  role="radio"
                  aria-checked={mode === m}
                  className={mode === m ? 'actif' : ''}
                  disabled={!!tournage}
                  onClick={() => void changerMode(m)}
                >
                  {m === 'photo' ? 'Photo' : 'Vidéo'}
                </button>
              ))}
            </div>
          )}
        </div>
        {enVideo ? (
          <button
            className={`camera-declencheur video${tournage ? ' en-cours' : ''}`}
            aria-label={tournage ? 'Arrêter la vidéo' : 'Filmer'}
            disabled={!pret}
            onClick={() => void (tournage ? arreterVideo() : demarrerVideo())}
          />
        ) : (
          <button className="camera-declencheur" aria-label="Prendre la photo" disabled={!pret} onClick={declencher} />
        )}
        <button
          className="camera-dernieres"
          aria-label="Dernières photos prises"
          disabled={!espace.photos.length}
          onClick={() => setMosaique(true)}
        >
          {derniere || espace.photos.length ? (
            <Miniature espace={espace} photo={derniere ?? recente(espace.photos)!} taille={56} />
          ) : (
            '▦'
          )}
        </button>
      </div>
      {mosaique && (
        <MosaiquePhotos
          espace={espace}
          auteur={auteur}
          recentes
          surFermer={() => setMosaique(false)}
          surModifie={() => {
            setDerniere((d) => (d ? (espace.photos.find((p) => p.id === d.id) ?? null) : d));
            surModifie?.();
          }}
        />
      )}
      {annoter && (
        <div className="camera-annoter">
          <EditeurAnnotations
            espace={espace}
            photo={annoter}
            surFermer={() => setAnnoter(null)}
            surEnregistre={(p) => {
              setAnnoter(null);
              setDerniere(p);
              void retirerPhotosExportees(espace.projet.id, [p.id]);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Photo la plus récente (par date de prise de vue). */
function recente(photos: Photo[]): Photo | undefined {
  return photos.reduce<Photo | undefined>((r, p) => (!r || p.prisLe > r.prisLe ? p : r), undefined);
}
