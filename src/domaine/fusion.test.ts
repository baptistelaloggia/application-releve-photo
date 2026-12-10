import { describe, expect, it } from 'vitest';
import { fusionner, type DonneesProjet } from './fusion';
import type { Local, Niveau, Photo, Plan, Repere } from './types';

const t = (h: number) => `2026-11-13T${String(h).padStart(2, '0')}:00:00.000Z`;
const niveau = (id: string, code: string, ordre = 0): Niveau => ({ schema: 1, id, code, ordre, creeLe: t(1), creePar: 'A' });
const plan = (id: string, niveauId: string, empreinte = 'e1', indice = 'A'): Plan => ({
  schema: 1, id, niveauId, indice, fichier: `00_PLANS/X_${id}.pdf`, nomOrigine: 'p.pdf', pages: 1, taille: 1, empreinte,
  importeLe: t(1), importePar: 'A', historique: [],
});
const local = (id: string, planId: string, numero: string | null, nom: string, x: number, y: number, h = 2): Local => ({
  schema: 1, id, planId, numero, nom, surface: null, x, y, origine: 'auto', creeLe: t(1), creePar: 'A', modifieLe: t(h), modifiePar: 'A',
});
const repere = (id: string, planId: string, numero: string, localId: string | null, h = 2): Repere => ({
  schema: 1, id, planId, localId, numero, libelle: '', x: 0.5, y: 0.5, creeLe: t(1), creePar: 'A', modifieLe: t(h), modifiePar: 'A',
});
const photo = (id: string, repereId: string | null, empreinte: string, h = 3): Photo => ({
  schema: 1, id, repereId, fichier: `01_PHOTOS/x/${id}.jpg`, miniature: `_data/miniatures/${id}.jpg`, date: '2026-11-13',
  prisLe: t(h), prisPar: 'B', rang: 1, largeur: 1, hauteur: 1, taille: 1, empreinte, commentaire: '', source: 'appli',
});

/** Projet du serveur : RDC, son plan, deux locaux, un repère et une photo. */
function serveur(): DonneesProjet {
  return {
    niveaux: [niveau('n-rdc', 'RDC')],
    plans: [plan('p-rdc', 'n-rdc')],
    locaux: [local('l-tgbt', 'p-rdc', 'LT001', 'TGBT', 0.2, 0.2), local('l-cta', 'p-rdc', 'LT002', 'CTA', 0.6, 0.2)],
    reperes: [repere('r1', 'p-rdc', 'P001', 'l-tgbt')],
    photos: [photo('ph1', 'r1', 'h1')],
  };
}

