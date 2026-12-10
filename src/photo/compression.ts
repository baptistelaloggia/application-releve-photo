import { exifOrientationNormale, extraireExif, insererExif, lireInfosExif } from './exif';

/**
 * Compression des photos (CONCEPTION §A.7) : environ 1 à 1,5 Mo par photo, EXIF conservé.
 * Une photo de téléphone de 12 Mpx (4 000 × 3 000) pèse 3 à 6 Mo ; ramenée à 3 264 px
 * de grand côté (≈ 8 Mpx) en JPEG de qualité 0,82, elle pèse en général 1 à 1,5 Mo,
 * ce qui reste largement suffisant pour lire une plaque signalétique. [À VÉRIFIER sur vos photos]
 */

const GRAND_COTE_MAX = 3264;
const TAILLE_CIBLE = 1.5 * 1024 * 1024;
const QUALITES = [0.82, 0.74, 0.66, 0.58];
const COTE_MINIATURE = 320;

export interface PhotoCompressee {
  jpeg: Blob;
  miniature: Blob;
  largeur: number;
  hauteur: number;
  /** Date de prise de vue lue dans l'EXIF de l'original, s'il y en a une. */
  dateExif: Date | null;
}

/**
 * Toile de dessin. Une seule toile par photo, réutilisée pour chaque qualité essayée, puis
 * vidée : sur téléphone, plusieurs toiles de 8 Mpx (32 Mo chacune) en attente de libération
 * pouvaient saturer la mémoire et faire planter la page (« Actualiser », 09/12/2026).
 */
type Toile = OffscreenCanvas | HTMLCanvasElement;

/** Quart de tour appliqué à l'image : 0 aucun, 1 sens horaire, -1 sens antihoraire. */
export type QuartDeTour = 0 | 1 | -1;

/**
 * Dessine la source (largeur × hauteur avant rotation) sur une toile, tournée d'un quart de tour
 * si demandé : la toile fait alors hauteur × largeur.
 */
function toile(source: CanvasImageSource, largeur: number, hauteur: number, quart: QuartDeTour = 0): Toile {
  const [l, h] = quart ? [hauteur, largeur] : [largeur, hauteur];
  const c: Toile =
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(l, h) : Object.assign(document.createElement('canvas'), { width: l, height: h });
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  if (quart === 1) g.setTransform(0, 1, -1, 0, l, 0);
  else if (quart === -1) g.setTransform(0, -1, 1, 0, 0, h);
  g.drawImage(source, 0, 0, largeur, hauteur);
  return c;
}

function encoder(c: Toile, qualite: number): Promise<Blob> {
  if ('convertToBlob' in c) return c.convertToBlob({ type: 'image/jpeg', quality: qualite });
  return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('Encodage JPEG impossible'))), 'image/jpeg', qualite));
}

/** Libère tout de suite la mémoire de la toile. */
function vider(c: Toile) {
  c.width = 0;
  c.height = 0;
}

async function versJpeg(source: CanvasImageSource, largeur: number, hauteur: number, qualite: number, quart: QuartDeTour = 0): Promise<Blob> {
  const c = toile(source, largeur, hauteur, quart);
  try {
    return await encoder(c, qualite);
  } finally {
    vider(c);
  }
}

/**
 * Compresse une photo (JPEG, PNG, WebP…) et prépare sa miniature. quart : quart de tour à
 * appliquer (téléphone tenu en paysage alors que l'écran est resté en portrait, 10/12/2026).
 */
export async function compresserPhoto(original: Blob, quart: QuartDeTour = 0): Promise<PhotoCompressee> {
  const octets = new Uint8Array(await original.arrayBuffer());
  const exif = original.type === 'image/jpeg' || (octets[0] === 0xff && octets[1] === 0xd8) ? extraireExif(octets) : null;
  const infos = exif ? lireInfosExif(exif) : { orientation: null, dateOriginale: null };

  // createImageBitmap applique l'orientation EXIF : l'image est redressée.
  const image = await createImageBitmap(original, { imageOrientation: 'from-image' });
  try {
    const echelle = Math.min(1, GRAND_COTE_MAX / Math.max(image.width, image.height));
    const largeurSource = Math.round(image.width * echelle);
    const hauteurSource = Math.round(image.height * echelle);
    const [largeur, hauteur] = quart ? [hauteurSource, largeurSource] : [largeurSource, hauteurSource];

    let jpeg: Blob;
    const dejaBien = quart === 0 && echelle === 1 && original.size <= TAILLE_CIBLE && original.type === 'image/jpeg' && (infos.orientation ?? 1) === 1;
    if (dejaBien) {
      jpeg = original; // déjà à la bonne taille : on garde le fichier d'origine, intact
    } else {
      const c = toile(image, largeurSource, hauteurSource, quart);
      try {
        jpeg = await encoder(c, QUALITES[0]);
        for (const q of QUALITES.slice(1)) {
          if (jpeg.size <= TAILLE_CIBLE) break;
          jpeg = await encoder(c, q);
        }
      } finally {
        vider(c);
      }
      if (exif) {
        const avecExif = insererExif(new Uint8Array(await jpeg.arrayBuffer()), exifOrientationNormale(exif));
        jpeg = new Blob([avecExif as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
      }
    }

    const em = Math.min(1, COTE_MINIATURE / Math.max(image.width, image.height));
    const miniature = await versJpeg(image, Math.round(image.width * em), Math.round(image.height * em), 0.7, quart);
    return { jpeg, miniature, largeur, hauteur, dateExif: infos.dateOriginale };
  } finally {
    image.close();
  }
}

/** Miniature et dimensions d'une photo déjà enregistrée (réparation d'un projet). */
export async function preparerMiniature(jpeg: Blob): Promise<{ miniature: Blob; largeur: number; hauteur: number }> {
  const image = await createImageBitmap(jpeg, { imageOrientation: 'from-image' });
  try {
    const em = Math.min(1, COTE_MINIATURE / Math.max(image.width, image.height));
    const miniature = await versJpeg(image, Math.round(image.width * em), Math.round(image.height * em), 0.7);
    return { miniature, largeur: image.width, hauteur: image.height };
  } finally {
    image.close();
  }
}

/**
 * Tourne une photo déjà enregistrée d'un quart de tour (10/12/2026). Elle est réencodée en
 * qualité 0,9 (perte minime) et garde ses métadonnées EXIF, orientation remise à « normale ».
 */
export async function tournerPhoto(jpeg: Blob, quart: 1 | -1): Promise<{ jpeg: Blob; miniature: Blob; largeur: number; hauteur: number }> {
  const octets = new Uint8Array(await jpeg.arrayBuffer());
  const exif = octets[0] === 0xff && octets[1] === 0xd8 ? extraireExif(octets) : null;
  const image = await createImageBitmap(jpeg, { imageOrientation: 'from-image' });
  try {
    let tournee = await versJpeg(image, image.width, image.height, 0.9, quart);
    if (exif) {
      const avecExif = insererExif(new Uint8Array(await tournee.arrayBuffer()), exifOrientationNormale(exif));
      tournee = new Blob([avecExif as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
    }
    const em = Math.min(1, COTE_MINIATURE / Math.max(image.width, image.height));
    const miniature = await versJpeg(image, Math.round(image.width * em), Math.round(image.height * em), 0.7, quart);
    return { jpeg: tournee, miniature, largeur: image.height, hauteur: image.width };
  } finally {
    image.close();
  }
}
