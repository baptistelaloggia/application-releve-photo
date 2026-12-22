import { describe, expect, it } from 'vitest';
import { fichierAccepte } from './ZoneDepot';

describe('glisser-déposer', () => {
  it('filtre les fichiers comme l’attribut accept', () => {
    expect(fichierAccepte({ name: 'Plan R+1.PDF', type: '' }, 'application/pdf,.pdf')).toBe(true);
    expect(fichierAccepte({ name: 'plan.pdf', type: 'application/pdf' }, 'application/pdf')).toBe(true);
    expect(fichierAccepte({ name: 'photo.jpg', type: 'image/jpeg' }, 'application/pdf,.pdf')).toBe(false);
    expect(fichierAccepte({ name: 'IMG_1.HEIC', type: '' }, 'image/*,.heic')).toBe(true);
    expect(fichierAccepte({ name: 'film.mp4', type: 'video/mp4' }, 'image/*,video/*')).toBe(true);
    expect(fichierAccepte({ name: 'paquet.zip', type: 'application/x-zip-compressed' }, '.zip,application/zip')).toBe(true);
  });
});