describe('fusion de deux exemplaires d’un projet', () => {
  it('ajoute ce qui manque et ne touche pas au reste', () => {
    const cible = serveur();
    const paquet = serveur();
    paquet.niveaux.push(niveau('n-r1', 'R+1'));
    paquet.plans.push(plan('p-r1', 'n-r1', 'e2'));
    paquet.locaux.push(local('l-bur', 'p-r1', 'R1-01', 'BUREAUX', 0.5, 0.5));
    paquet.reperes.push(repere('r2', 'p-r1', 'P002', 'l-bur'));
    paquet.photos.push(photo('ph2', 'r2', 'h2'), photo('ph3', 'r1', 'h3'));
    const r = fusionner(cible, paquet);
    expect(r.niveaux.map((n) => n.code)).toEqual(['R+1']);
    expect(r.plans.map((p) => p.id)).toEqual(['p-r1']);
    expect(r.locaux.map((l) => l.numero)).toEqual(['R1-01']);
    expect(r.reperes.map((x) => x.numero)).toEqual(['P002']);
    expect(r.photosNouvelles.map((p) => p.id)).toEqual(['ph2', 'ph3']);
    expect(r.photosModifiees).toEqual([]);
  });

  it('applique la modification la plus récente d’un local, dans les deux sens', () => {
    const cible = serveur();
    const paquet = serveur();
    paquet.locaux[0] = { ...paquet.locaux[0], nom: 'TGBT principal', modifieLe: t(5) };
    cible.locaux[1] = { ...cible.locaux[1], nom: 'CTA 1 (serveur)', modifieLe: t(6) };
    paquet.locaux[1] = { ...paquet.locaux[1], nom: 'CTA (téléphone)', modifieLe: t(4) };
    const r = fusionner(cible, paquet);
    expect(r.locaux.map((l) => l.nom)).toEqual(['TGBT principal']);
  });

  it('reconnaît le même niveau et le même local créés de chaque côté', () => {
    const cible = serveur();
    const paquet: DonneesProjet = {
      niveaux: [niveau('autre-rdc', 'RDC')],
      plans: [plan('autre-plan', 'autre-rdc')],
      locaux: [local('autre-tgbt', 'autre-plan', 'LT001', 'TGBT', 0.21, 0.2, 1)],
      reperes: [repere('r9', 'autre-plan', 'P009', 'autre-tgbt')],
      photos: [photo('ph9', 'r9', 'h9')],
    };
    const r = fusionner(cible, paquet);
    expect(r.niveaux).toEqual([]);
    expect(r.plans).toEqual([]);
    expect(r.locaux).toEqual([]);
    expect(r.reperes).toEqual([expect.objectContaining({ id: 'r9', planId: 'p-rdc', localId: 'l-tgbt', numero: 'P009' })]);
    expect(r.photosNouvelles[0].repereId).toBe('r9');
  });

  it('renumérote un local ou un repère dont le numéro est pris ailleurs', () => {
    const cible = serveur();
    const paquet = serveur();
    paquet.locaux.push(local('l-autre', 'p-rdc', 'LT001', 'Local autre', 0.9, 0.9));
    paquet.reperes.push(repere('r-autre', 'p-rdc', 'P001', null));
    const r = fusionner(cible, paquet);
    expect(r.locaux.map((l) => [l.nom, l.numero])).toEqual([['Local autre', 'RDC-01']]);
    expect(r.reperes.map((x) => x.numero)).toEqual(['P002']);
    expect(r.compteRendu.join('\n')).toMatch(/LT001 déjà pris.*renuméroté RDC-01/);
  });

  it('ignore les photos en double et reprend le classement plus récent', () => {
    const cible = serveur();
    const paquet = serveur();
    paquet.photos.push({ ...photo('ph-copie', 'r1', 'h1'), prisLe: t(4) }); // même contenu que ph1
    paquet.photos[0] = { ...paquet.photos[0], commentaire: 'Plaque CTA', modifieLe: t(7) };
    const r = fusionner(cible, paquet);
    expect(r.photosNouvelles).toEqual([]);
    expect(r.photosModifiees.map((p) => p.commentaire)).toEqual(['Plaque CTA']);
    expect(r.compteRendu).toContain('1 photo déjà présente (même contenu), ignorée.');
  });

  it('reprend les tags plus récents, et contrôle les tags reçus', () => {
    const cible = serveur();
    const paquet = serveur();
    paquet.photos[0] = { ...paquet.photos[0], tags: ['CTA', 'Non conforme'], modifieLe: t(9) };
    expect(fusionner(cible, paquet).photosModifiees[0].tags).toEqual(['CTA', 'Non conforme']);
    paquet.photos[0] = { ...paquet.photos[0], empreinte: 'ab'.repeat(32), tags: ['x'.repeat(200)] };
    expect(controlerDonnees(paquet, estCodeNiveauAutorise)).toHaveLength(1);
  });

  it('reprend une photo tournée sur l’autre appareil (nouvelle empreinte et dimensions)', () => {
    const cible = serveur();
    const paquet = serveur();
    const avant = paquet.photos[0];
    paquet.photos[0] = { ...avant, empreinte: 'f'.repeat(64), largeur: avant.hauteur, hauteur: avant.largeur, taille: 123, modifieLe: t(9) };
    const r = fusionner(cible, paquet);
    expect(r.photosModifiees).toHaveLength(1);
    expect(r.photosModifiees[0]).toMatchObject({ empreinte: 'f'.repeat(64), largeur: avant.hauteur, hauteur: avant.largeur, taille: 123 });
    expect(r.photosNouvelles).toEqual([]);
  });

  it('reprend les annotations et la note vocale plus récentes', () => {
    const cible = serveur();
    const paquet = serveur();
    const note = { extension: 'm4a' as const, duree: 4, enregistreLe: t(8), enregistrePar: 'BL' };
    paquet.photos[0] = { ...paquet.photos[0], annotations: [{ type: 'nok', x: 0.5, y: 0.5 }], noteVocale: note, modifieLe: t(8) };
    const r = fusionner(cible, paquet);
    expect(r.photosModifiees).toHaveLength(1);
    expect(r.photosModifiees[0].annotations).toEqual([{ type: 'nok', x: 0.5, y: 0.5 }]);
    expect(r.photosModifiees[0].noteVocale).toEqual(note);
    expect(fusionner(paquet, paquet).photosModifiees).toEqual([]);
  });

  it('garde le plan de la cible si l’autre appareil a un autre indice', () => {
    const cible = serveur();
    const paquet = serveur();
    paquet.plans[0] = plan('p-rdc', 'n-rdc', 'autre-empreinte', 'B');
    const r = fusionner(cible, paquet);
    expect(r.plans).toEqual([]);
    expect(r.compteRendu[0]).toMatch(/plan RDC différent.*indice B.*conservé \(indice A\)/);
  });
});

