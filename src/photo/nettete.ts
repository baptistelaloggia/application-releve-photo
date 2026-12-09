/**
 * Contrôle de la netteté et de la luminosité d'une photo, juste après la prise de vue (09/12/2026).
 *
 * Méthode (« re-flou ») : on floute volontairement l'image et l'on mesure la perte de détail
 * (variance du laplacien). Une photo nette perd beaucoup, une photo déjà floue presque rien.
 * Ce rapport ne dépend ni du contraste ni de ce qui est photographié. Calcul sur l'image réduite
 * à 640 px, en niveaux de gris, contraste étiré (une photo sombre mais nette n'est pas floue),
 * sur les cases les plus détaillées d'un découpage 6 × 6 (un mur uni dans le cadre ne compte
 * pas), grain soustrait (mesuré sur les cases les plus unies).
 * Essais sur images de synthèse (3 000 px de large) : nette 100, flou de 2 px 78, de 4 px 50,
 * de 8 px 24 ; très sombre et très bruitée : 0. Seuil à confirmer sur vos photos [À VÉRIFIER].
 * Complété le 10/12/2026 par la largeur des bords (largeurBords), qui repère le flou de bougé :
 * la note retenue est la plus basse des deux ; bords de 6 px ou plus : photo floue.
 */

export interface AnalysePhoto {
  /** Netteté, de 0 (très floue) à 100 (très nette). */
  nettete: number;
  /** Largeur des bords francs, en pixels de l'image analysée. */
  bords: number;
  /** Luminosité moyenne, de 0 (noir) à 255 (blanc). */
  luminosite: number;
  floue: boolean;
  sombre: boolean;
}

/** En dessous : photo jugée floue. [À VÉRIFIER] */
export const SEUIL_FLOU = 55;
/** En dessous : photo jugée sombre (lampe conseillée). */
export const SEUIL_SOMBRE = 45;
const CASES = 6;
/** Côté maximal de l'image analysée. */
export const COTE_ANALYSE = 640;

/** Analyse une image RGBA (ImageData ou équivalent). Fonction pure, testée. */
/**
 * Largeur moyenne des bords francs (méthode de Marziliano), mesurée séparément à l'horizontale
 * et à la verticale, en pixels de l'image analysée (640 px). Le flou de bougé étale les bords dans
 * le sens du mouvement : on retient le sens le plus étalé. Photo nette : 1 à 2 px.
 */
export function largeurBords(gris: Float32Array, largeur: number, hauteur: number): number {
  const mesurer = (n: number, m: number, index: (i: number, j: number) => number) => {
    // Seuil : bords les plus marqués (5 % des gradients les plus forts).
    const grads: number[] = [];
    for (let j = 2; j < m - 2; j += 2) for (let i = 2; i < n - 2; i += 2) grads.push(Math.abs(gris[index(i + 1, j)] - gris[index(i - 1, j)]));
    grads.sort((a, b) => a - b);
    const seuil = Math.max(6, grads[Math.floor(grads.length * 0.95)] ?? 0);
    const largeurs: number[] = [];
    for (let j = 2; j < m - 2; j++) {
      for (let i = 2; i < n - 2; i++) {
        const g = gris[index(i + 1, j)] - gris[index(i - 1, j)];
        const a = Math.abs(g);
        if (a < seuil) continue;
        if (a < Math.abs(gris[index(i, j)] - gris[index(i - 2, j)]) || a <= Math.abs(gris[index(i + 2, j)] - gris[index(i, j)])) continue;
        const sens = Math.sign(g);
        const tol = a * 0.04;
        let gauche = i;
        while (gauche > 1 && sens * (gris[index(gauche, j)] - gris[index(gauche - 1, j)]) > tol && i - gauche < 40) gauche--;
        let droite = i;
        while (droite < n - 2 && sens * (gris[index(droite + 1, j)] - gris[index(droite, j)]) > tol && droite - i < 40) droite++;
        largeurs.push(droite - gauche);
      }
    }
    if (largeurs.length < 30) return null;
    largeurs.sort((a, b) => a - b);
    return largeurs[Math.floor(largeurs.length / 2)];
  };
  const lx = mesurer(largeur, hauteur, (i, j) => j * largeur + i);
  const ly = mesurer(hauteur, largeur, (i, j) => i * largeur + j);
  if (lx === null && ly === null) return 99;
  return Math.max(lx ?? 0, ly ?? 0);
}

