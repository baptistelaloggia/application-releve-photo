/**
 * Appareil photo intégré à l'appli : la visée s'ouvre directement dans l'appli,
 * un appui sur le déclencheur prend la photo et l'on reste en visée (rafale possible).
 * C'est ce qui permet de tenir « 2 appuis par photo » : le repère, puis le déclencheur.
 * L'appareil photo du téléphone reste disponible en secours (meilleur traitement d'image,
 * mais une validation de plus).
 *
 * 09/12/2026 (retour de visite en sous-sol) :
 * - la visée est demandée en 1 920 × 1 440 et non plus à la pleine définition du capteur : elle
 *   s'ouvre plus vite, ne fige plus et consomme moins de mémoire. La photo garde la pleine
 *   définition, demandée à part par ImageCapture ;
 * - lampe (torche) et flash, quand la caméra les propose ;
 * - grand angle : zoom inférieur à 1 (0,5×) si la caméra le propose, sinon choix d'un autre
 *   objectif arrière. Ce que chaque téléphone expose au navigateur varie [À VÉRIFIER].
 */

interface ImageCaptureLike {
  takePhoto(reglages?: { imageWidth?: number; imageHeight?: number; fillLightMode?: string }): Promise<Blob>;
  getPhotoCapabilities?(): Promise<{
    imageWidth?: { max: number };
    imageHeight?: { max: number };
    fillLightMode?: string[];
  }>;
}
type ImageCaptureCtor = new (piste: MediaStreamTrack) => ImageCaptureLike;

/** Ce que la caméra ouverte sait faire (d'après le navigateur). */
export interface Capacites {
  torche: boolean;
  flash: boolean;
  /** Zoom proposé par la caméra (min < 1 : grand angle disponible). */
  zoom: { min: number; max: number } | null;
}

export interface Appareil {
  flux: MediaStream;
  piste: MediaStreamTrack;
  capture: ImageCaptureLike | null;
  capacites: Capacites;
  /** Définition maximale d'une photo, si connue. */
  definition: { l: number; h: number } | null;
  /** Objectif ouvert (identifiant du périphérique). */
  objectif: string | null;
}

export function cameraDisponible(): boolean {
  return typeof navigator.mediaDevices?.getUserMedia === 'function';
}

/** Objectif choisi pendant la session (grand angle…) : repris à la prochaine ouverture de la visée. */
let objectifRetenu: string | null = null;

/** Ouvre la caméra arrière (ou l'objectif demandé), avec une visée légère. */
export async function ouvrirCamera(objectif: string | null = objectifRetenu): Promise<Appareil> {
  const video: MediaTrackConstraints = { width: { ideal: 1920 }, height: { ideal: 1440 } };
  if (objectif) video.deviceId = { exact: objectif };
  else video.facingMode = { ideal: 'environment' };
  let flux: MediaStream;
  try {
    flux = await navigator.mediaDevices.getUserMedia({ audio: false, video });
  } catch (e) {
    if (!objectif) throw e;
    // Objectif retenu disparu : caméra arrière par défaut.
    objectifRetenu = null;
    return ouvrirCamera(null);
  }
  const piste = flux.getVideoTracks()[0];
  const Ctor = (window as unknown as { ImageCapture?: ImageCaptureCtor }).ImageCapture;
  const capture = Ctor && piste ? new Ctor(piste) : null;
  const cap = (piste?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean; zoom?: { min: number; max: number } };
  const capacites: Capacites = {
    torche: !!cap.torch,
    flash: false,
    zoom: cap.zoom && typeof cap.zoom.min === 'number' ? { min: cap.zoom.min, max: cap.zoom.max } : null,
  };
  let definition: Appareil['definition'] = null;
  // Les réglages photo sont lus une fois, à l'ouverture : la première photo n'attend pas.
  try {
    const pc = await capture?.getPhotoCapabilities?.();
    if (pc?.imageWidth?.max && pc.imageHeight?.max) definition = { l: pc.imageWidth.max, h: pc.imageHeight.max };
    capacites.flash = !!pc?.fillLightMode?.includes('flash');
  } catch {
    // Pas de réglages photo : prise de vue par défaut.
  }
  return { flux, piste, capture, capacites, definition, objectif: objectif ?? piste?.getSettings?.().deviceId ?? null };
}

export function fermerCamera(flux: MediaStream | null) {
  flux?.getTracks().forEach((p) => p.stop());
}

/** Objectifs arrière de l'appareil (au moins un). Les noms ne sont connus qu'une fois la caméra autorisée. */
export async function objectifsArriere(): Promise<MediaDeviceInfo[]> {
  const tous = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const arriere = tous.filter((d) => /back|rear|arri|environment|facing back/i.test(d.label));
  return arriere.length ? arriere : tous;
}

export function retenirObjectif(id: string | null) {
  objectifRetenu = id;
}

/** Allume ou éteint la lampe. */
export async function regler(appareil: Appareil, reglages: { torche?: boolean; zoom?: number }) {
  const avance: Record<string, unknown> = {};
  if (reglages.torche !== undefined) avance.torch = reglages.torche;
  if (reglages.zoom !== undefined) avance.zoom = reglages.zoom;
  await appareil.piste.applyConstraints({ advanced: [avance as MediaTrackConstraintSet] });
}

/**
 * Prend une photo. ImageCapture (Chrome Android) donne la pleine définition du capteur ;
 * à défaut, on copie l'image de la visée.
 */
export async function prendrePhoto(appareil: Appareil, video: HTMLVideoElement, flash = false): Promise<Blob> {
  if (appareil.capture) {
    try {
      return await appareil.capture.takePhoto({
        ...(appareil.definition ? { imageWidth: appareil.definition.l, imageHeight: appareil.definition.h } : {}),
        ...(appareil.capacites.flash ? { fillLightMode: flash ? 'flash' : 'off' } : {}),
      });
    } catch {
      try {
        return await appareil.capture.takePhoto();
      } catch {
        // Non pris en charge par cette caméra : copie de la visée.
      }
    }
  }
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext('2d')!.drawImage(video, 0, 0);
  return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('Photo impossible'))), 'image/jpeg', 0.92));
}

/** Message clair selon la raison du refus de la caméra. */
export function texteErreurCamera(e: unknown): string {
  const nom = e instanceof DOMException ? e.name : '';
  if (nom === 'NotAllowedError') {
    return "Accès à la caméra refusé. Autorisez-le dans les réglages du navigateur (icône à gauche de l'adresse), ou utilisez l'appareil photo du téléphone.";
  }
  if (nom === 'NotFoundError' || nom === 'OverconstrainedError') return 'Aucune caméra trouvée sur cet appareil.';
  if (nom === 'NotReadableError') return 'La caméra est déjà utilisée par une autre application.';
  return `Caméra indisponible (${e instanceof Error ? e.message : String(e)}).`;
}
