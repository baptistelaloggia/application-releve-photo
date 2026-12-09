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
 *
 * 10/12/2026 : lampe, flash et grand angle n'apparaissaient pas sur un téléphone qui les a.
 * - Chrome ne donne le zoom que s'il est demandé à l'ouverture (« zoom: true », autorisation
 *   « déplacer la caméra ») : il est maintenant demandé ;
 * - sur Android, les possibilités de la caméra ne sont souvent connues qu'une fois l'image reçue :
 *   elles sont relues après le démarrage de la visée (relireCapacites) ;
 * - « ⓘ Caméra » dans la visée affiche ce que le navigateur annonce, pour diagnostic.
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

/** Ce que le navigateur annonce, tel quel (diagnostic). */
export interface Diagnostic {
  piste: string;
  photo: string;
  objectifs: string[];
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
  diagnostic: Diagnostic;
}

export function cameraDisponible(): boolean {
  return typeof navigator.mediaDevices?.getUserMedia === 'function';
}

/** Objectif choisi pendant la session (grand angle…) : repris à la prochaine ouverture de la visée. */
let objectifRetenu: string | null = null;

/** Ouvre la caméra arrière (ou l'objectif demandé), avec une visée légère. */
export async function ouvrirCamera(objectif: string | null = objectifRetenu): Promise<Appareil> {
  const video: MediaTrackConstraints & { zoom?: boolean } = { width: { ideal: 1920 }, height: { ideal: 1440 }, zoom: true };
  if (objectif) video.deviceId = { exact: objectif };
  else video.facingMode = { ideal: 'environment' };
  let flux: MediaStream;
  try {
    flux = await navigator.mediaDevices.getUserMedia({ audio: false, video });
  } catch (e) {
    try {
      // Navigateur qui refuse la demande de zoom : sans elle.
      delete video.zoom;
      flux = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    } catch {
      if (!objectif) throw e;
      // Objectif retenu disparu : caméra arrière par défaut.
      objectifRetenu = null;
      return ouvrirCamera(null);
    }
  }
  const piste = flux.getVideoTracks()[0];
  const Ctor = (window as unknown as { ImageCapture?: ImageCaptureCtor }).ImageCapture;
  const capture = Ctor && piste ? new Ctor(piste) : null;
  const appareil: Appareil = {
    flux,
    piste,
    capture,
    capacites: { torche: false, flash: false, zoom: null },
    definition: null,
    objectif: objectif ?? piste?.getSettings?.().deviceId ?? null,
    diagnostic: { piste: '', photo: '', objectifs: [] },
  };
  await relireCapacites(appareil);
  return appareil;
}

/**
 * Lit (ou relit) ce que la caméra sait faire. Sur Android, la lampe et le zoom ne sont souvent
 * annoncés qu'une fois les premières images reçues : à rappeler après le démarrage de la visée.
 */
export async function relireCapacites(a: Appareil): Promise<Capacites> {
  const cap = (a.piste?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & {
    torch?: boolean;
    zoom?: { min: number; max: number };
    fillLightMode?: string[];
  };
  let photo: Awaited<ReturnType<NonNullable<ImageCaptureLike['getPhotoCapabilities']>>> | undefined;
  try {
    photo = await a.capture?.getPhotoCapabilities?.();
  } catch {
    // Pas de réglages photo : prise de vue par défaut.
  }
  if (photo?.imageWidth?.max && photo.imageHeight?.max) a.definition = { l: photo.imageWidth.max, h: photo.imageHeight.max };
  const zoom = cap.zoom && typeof cap.zoom.min === 'number' && cap.zoom.max > cap.zoom.min ? { min: cap.zoom.min, max: cap.zoom.max } : null;
  a.capacites = {
    torche: !!cap.torch || !!a.capacites.torche,
    flash: !!photo?.fillLightMode?.includes('flash') || !!cap.fillLightMode?.includes?.('flash'),
    zoom: zoom ?? a.capacites.zoom,
  };
  a.diagnostic.piste = JSON.stringify({ torch: cap.torch, zoom: cap.zoom, fillLightMode: cap.fillLightMode, facingMode: cap.facingMode }) ?? '';
  a.diagnostic.photo = JSON.stringify(photo ? { fillLightMode: photo.fillLightMode, largeur: photo.imageWidth?.max, hauteur: photo.imageHeight?.max } : null) ?? '';
  return a.capacites;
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
