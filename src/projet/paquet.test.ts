import { describe, expect, it } from 'vitest';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { lireEnTete, lirePhotos, FORMAT_PAQUET, VERSION_PAQUET } from './paquet';

/** Construit un zip comme le fait l'appli (fichiers stockés avec descripteur de données). */
function zip(fichiers: Array<[string, Uint8Array, boolean?]>): Blob {
  const morceaux: Uint8Array[] = [];
  const z = new Zip((e, m) => {
    if (e) throw e;
    morceaux.push(m);
  });
  for (const [nom, contenu, compresser] of fichiers) {
    const f = compresser ? new ZipDeflate(nom, { level: 6 }) : new ZipPassThrough(nom);
    z.add(f);
    f.push(contenu, true);
  }
  z.end();
  return new Blob(morceaux as Uint8Array<ArrayBuffer>[]);
}

const texte = (s: string) => new TextEncoder().encode(s);

describe('lecture des paquets', () => {
  it("lit une photo dont les octets contiennent une signature d'en-tête zip", async () => {
    // « PK\x03\x04 » au milieu d'une photo : la lecture en continu prenait ces octets pour le
    // début du fichier suivant et s'arrêtait sur « e is not a constructor ».
    const piege = new Uint8Array(5000).map((_, i) => (i * 7) % 251);
    piege.set([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x08, 0x00, 0x63, 0x00], 1234);
    const manifeste = { format: FORMAT_PAQUET, version: VERSION_PAQUET, sens: 'vers-serveur', nbPhotos: 2 };
    const paquet = zip([
      ['manifeste.json', texte(JSON.stringify(manifeste)), true],
      ['donnees.json', texte('{"niveaux":[]}'), true],
      ['miniatures/a1.jpg', new Uint8Array([1, 2, 3])],
      ['photos/a1.jpg', piege],
      ['notes/b2.m4a', new Uint8Array([9, 9])],
      ['photos/b2.jpg', new Uint8Array(300).fill(4)],
    ]);
    const entete = await lireEnTete(paquet);
    expect(entete.manifeste.nbPhotos).toBe(2);
    const lues: Record<string, { taille: number; miniature: number; note: number }> = {};
    await lirePhotos(paquet, new Set(['a1', 'b2']), async (id, fichier, miniature, annexes) => {
      lues[id] = { taille: fichier.size, miniature: miniature?.size ?? 0, note: annexes.note?.size ?? 0 };
      if (id === 'a1') expect(new Uint8Array(await fichier.arrayBuffer())).toEqual(piege);
    });
    expect(lues).toEqual({ a1: { taille: 5000, miniature: 3, note: 0 }, b2: { taille: 300, miniature: 0, note: 2 } });
  });

  it('refuse clairement un fichier tronqué', async () => {
    const paquet = zip([['manifeste.json', texte('{}'), true]]);
    await expect(lireEnTete(paquet.slice(0, paquet.size - 10))).rejects.toThrow(/paquet .zip valide/);
  });
});
