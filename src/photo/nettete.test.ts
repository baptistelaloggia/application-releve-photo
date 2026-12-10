import { describe, expect, it } from 'vitest';
import { largeurBords, analyserPixels, SEUIL_FLOU } from './nettete';

/** Scène d'essai : fond uni en haut, motifs (traits, damier) en bas, éclairage lum, grain bruit. */
function scene(l: number, h: number, lum: number, bruit: number, flou: number, bouge = 0) {
  let g = new Float32Array(l * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < l; x++) {
      const motif = y > h / 3 && ((Math.floor(x / 6) + Math.floor(y / 6)) % 2 === 0 || x % 37 < 3);
      g[y * l + x] = (motif ? 40 : 200) * lum;
    }
  // Flou : moyennes horizontales et verticales successives (approche d'un flou gaussien).
  for (let k = 0; k < flou; k++) {
    const t = new Float32Array(g);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < l - 1; x++) {
        const i = y * l + x;
        t[i] = (g[i - 1] + g[i] + g[i + 1] + g[i - l] + g[i + l]) / 5;
      }
    g = t;
  }
  // Bougé : moyenne horizontale sur « bouge » pixels (flou directionnel).
  if (bouge) {
    const t = new Float32Array(g);
    for (let y = 0; y < h; y++)
      for (let x = bouge; x < l; x++) {
        let somme = 0;
        for (let k = 0; k < bouge; k++) somme += g[y * l + x - k];
        t[y * l + x] = somme / bouge;
      }
    g = t;
  }
  let graine = 7;
  const alea = () => ((graine = (graine * 16807) % 2147483647) / 2147483647) - 0.5;
  const rgba = new Uint8ClampedArray(l * h * 4);
  for (let i = 0; i < l * h; i++) {
    const v = g[i] + alea() * bruit;
    rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = v;
    rgba[4 * i + 3] = 255;
  }
  return rgba;
}

describe('netteté', () => {
  const L = 320;
  const H = 240;
  for (const [lum, bruit] of [
    [1, 0],
    [0.15, 0],
    [0.15, 20],
  ]) {
    it(`distingue une photo nette d'une photo floue (luminosité ${lum}, grain ${bruit})`, () => {
      const nette = analyserPixels(scene(L, H, lum, bruit, 0), L, H);
      const floue = analyserPixels(scene(L, H, lum, bruit, 12), L, H);
      expect(nette.floue).toBe(false);
      expect(floue.floue).toBe(true);
      expect(nette.nettete).toBeGreaterThanOrEqual(SEUIL_FLOU);
    });
  }

  it('mesure la largeur des bords : bougé dans un seul sens', () => {
    // Bandes verticales de 40 px, bords nets en y ; bords étalés sur « rampe » pixels en x.
    const image = (rampe: number) => {
      const g = new Float32Array(L * H);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < L; x++) {
          const p = x % 80;
          const v = p < 40 ? Math.min(1, p / rampe) : Math.max(0, 1 - (p - 40) / rampe);
          g[y * L + x] = 40 + 160 * (y % 60 < 30 ? v : 1 - v);
        }
      return g;
    };
    expect(largeurBords(image(1), L, H)).toBeLessThanOrEqual(3);
    expect(largeurBords(image(12), L, H)).toBeGreaterThanOrEqual(9);
  });

  it('signale une photo sombre', () => {
    expect(analyserPixels(scene(L, H, 0.15, 0, 0), L, H).sombre).toBe(true);
    expect(analyserPixels(scene(L, H, 1, 0, 0), L, H).sombre).toBe(false);
  });
});
