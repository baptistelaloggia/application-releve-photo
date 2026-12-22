import { describe, expect, it } from 'vitest';
import { decouperLignes, fenetreExtrait, nomRapportVisite } from './rapport';

const mesure = (t: string) => t.length; // un caractère = une unité

describe('rapport de visite', () => {
  it('nomme le fichier du rapport', () => {
    expect(nomRapportVisite('7124', '2026-12-08')).toBe('7124_Rapport-visite_2026-12-08.pdf');
  });

  it('découpe un commentaire en lignes, aux espaces', () => {
    expect(decouperLignes('Reprendre le passage des câbles', 12, mesure)).toEqual(['Reprendre le', 'passage des', 'câbles']);
    expect(decouperLignes('a\nb', 10, mesure)).toEqual(['a', 'b']);
    expect(decouperLignes('', 10, mesure)).toEqual(['']);
  });

  it('coupe un mot trop long et limite le nombre de lignes', () => {
    expect(decouperLignes('abcdefghij', 4, mesure)).toEqual(['abcd', 'efgh', 'ij']);
    expect(decouperLignes('un deux trois quatre cinq', 10, mesure, 2)).toEqual(['un deux', 'trois…']);
  });

  it('cadre l’extrait de plan autour du repère, sans sortir de la page', () => {
    const f = fenetreExtrait(0.5, 0.5, 2000, 1000, 0.2);
    expect(f).toEqual({ x: 0.4, y: 0.3, w: 0.2, h: 0.4 });
    const coin = fenetreExtrait(0.01, 0.99, 2000, 1000, 0.2);
    expect(coin.x).toBe(0);
    expect(coin.y + coin.h).toBeCloseTo(1);
  });
});