import { controlerDonnees } from './fusion';
import { estCodeNiveauAutorise } from './niveaux';

describe('contrôle des paquets reçus', () => {
  /** Données du serveur, avec des empreintes SHA-256 réalistes (64 caractères hexadécimaux). */
  const reelles = () => {
    const d = serveur();
    d.photos = d.photos.map((x) => ({ ...x, empreinte: 'ab'.repeat(32) }));
    return d;
  };
  it('accepte des données normales', () => {
    expect(controlerDonnees(reelles(), estCodeNiveauAutorise)).toEqual([]);
  });
  it('refuse les codes, numéros, dates et positions anormaux', () => {
    const d = reelles();
    d.niveaux.push(niveau('n-x', '../../Windows'));
    d.locaux.push(local('l-x', 'p-rdc', 'LT/../../x', 'Piège', 0.5, 0.5));
    d.reperes.push(repere('r-x', 'p-rdc', 'P001/../x', null));
    d.photos.push({ ...photo('ph-x', 'r1', 'a'.repeat(64)), date: '2026-11-13/../../x' });
    d.locaux.push(local('l-y', 'p-rdc', 'LT9', 'Hors page', 1.5, 0.5));
    expect(controlerDonnees(d, estCodeNiveauAutorise)).toHaveLength(5);
  });
  it('contrôle la direction de prise de vue des repères', () => {
    const d = reelles();
    d.reperes[0] = { ...d.reperes[0], visee: { x: 0.3, y: 0.9 } };
    expect(controlerDonnees(d, estCodeNiveauAutorise)).toEqual([]);
    d.reperes[0] = { ...d.reperes[0], visee: { x: 'a' as unknown as number, y: 0 } };
    expect(controlerDonnees(d, estCodeNiveauAutorise)).toHaveLength(1);
  });
  it('accepte vidéos, annotations et notes vocales conformes ; refuse les autres', () => {
    const d = reelles();
    d.photos[0] = { ...d.photos[0], type: 'video', extension: 'mp4', duree: 12, annotations: [{ type: 'ok', x: 0.1, y: 0.1 }] };
    d.photos[1] = { ...d.photos[0], id: 'ph2', type: undefined, extension: undefined, duree: undefined, annotations: undefined, noteVocale: { extension: 'webm', duree: 3, enregistreLe: t(1), enregistrePar: 'BL' } };
    expect(controlerDonnees(d, estCodeNiveauAutorise)).toEqual([]);
    d.photos[0] = { ...d.photos[0], extension: 'exe' as 'mp4' };
    d.photos[1] = { ...d.photos[1], annotations: [{ type: 'ok', x: 5, y: 0 }] };
    expect(controlerDonnees(d, estCodeNiveauAutorise)).toHaveLength(2);
  });
});