export function analyserPixels(rgba: ArrayLike<number>, largeur: number, hauteur: number): AnalysePhoto {
  const n = largeur * hauteur;
  const gris = new Float32Array(n);
  const histo = new Uint32Array(256);
  let somme = 0;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const g = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    gris[i] = g;
    histo[Math.min(255, Math.round(g))]++;
    somme += g;
  }
  const luminosite = somme / Math.max(1, n);
  // Étirement du contraste entre les centiles 2 et 98, limité à ×12 pour ne pas grossir le bruit.
  const centile = (q: number) => {
    let cumul = 0;
    for (let v = 0; v < 256; v++) {
      cumul += histo[v];
      if (cumul >= q * n) return v;
    }
    return 255;
  };
  const etendue = Math.max(1, centile(0.98) - centile(0.02));
  const gain = Math.min(12, 255 / etendue);

  // Lissage 3 × 3 : le grain des photos prises dans le noir ne doit pas passer pour du détail.
  const lisser = (src: Float32Array) => {
    const dst = new Float32Array(src);
    for (let y = 1; y < hauteur - 1; y++) {
      for (let x = 1; x < largeur - 1; x++) {
        const i = y * largeur + x;
        dst[i] =
          (src[i - largeur - 1] + src[i - largeur] + src[i - largeur + 1] + src[i - 1] + src[i] + src[i + 1] +
            src[i + largeur - 1] + src[i + largeur] + src[i + largeur + 1]) /
          9;
      }
    }
    return dst;
  };
  const fin = lisser(gris);
  // Même image, volontairement floutée : une photo nette perd beaucoup de détail, une photo déjà
  // floue presque rien. Le rapport des deux ne dépend ni du contraste ni de ce qui est photographié.
  const grosse = lisser(lisser(lisser(fin)));

  // Variance du laplacien, case par case, pour les deux images (bords exclus).
  const cl = Math.max(1, Math.floor((largeur - 8) / CASES));
  const ch = Math.max(1, Math.floor((hauteur - 8) / CASES));
  const cases = CASES * CASES;
  const somme1 = [new Float64Array(cases), new Float64Array(cases)];
  const somme2 = [new Float64Array(cases), new Float64Array(cases)];
  const nb = new Uint32Array(cases);
  for (let y = 4; y < hauteur - 4; y++) {
    const cy = Math.min(CASES - 1, Math.floor((y - 4) / ch));
    for (let x = 4; x < largeur - 4; x++) {
      const i = y * largeur + x;
      const c = cy * CASES + Math.min(CASES - 1, Math.floor((x - 4) / cl));
      nb[c]++;
      [fin, grosse].forEach((g, k) => {
        const l = (g[i - 1] + g[i + 1] + g[i - largeur] + g[i + largeur] - 4 * g[i]) * gain;
        somme1[k][c] += l;
        somme2[k][c] += l * l;
      });
    }
  }
  const variance = (k: number, c: number) => (nb[c] ? somme2[k][c] / nb[c] - (somme1[k][c] / nb[c]) ** 2 : 0);
  const ordre = [...Array(cases).keys()].filter((c) => nb[c]).sort((a, b) => variance(0, a) - variance(0, b));
  // Cases les plus détaillées (dernier quart) ; grain estimé sur les plus unies (premier sixième).
  const detail = ordre.slice(Math.floor(ordre.length * 0.75));
  const unies = ordre.slice(0, Math.max(1, Math.floor(ordre.length / 6)));
  const moyenne = (k: number, t: number[]) => t.reduce((a, c) => a + variance(k, c), 0) / Math.max(1, t.length);
  const grain = moyenne(0, unies);
  const v1 = Math.max(0, moyenne(0, detail) - grain);
  const v2 = Math.max(moyenne(1, detail) * 0.05, moyenne(1, detail) - moyenne(1, unies), 1e-6);
  // Pas de détail qui ressorte nettement du grain (photo floue et bruitée, mur uni, noir) : floue.
  const rapport = v1 < 4 || v1 < grain ? 1 : v1 / v2;
  // Rapport ramené à 0–100 (1 : aucune perte au flou volontaire, donc photo floue).
  const nettete = Math.max(0, Math.min(100, Math.round(25 * Math.log2(rapport))));
  // Seconde mesure (10/12/2026) : largeur des bords. Une photo de sous-sol bougée, sombre et
  // granuleuse obtenait 57 au premier critère ; ses bords mesurent 9 px (nette : 3 à 4 px).
  const bords = largeurBords(fin, largeur, hauteur);
  const noteBords = Math.max(0, Math.min(100, Math.round(100 - (bords - 3) * 16.7)));
  const note = Math.min(nettete, noteBords);
  return { nettete: note, bords, luminosite: Math.round(luminosite), floue: note < SEUIL_FLOU, sombre: luminosite < SEUIL_SOMBRE };
}

/** Analyse une image déjà décodée (réduite au besoin). */
export function analyserImage(image: CanvasImageSource & { width: number; height: number }): AnalysePhoto {
  const e = Math.min(1, COTE_ANALYSE / Math.max(image.width, image.height));
  const l = Math.max(3, Math.round(image.width * e));
  const h = Math.max(3, Math.round(image.height * e));
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(l, h) : Object.assign(document.createElement('canvas'), { width: l, height: h });
  const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.drawImage(image, 0, 0, l, h);
  return analyserPixels(ctx.getImageData(0, 0, l, h).data, l, h);
}

/** Luminosité moyenne de la visée (image très réduite), pour conseiller la lampe. */
export function luminositeVisee(video: HTMLVideoElement, toile: HTMLCanvasElement): number | null {
  if (!video.videoWidth) return null;
  toile.width = 48;
  toile.height = 36;
  const ctx = toile.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, 48, 36);
  const d = ctx.getImageData(0, 0, 48, 36).data;
  let s = 0;
  for (let j = 0; j < d.length; j += 4) s += 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  return s / (d.length / 4);
}
