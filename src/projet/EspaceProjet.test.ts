import { describe, expect, it } from 'vitest';
import { StockageMemoire } from '../stockage/StockageMemoire';
import { EspaceProjet, ErreurPasUnProjet } from './EspaceProjet';
import { nomLocalPourFichier } from '../domaine/nommage';

const infos = { annee: 2026, codeAffaire: 'XXX', nom: 'Mairie test', niveaux: ['RDC', 'R+1', 'TT'] };
const pdf = (texte: string) => new Blob([`%PDF-1.4 ${texte}`], { type: 'application/pdf' });

describe('EspaceProjet', () => {
  it("crée l'arborescence normalisée", async () => {
    const s = new StockageMemoire();
    await EspaceProjet.creer(s, infos, 'BL');
    expect(await s.arborescence()).toEqual(expect.arrayContaining([
      '00_PLANS/', '00_PLANS/_ANCIENS/', '01_PHOTOS/', '01_PHOTOS/00_RDC/', '01_PHOTOS/01_R+1/',
      '01_PHOTOS/02_TT/', '02_EXPORTS/', '_data/', '_data/projet.json',
    ]));
    const rouvert = await EspaceProjet.ouvrir(s);
    expect(rouvert.projet.dossier).toBe('2026-XXX_Mairie-test');
    expect(rouvert.niveaux.map((n) => n.code)).toEqual(['RDC', 'R+1', 'TT']);
  });

  it('refuse un dossier qui n’est pas un projet', async () => {
    await expect(EspaceProjet.ouvrir(new StockageMemoire())).rejects.toBeInstanceOf(ErreurPasUnProjet);
  });

  it('renumérote les dossiers à l’ajout d’un sous-sol, sans perdre leur contenu', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await s.ecrireFichier('01_PHOTOS/01_R+1/temoin.txt', 'x');
    const cr = await e.ajouterNiveau('ss', 'BL');
    expect(cr).toContain('Dossier renommé : 01_R+1 → 02_R+1');
    const photos = (await s.lister('01_PHOTOS')).map((x) => x.nom).filter((n) => n !== '_A-CLASSER').sort();
    expect(photos).toEqual(['00_SS1', '01_RDC', '02_R+1', '03_TT']);
    expect(await s.existe('01_PHOTOS/02_R+1/temoin.txt')).toBe(true);
    // Idempotent : une seconde application ne change rien.
    expect(await e.appliquerArborescence()).toEqual([]);
  });

  it('importe un plan puis archive l’ancien indice', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'archi r1 ind A.pdf', codeNiveau: 'R+1', indice: 'a', pages: 1 }, 'BL');
    expect(await s.existe('00_PLANS/XXX_R+1.pdf')).toBe(true);

    expect(e.prevoirImport('R+1', 'A').erreur).toMatch(/existe déjà/);
    expect(e.prevoirImport('R+1', 'B').remplace).toBe('A');

    await e.importerPlan({ fichier: pdf('B'), nomOrigine: 'archi r1 ind B.pdf', codeNiveau: 'R+1', indice: 'B', pages: 1 }, 'BL');
    expect(await (await s.lireFichier('00_PLANS/XXX_R+1.pdf')).text()).toContain('B');
    expect(await (await s.lireFichier('00_PLANS/_ANCIENS/XXX_R+1_Ind-A.pdf')).text()).toContain('A');

    const rouvert = await EspaceProjet.ouvrir(s);
    expect(rouvert.plans).toHaveLength(1);
    expect(rouvert.plans[0].indice).toBe('B');
    expect(rouvert.plans[0].historique.map((h) => h.indice)).toEqual(['A']);
  });

  it('refuse le même fichier deux fois', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'RDC', indice: 'A', pages: 1 }, 'BL');
    await expect(
      e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'RDC', indice: 'B', pages: 1 }, 'BL'),
    ).rejects.toThrow(/déjà le plan courant/);
  });

  it('crée le niveau manquant lors de l’import', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'r2.pdf', codeNiveau: 'R2', indice: 'A', pages: 1 }, 'BL');
    expect(e.niveaux.map((n) => n.code)).toEqual(['RDC', 'R+1', 'R+2', 'TT']);
    expect(await s.existe('01_PHOTOS/03_TT')).toBe(true);
  });

  it('ne supprime pas un niveau qui a un plan', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'TT', indice: 'A', pages: 1 }, 'BL');
    await expect(e.supprimerNiveau(e.niveauParCode('TT')!.id)).rejects.toThrow(/a un plan/);
    await e.supprimerNiveau(e.niveauParCode('R+1')!.id);
    expect((await s.lister('01_PHOTOS')).map((x) => x.nom).filter((n) => n !== '_A-CLASSER').sort()).toEqual(['00_RDC', '01_TT']);
  });
});

describe('ordre des niveaux', () => {
  it('insère un niveau intermédiaire au bon endroit, puis le déplace', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, { ...infos, niveaux: ['RDC', 'R+4', 'R+5', 'TT'] }, 'BL');
    await e.ajouterNiveau('R+4 mezzanine', 'BL');
    expect(e.niveaux.map((n) => n.code)).toEqual(['RDC', 'R+4', 'R+4-MEZZANINE', 'R+5', 'TT']);
    expect(e.libelle(e.niveauParCode('R+4-MEZZANINE')!)).toBe('R+4 mezzanine');
    expect((await s.lister('01_PHOTOS')).map((x) => x.nom).filter((n) => n !== '_A-CLASSER').sort()).toEqual([
      '00_RDC', '01_R+4', '02_R+4-MEZZANINE', '03_R+5', '04_TT',
    ]);

    await s.ecrireFichier('01_PHOTOS/03_R+5/temoin.txt', 'x');
    const cr = await e.deplacerNiveau(e.niveauParCode('R+4-MEZZANINE')!.id, 1);
    expect(cr).toContain('Dossier renommé : 03_R+5 → 02_R+5');
    expect(await s.existe('01_PHOTOS/02_R+5/temoin.txt')).toBe(true);
    expect(await s.existe('01_PHOTOS/03_R+4-MEZZANINE')).toBe(true);

    // L'ordre est enregistré : il est retrouvé à la réouverture.
    const rouvert = await EspaceProjet.ouvrir(s);
    expect(rouvert.niveaux.map((n) => n.code)).toEqual(['RDC', 'R+4', 'R+5', 'R+4-MEZZANINE', 'TT']);
    expect(await rouvert.appliquerArborescence()).toEqual([]);
  });

  it('ne déplace pas au-delà des extrémités', async () => {
    const e = await EspaceProjet.creer(new StockageMemoire(), infos, 'BL');
    expect(await e.deplacerNiveau(e.niveauParCode('RDC')!.id, -1)).toEqual([]);
    expect(e.niveaux.map((n) => n.code)).toEqual(['RDC', 'R+1', 'TT']);
  });
});

describe('locaux', () => {
  async function projetAvecPlan() {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    return { s, e, planId: e.plans[0].id };
  }

  it('enregistre la détection sans doublons, puis relit les locaux', async () => {
    const { s, e, planId } = await projetAvecPlan();
    const detectes = [
      { nom: 'TGBT', numero: 'LT1105', surface: 30.4, x: 0.3, y: 0.8, confiance: 'forte' as const, lignes: [] },
      { nom: 'BUREAUX', numero: null, surface: null, x: 0.2, y: 0.5, confiance: 'moyenne' as const, lignes: [] },
    ];
    await e.enregistrerDetection(planId, detectes, 'BL');
    const cr = await e.enregistrerDetection(planId, detectes, 'BL');
    expect(cr[0]).toMatch(/^0 local/);
    expect(e.locaux).toHaveLength(2);
    expect((await s.lister('_data/locaux')).length).toBe(2);
    const rouvert = await EspaceProjet.ouvrir(s);
    expect(rouvert.locauxDuPlan(planId).map((l) => l.nom)).toEqual(['BUREAUX', 'TGBT']);
  });

  it('ne garde que le nom des locaux détectés et numérote les noms en double', async () => {
    const { e, planId } = await projetAvecPlan();
    const lt = (x: number, y: number) => ({ nom: 'LT', numero: 'LT00' + x * 10, surface: 6, x, y, confiance: 'forte' as const, lignes: [] });
    await e.enregistrerDetection(planId, [lt(0.6, 0.2), lt(0.2, 0.2), { ...lt(0.4, 0.6), nom: 'TGBT' }], 'BL');
    expect(e.locauxDuPlan(planId).map((l) => [l.nom, l.numero, l.surface])).toEqual([
      ['LT 01', null, null],
      ['LT 02', null, null],
      ['TGBT', null, null],
    ]);
    // Nouvelle détection : rien n'est recréé ; un LT de plus prend le numéro suivant.
    const cr = await e.enregistrerDetection(planId, [lt(0.6, 0.2), lt(0.2, 0.2), lt(0.8, 0.9)], 'BL');
    expect(cr[0]).toMatch(/^1 local/);
    expect(e.locauxDuPlan(planId).map((l) => l.nom)).toContain('LT 03');
  });

  it('supprime plusieurs locaux, puis annule : locaux, repères et photos reviennent', async () => {
    const { s, e, planId } = await projetAvecPlan();
    const d = (nom: string, x: number) => ({ nom, numero: null, surface: null, x, y: 0.5, confiance: 'forte' as const, lignes: [] });
    await e.enregistrerDetection(planId, [d('CTA 01', 0.2), d('WC 01', 0.6), d('ESC 01', 0.9)], 'BL');
    expect(e.dernieresCreations).toHaveLength(3);
    const cta = e.locaux.find((l) => l.nom === 'CTA 01')!;
    const r = await e.creerRepere(planId, 0.21, 0.5, 'BL');
    const jpeg = new Blob(['x']);
    await e.ajouterPhoto({ repereId: r.id, jpeg, miniature: jpeg, largeur: 1, hauteur: 1, source: 'appli', prisLe: new Date(2026, 10, 23) }, 'BL');
    const instantane = await e.supprimerLocaux(e.locaux.map((l) => l.id), 'BL');
    expect(e.locaux).toHaveLength(0);
    expect(e.photos[0].fichier).toBe('01_PHOTOS/01_R+1/R+1.Hors-local/XXX_R+1_P001_2026-11-23_01.jpg');
    await e.restaurerLocaux(instantane);
    expect(e.locaux.map((l) => l.nom).sort()).toEqual(['CTA 01', 'ESC 01', 'WC 01']);
    expect(e.reperes[0].localId).toBe(cta.id);
    expect(e.photos[0].fichier).toBe('01_PHOTOS/01_R+1/R+1.CTA-01/XXX_R+1.CTA-01_P001_2026-11-23_01.jpg');
    expect(await s.existe(e.photos[0].fichier)).toBe(true);
  });

  it('enregistre sans se bloquer des noms longs en double (boucle sans fin du 24/11/2026)', async () => {
    const { e, planId } = await projetAvecPlan();
    const d = (nom: string, x: number) => ({ nom, numero: null, surface: 12, x, y: 0.5, confiance: 'forte' as const, lignes: [] });
    const cr = await e.enregistrerDetection(
      planId,
      [
        d("Point d'eau / zone tisanerie Open Space", 0.2),
        d("Point d'eau / zone tisanerie Open Space", 0.6),
        d('Salle de réunion du comité de direction A', 0.3),
        d('Salle de réunion du comité de direction B', 0.7),
      ],
      'BL',
    );
    expect(cr[0]).toMatch(/^4 locaux enregistrés/);
    const dossiers = e.locauxDuPlan(planId).map((l) => nomLocalPourFichier(l.nom));
    expect(new Set(dossiers).size).toBe(4);
    expect(dossiers).toContain("Point-d'eau-zone-tisanerie-01");
  });

  it('trouve le TGBT par la recherche', async () => {
    const { e, planId } = await projetAvecPlan();
    await e.creerLocal(planId, { nom: 'TGBT', numero: 'lt1105', surface: null, x: 0.5, y: 0.5 }, 'BL');
    await e.creerLocal(planId, { nom: 'Chaufferie', numero: null, surface: 40, x: 0.6, y: 0.5 }, 'BL');
    const r = e.rechercherLocaux('tgbt');
    expect(r.map((x) => [x.local.numero, x.niveau.code])).toEqual([['LT1105', 'R+1']]);
  });

  it('refuse deux locaux de même nom sur un plan, et propose un nom libre', async () => {
    const { e, planId } = await projetAvecPlan();
    await e.creerLocal(planId, { nom: 'BUREAUX', numero: null, surface: null, x: 0.6, y: 0.5 }, 'BL');
    await expect(e.creerLocal(planId, { nom: 'Bureaux', numero: null, surface: null, x: 0.2, y: 0.5 }, 'BL')).rejects.toThrow(
      /déjà pris sur ce plan\. Proposition : « Bureaux 01 »/,
    );
  });

  it('renomme les locaux en double d’un ancien projet et range leurs photos sous les nouveaux noms', async () => {
    const { s, e, planId } = await projetAvecPlan();
    // Locaux détectés avant le 17/11/2026 : même nom, numéros différents (écrits sans contrôle).
    await e.enregistrerDetection(planId, [{ nom: 'Open Space', numero: null, surface: null, x: 0.2, y: 0.2, confiance: 'forte', lignes: [] }], 'BL');
    const a = e.locaux[0];
    const b = { ...a, id: 'b-ancien', numero: 'BR.A-R02-04', x: 0.7, y: 0.2 };
    await s.ecrireFichier(`_data/locaux/${b.id}.json`, JSON.stringify(b));
    const e2 = await EspaceProjet.ouvrir(s);
    expect(e2.locauxEnDouble()).toHaveLength(1);
    const r = await e2.creerRepere(planId, 0.7, 0.2, 'BL');
    expect(r.localId).toBe('b-ancien');
    const jpeg = new Blob(['x']);
    await e2.ajouterPhoto({ repereId: r.id, jpeg, miniature: jpeg, largeur: 1, hauteur: 1, source: 'appli', prisLe: new Date(2026, 10, 18) }, 'BL');
    expect(e2.photos[0].fichier).toBe('01_PHOTOS/01_R+1/R+1.Open-Space/XXX_R+1.Open-Space_P001_2026-11-18_01.jpg');
    expect(await e2.mettreAJourNoms('BL')).toEqual([
      'Local renommé (même nom qu\'un autre local du plan) : Open Space → Open Space 01',
      'Local renommé (même nom qu\'un autre local du plan) : Open Space → Open Space 02',
      '1 photo(s) renommée(s) selon les nouveaux noms.',
    ]);
    expect(e2.photos[0].fichier).toBe('01_PHOTOS/01_R+1/R+1.Open-Space-02/XXX_R+1.Open-Space-02_P001_2026-11-18_01.jpg');
    expect(await s.existe('01_PHOTOS/01_R+1/R+1.Open-Space')).toBe(false);
    expect(e2.photosARanger()).toEqual([]);
  });

  it('refuse un numéro en double et un nom vide, modifie et supprime', async () => {
    const { e, planId } = await projetAvecPlan();
    const l = await e.creerLocal(planId, { nom: 'Bureau', numero: '101', surface: null, x: 0.1, y: 0.1 }, 'BL');
    await expect(e.creerLocal(planId, { nom: 'Autre', numero: '101', surface: null, x: 0.2, y: 0.2 }, 'BL')).rejects.toThrow(/déjà utilisé/);
    await expect(e.creerLocal(planId, { nom: ' ', numero: null, surface: null, x: 0.2, y: 0.2 }, 'BL')).rejects.toThrow(/obligatoire/);
    await e.modifierLocal(l.id, { nom: 'Bureau direction', numero: '101', surface: 18, x: 0.12, y: 0.1 }, 'BL');
    expect(e.locaux[0].nom).toBe('Bureau direction');
    await e.supprimerLocal(l.id);
    expect(e.locaux).toHaveLength(0);
  });
});

describe('repères et photos', () => {
  const jpeg = (t: string) => new Blob([`JPEG ${t}`], { type: 'image/jpeg' });
  const entree = (repereId: string | null, t: string, prisLe = new Date(2026, 9, 30, 10, 0, 0)) => ({
    repereId, jpeg: jpeg(t), miniature: jpeg(`m${t}`), largeur: 4, hauteur: 3, source: 'appli' as const, prisLe,
  });

  async function projet() {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, { ...infos, codeAffaire: 'XXX' }, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    const planId = e.plans[0].id;
    const tgbt = await e.creerLocal(planId, { nom: 'Local TGBT', numero: '012', surface: null, x: 0.5, y: 0.5 }, 'BL');
    return { s, e, planId, tgbt };
  }

  it('nomme et range les photos selon CONCEPTION §A.6', async () => {
    const { s, e, planId, tgbt } = await projet();
    const r = await e.creerRepere(planId, 0.51, 0.52, 'BL');
    expect(r.numero).toBe('P001');
    expect(r.localId).toBe(tgbt.id); // rattaché au local le plus proche
    await e.ajouterPhoto(entree(r.id, '1'), 'BL');
    await e.ajouterPhoto(entree(r.id, '2'), 'BL');
    await e.ajouterPhoto(entree(r.id, '3', new Date(2027, 2, 15, 9, 0, 0)), 'BL');
    const dossier = '01_PHOTOS/01_R+1/R+1.Local-TGBT';
    expect((await s.lister(dossier)).map((x) => x.nom).sort()).toEqual([
      'XXX_R+1.Local-TGBT_P001_2026-10-30_01.jpg',
      'XXX_R+1.Local-TGBT_P001_2026-10-30_02.jpg',
      'XXX_R+1.Local-TGBT_P001_2027-03-15_01.jpg',
    ]);
    const rouvert = await EspaceProjet.ouvrir(s);
    expect(rouvert.photosDuRepere(r.id).map((p) => p.rang)).toEqual([1, 2, 1]);
  });

  it('range hors local un repère sans local, et ne numérote plus les locaux', async () => {
    const { s, e, planId } = await projet();
    // Par défaut, le local le plus proche, même loin ; « hors local » se choisit explicitement.
    expect((await e.creerRepere(planId, 0.05, 0.05, 'BL')).localId).toBe(e.locaux[0].id);
    const loin = await e.creerRepere(planId, 0.05, 0.05, 'BL', null);
    await e.ajouterPhoto(entree(loin.id, 'a'), 'BL');
    expect(await s.existe('01_PHOTOS/01_R+1/R+1.Hors-local/XXX_R+1_P002_2026-10-30_01.jpg')).toBe(true);

    const bureaux = await e.creerLocal(planId, { nom: 'BUREAUX', numero: null, surface: null, x: 0.9, y: 0.9 }, 'BL');
    const r = await e.creerRepere(planId, 0.9, 0.9, 'BL');
    await e.ajouterPhoto(entree(r.id, 'b'), 'BL');
    expect(e.locaux.find((l) => l.id === bureaux.id)!.numero).toBeNull();
    expect(await s.existe('01_PHOTOS/01_R+1/R+1.BUREAUX/XXX_R+1.BUREAUX_P003_2026-10-30_01.jpg')).toBe(true);
  });

  it('enregistre, garde et efface la direction de prise de vue d’un repère (lot 6)', async () => {
    const { s, e, planId } = await projet();
    const r = await e.creerRepere(planId, 0.5, 0.5, 'BL');
    await e.modifierRepere(r.id, { visee: { x: 0.8, y: 0.5 } }, 'BL');
    await e.modifierRepere(r.id, { libelle: 'CTA face avant' }, 'BL');
    expect((await EspaceProjet.ouvrir(s)).reperes[0].visee).toEqual({ x: 0.8, y: 0.5 });
    await expect(e.modifierRepere(r.id, { visee: { x: 2, y: 0 } }, 'BL')).rejects.toThrow(/hors du plan/);
    await e.modifierRepere(r.id, { visee: null }, 'BL');
    expect(e.reperes[0].visee).toBeUndefined();
  });

  it('enregistre les tags d’une prise de vue, sans doublon, et le drapeau « repère de suivi »', async () => {
    const { s, e, planId } = await projet();
    const r = await e.creerRepere(planId, 0.5, 0.5, 'BL');
    const p = await e.ajouterPhoto({ ...entree(r.id, 't'), tags: ['CTA', ' cta ', 'Non   conforme'] }, 'BL');
    expect(p.tags).toEqual(['CTA', 'Non conforme']);
    await e.etiqueterPhoto(p.id, ['Calorifuge']);
    expect((await EspaceProjet.ouvrir(s)).photos[0].tags).toEqual(['Calorifuge']);
    await e.etiqueterPhoto(p.id, []);
    expect(e.photos[0].tags).toBeUndefined();
    await e.modifierRepere(r.id, { suivi: true }, 'BL');
    expect(e.reperes[0].suivi).toBe(true);
    await e.modifierRepere(r.id, { suivi: false }, 'BL');
    expect(e.reperes[0].suivi).toBeUndefined();
  });

  it('classe une photo du panier, puis la renvoie au panier', async () => {
    const { s, e, planId } = await projet();
    const p = await e.ajouterPhoto(entree(null, 'x'), 'BL');
    expect(p.fichier).toMatch(/^01_PHOTOS\/_A-CLASSER\/XXX_A-CLASSER_2026-10-30_100000_.{4}\.jpg$/);
    expect(e.photosAClasser()).toHaveLength(1);
    const r = await e.creerRepere(planId, 0.5, 0.5, 'BL');
    const classee = await e.classerPhoto(p.id, r.id, 'BL');
    expect(classee.fichier).toBe('01_PHOTOS/01_R+1/R+1.Local-TGBT/XXX_R+1.Local-TGBT_P001_2026-10-30_01.jpg');
    expect(await s.existe(p.fichier)).toBe(false);
    expect(e.photosAClasser()).toHaveLength(0);
    const retour = await e.classerPhoto(p.id, null, 'BL');
    expect(retour.fichier.startsWith('01_PHOTOS/_A-CLASSER/')).toBe(true);
    // Le dossier du local, devenu vide, est supprimé.
    expect(await s.existe('01_PHOTOS/01_R+1/R+1.Local-TGBT')).toBe(false);
  });

  it('range une vidéo, une copie annotée et une note vocale à côté de la photo, et les déplace avec elle', async () => {
    const { s, e, planId } = await projet();
    const r = await e.creerRepere(planId, 0.5, 0.5, 'BL');
    const v = await e.ajouterPhoto({ ...entree(r.id, 'v'), video: { extension: 'webm', duree: 12.34 } }, 'BL');
    expect(v.fichier).toBe('01_PHOTOS/01_R+1/R+1.Local-TGBT/XXX_R+1.Local-TGBT_P001_2026-10-30_01.webm');
    expect(v.duree).toBe(12.3);
    const p = await e.ajouterPhoto(entree(null, 'x'), 'BL');
    expect(p.fichier).toMatch(/\.jpg$/);
    await e.annoterPhoto(p.id, [{ type: 'ok', x: 0.2, y: 0.3 }], jpeg('annotee'));
    await e.enregistrerNoteVocale(p.id, { audio: new Blob(['son']), extension: 'm4a', duree: 3 }, 'BL');
    const base = e.photos.find((x) => x.id === p.id)!.fichier.replace(/\.jpg$/, '');
    expect(await s.existe(`${base}_annote.jpg`)).toBe(true);
    expect(await s.existe(`${base}_note.m4a`)).toBe(true);

    // Classement : la photo et ses fichiers annexes changent de nom ensemble.
    await e.classerPhoto(p.id, r.id, 'BL');
    const dossier = '01_PHOTOS/01_R+1/R+1.Local-TGBT';
    expect((await s.lister(dossier)).map((x) => x.nom).sort()).toEqual([
      'XXX_R+1.Local-TGBT_P001_2026-10-30_01.webm',
      'XXX_R+1.Local-TGBT_P001_2026-10-30_02.jpg',
      'XXX_R+1.Local-TGBT_P001_2026-10-30_02_annote.jpg',
      'XXX_R+1.Local-TGBT_P001_2026-10-30_02_note.m4a',
    ]);
    const classee = e.photos.find((x) => x.id === p.id)!;
    expect(await (await e.lireAnnotee(classee))!.text()).toContain('annotee');
    expect(await (await e.lireNoteVocale(classee))!.text()).toBe('son');

    // Sans annotation, la copie annotée disparaît ; la suppression de la photo emporte la note.
    await e.annoterPhoto(p.id, [], null);
    expect(await s.existe(`${dossier}/XXX_R+1.Local-TGBT_P001_2026-10-30_02_annote.jpg`)).toBe(false);
    await e.supprimerPhoto(p.id);
    expect((await s.lister(dossier)).map((x) => x.nom)).toEqual(['XXX_R+1.Local-TGBT_P001_2026-10-30_01.webm']);

    // La réparation ne prend pas une copie annotée pour une photo perdue.
    const q = await e.ajouterPhoto(entree(r.id, 'q'), 'BL');
    await e.annoterPhoto(q.id, [{ type: 'nok', x: 0.5, y: 0.5 }], jpeg('a2'));
    expect(await e.reparer('BL', async () => ({ miniature: jpeg('m'), largeur: 1, hauteur: 1 }))).toEqual([
      'Rien à réparer : toutes les photos sont connues de l’application.',
    ]);
  });

  it('renomme les photos quand le local change de nom, ou le niveau de place', async () => {
    const { s, e, planId, tgbt } = await projet();
    const r = await e.creerRepere(planId, 0.5, 0.5, 'BL');
    await e.ajouterPhoto(entree(r.id, '1'), 'BL');
    await e.modifierLocal(tgbt.id, { ...tgbt, numero: '013', nom: 'TGBT principal' }, 'BL');
    expect(await s.existe('01_PHOTOS/01_R+1/R+1.TGBT-principal/XXX_R+1.TGBT-principal_P001_2026-10-30_01.jpg')).toBe(true);
    expect(await s.existe('01_PHOTOS/01_R+1/R+1.Local-TGBT')).toBe(false);

    await e.ajouterNiveau('SS1', 'BL'); // les dossiers de niveau sont renumérotés
    const photo = e.photos[0];
    expect(photo.fichier).toBe('01_PHOTOS/02_R+1/R+1.TGBT-principal/XXX_R+1.TGBT-principal_P001_2026-10-30_01.jpg');
    expect(await s.existe(photo.fichier)).toBe(true);
    const rouvert = await EspaceProjet.ouvrir(s);
    expect(await rouvert.rangerPhotos()).toEqual([]);
  });

  it('ne supprime pas un repère qui a des photos', async () => {
    const { e, planId } = await projet();
    const r = await e.creerRepere(planId, 0.5, 0.5, 'BL');
    const p = await e.ajouterPhoto(entree(r.id, '1'), 'BL');
    await expect(e.supprimerRepere(r.id)).rejects.toThrow(/a des photos/);
    await e.supprimerPhoto(p.id);
    await e.supprimerRepere(r.id);
    expect(e.reperes).toHaveLength(0);
  });

  it('colore les locaux photographiés dans la journée', async () => {
    const { e, planId, tgbt } = await projet();
    const r = await e.creerRepere(planId, 0.5, 0.5, 'BL');
    await e.ajouterPhoto(entree(r.id, '1'), 'BL');
    expect([...e.locauxPhotographies('2026-10-30')]).toEqual([tgbt.id]);
    expect([...e.locauxPhotographies('2026-10-31')]).toEqual([]);
  });
});

describe('photos sur l’étiquette du local', () => {
  it('crée un seul repère d’étiquette par local, qui suit l’étiquette', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, { ...infos, codeAffaire: 'XXX' }, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    const planId = e.plans[0].id;
    const l = await e.creerLocal(planId, { nom: 'CTA', numero: 'LT002', surface: null, x: 0.3, y: 0.3 }, 'BL');
    const jpeg = new Blob(['j']);
    const p1 = await e.ajouterPhoto({ repereId: null, jpeg, miniature: jpeg, largeur: 1, hauteur: 1, source: 'import' }, 'BL');
    const p2 = await e.ajouterPhoto({ repereId: null, jpeg, miniature: jpeg, largeur: 1, hauteur: 1, source: 'import' }, 'BL');

    const r = await e.repereEtiquette(l.id, 'BL');
    expect(r.surEtiquette).toBe(true);
    expect((await e.repereEtiquette(l.id, 'BL')).id).toBe(r.id);
    await e.classerPhotos([p1.id, p2.id], r.id, 'BL');
    expect(e.photosDuLocal(l.id).map((p) => p.rang)).toEqual([1, 2]);
    expect(e.photosAClasser()).toHaveLength(0);

    await e.modifierLocal(l.id, { ...l, x: 0.35, y: 0.4 }, 'BL');
    expect(e.reperes.find((x) => x.id === r.id)).toMatchObject({ x: 0.35, y: 0.4 });
    expect(e.locauxProches(planId, 0.34, 0.41, 3).map((x) => x.numero)).toEqual(['LT002']);

    await e.supprimerLocal(l.id, 'BL');
    const apres = e.reperes.find((x) => x.id === r.id)!;
    expect(apres.surEtiquette).toBeUndefined();
    expect(apres.localId).toBeNull();
  });
});

describe('ouverture rapide', () => {
  it('lit les données dossier par dossier, sans un accès par fichier', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    for (let i = 0; i < 200; i++) {
      await e.creerLocal(e.plans[0].id, { nom: `Bureau ${i}`, numero: `B${i}`, surface: null, x: 0.5, y: 0.5 }, 'BL');
    }
    let lectures = 0;
    const compte = <T extends (...a: never[]) => unknown>(f: T) => ((...a: Parameters<T>) => (lectures++, f.apply(s, a))) as T;
    s.lireFichier = compte(s.lireFichier);
    s.lireDossier = compte(s.lireDossier);
    s.existe = compte(s.existe);
    const rouvert = await EspaceProjet.ouvrir(s);
    expect(rouvert.locaux).toHaveLength(200);
    expect(rouvert.fichiersLus).toBe(200 + 3 + 1);
    expect(lectures).toBeLessThan(12);
  });
});

describe('réparation', () => {
  it('met de côté un JSON vide et retrouve la photo correspondante d’après son nom', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, { ...infos, codeAffaire: 'XXX' }, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    const planId = e.plans[0].id;
    await e.creerLocal(planId, { nom: 'TGBT', numero: '012', surface: null, x: 0.5, y: 0.5 }, 'BL');
    const r = await e.creerRepere(planId, 0.5, 0.5, 'BL');
    const jpeg = new Blob(['photo']);
    const p = await e.ajouterPhoto({ repereId: r.id, jpeg, miniature: jpeg, largeur: 4, hauteur: 3, source: 'appli', prisLe: new Date(2026, 9, 30, 10) }, 'BL');
    // Écriture interrompue : le JSON de la photo est resté vide.
    await s.ecrireFichier(`_data/photos/${p.id}.json`, '');
    // Une photo du panier sans JSON du tout.
    await s.ecrireFichier('01_PHOTOS/_A-CLASSER/XXX_A-CLASSER_2026-10-31_090502_ab12.jpg', jpeg);

    const rouvert = await EspaceProjet.ouvrir(s);
    expect(rouvert.illisibles).toEqual([`_data/photos/${p.id}.json`]);
    expect(rouvert.photos).toHaveLength(0);
    const cr = await rouvert.reparer('BL', async () => ({ miniature: jpeg, largeur: 4, hauteur: 3 }));
    expect(cr).toContain('Photo retrouvée et rattachée au repère P001 : XXX_R+1.TGBT_P001_2026-10-30_01.jpg');
    expect(cr).toContain('Photo retrouvée, mise dans le panier : XXX_A-CLASSER_2026-10-31_090502_ab12.jpg');
    expect(await s.existe(`_data/illisibles/photos_${p.id}.json`)).toBe(true);
    expect(rouvert.photosDuRepere(r.id).map((x) => [x.date, x.rang, x.fichier])).toEqual([
      ['2026-10-30', 1, '01_PHOTOS/01_R+1/R+1.TGBT/XXX_R+1.TGBT_P001_2026-10-30_01.jpg'],
    ]);
    expect(rouvert.photosAClasser()).toHaveLength(1);

    const relu = await EspaceProjet.ouvrir(s);
    expect(relu.avertissements).toEqual([]);
    expect(relu.photos).toHaveLength(2);
    expect(await relu.reparer('BL', async () => ({ miniature: jpeg, largeur: 1, hauteur: 1 }))).toEqual([
      'Rien à réparer : toutes les photos sont connues de l’application.',
    ]);
  });
});

import { fusionner } from '../domaine/fusion';

describe('synchronisation serveur ↔ téléphone (sans zip)', () => {
  /** Transmet un projet d'un exemplaire à l'autre, comme le ferait un paquet. */
  async function transmettre(de: EspaceProjet, vers: EspaceProjet, avecPhotos: boolean) {
    const donnees = de.donnees();
    const r = fusionner(vers.donnees(), avecPhotos ? donnees : { ...donnees, photos: [] });
    const pdfs = new Map<string, Blob>();
    for (const p of r.plans) pdfs.set(p.id, await de.lirePlan(de.planParId(p.id)!));
    const cr = await vers.appliquerFusion(r, (id) => pdfs.get(id), 'BL');
    for (const p of r.photosNouvelles) {
      const source = de.photos.find((x) => x.id === p.id)!;
      await vers.ajouterPhotoImportee(p, await de.lirePhoto(source), await de.lireMiniature(source));
    }
    return { r, cr };
  }

  it('fait l’aller-retour d’une visite et range tout sur le serveur', async () => {
    const sServeur = new StockageMemoire();
    const serveur = await EspaceProjet.creer(sServeur, { ...infos, codeAffaire: 'XXX' }, 'BL');
    await serveur.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    const planId = serveur.plans[0].id;
    const tgbt = await serveur.creerLocal(planId, { nom: 'TGBT', numero: '012', surface: null, x: 0.5, y: 0.5 }, 'BL');

    // Aller : le téléphone reçoit plans et locaux.
    const sTel = new StockageMemoire();
    const tel = await EspaceProjet.creerDepuisPaquet(sTel, serveur.projet);
    await transmettre(serveur, tel, false);
    expect(tel.locaux.map((l) => l.numero)).toEqual(['012']);
    expect(await sTel.existe('00_PLANS/XXX_R+1.pdf')).toBe(true);
    expect(await sTel.existe('01_PHOTOS/01_R+1')).toBe(true);

    // Visite sur le téléphone : 2 photos sur le TGBT, 1 dans un nouveau local.
    const jpeg = (t: string) => new Blob([`JPEG ${t}`]);
    const ajout = (e: EspaceProjet, repereId: string, t: string, h: number) =>
      e.ajouterPhoto({ repereId, jpeg: jpeg(t), miniature: jpeg(`m${t}`), largeur: 1, hauteur: 1, source: 'appli', prisLe: new Date(2026, 10, 13, h) }, 'BL');
    const r1 = await tel.creerRepere(planId, 0.5, 0.5, 'BL');
    await ajout(tel, r1.id, 'a', 9);
    await ajout(tel, r1.id, 'b', 10);
    await tel.creerLocal(planId, { nom: 'Bureau', numero: tel.proposerNumero(planId), surface: null, x: 0.8, y: 0.8 }, 'BL');
    const r2 = await tel.creerRepere(planId, 0.8, 0.8, 'BL');
    await ajout(tel, r2.id, 'c', 11);

    // Pendant ce temps, au bureau : un autre repère, numéroté lui aussi P001, hors local.
    const rServeur = await serveur.creerRepere(planId, 0.2, 0.2, 'BL', null);
    await ajout(serveur, rServeur.id, 'z', 8);

    // Retour : le serveur importe la visite.
    const { cr } = await transmettre(tel, serveur, true);
    expect(cr.join('\n')).toMatch(/Repère P001 de l'autre appareil renuméroté P002/);
    const noms = (await sServeur.lister('01_PHOTOS/01_R+1/R+1.TGBT')).map((x) => x.nom).sort();
    expect(noms).toEqual(['XXX_R+1.TGBT_P002_2026-11-13_01.jpg', 'XXX_R+1.TGBT_P002_2026-11-13_02.jpg']);
    expect(await sServeur.existe(`01_PHOTOS/01_R+1/R+1.Bureau/XXX_R+1.Bureau_P003_2026-11-13_01.jpg`)).toBe(true);
    expect(serveur.locaux.map((l) => l.nom).sort()).toEqual(['Bureau', 'TGBT']);
    expect(serveur.photos).toHaveLength(4);
    expect(serveur.photosDuLocal(tgbt.id)).toHaveLength(2);

    // Un second import du même paquet ne change rien.
    const encore = await transmettre(tel, serveur, true);
    expect(encore.r.photosNouvelles).toEqual([]);
    expect(serveur.photos).toHaveLength(4);
    // Tout est cohérent à la réouverture.
    const relu = await EspaceProjet.ouvrir(sServeur);
    expect(relu.avertissements).toEqual([]);
    expect(await relu.rangerPhotos()).toEqual([]);
  });
});

describe('numéros longs', () => {
  it('accepte les numéros en plusieurs parties jusqu’à 20 caractères', async () => {
    const e = await EspaceProjet.creer(new StockageMemoire(), infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    const cr = await e.enregistrerDetection(
      e.plans[0].id,
      [{ nom: 'Circulation A1', numero: 'CRC.A1-R02-01', surface: 20, x: 0.5, y: 0.5, confiance: 'forte', lignes: [] }],
      'BL',
    );
    expect(cr).toEqual(['1 local enregistré sur le plan XXX_R+1.pdf']);
    await expect(
      e.creerLocal(e.plans[0].id, { nom: 'Trop long', numero: 'A'.repeat(21), surface: null, x: 0.1, y: 0.1 }, 'BL'),
    ).rejects.toThrow(/20 caractères/);
  });
});

describe('mode « local » du plan', () => {
  it('nomme les locaux créés sur place « Local 01 », « Local 02 »…', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    const planId = e.plans[0].id;
    const a = await e.creerLocalAuto(planId, 0.1, 0.1, 'BL');
    const b = await e.creerLocalAuto(planId, 0.5, 0.5, 'BL');
    expect([a.nom, b.nom]).toEqual(['Local 01', 'Local 02']);
    await e.modifierLocal(a.id, { nom: 'Chaufferie', numero: null, surface: null, x: 0.1, y: 0.1 }, 'BL');
    expect((await e.creerLocalAuto(planId, 0.7, 0.7, 'BL')).nom).toBe('Local 01');
  });

  it('renomme un local créé sur place après sa première photo (dossier rangé)', async () => {
    const s = new StockageMemoire();
    const e = await EspaceProjet.creer(s, infos, 'BL');
    await e.importerPlan({ fichier: pdf('A'), nomOrigine: 'a.pdf', codeNiveau: 'R+1', indice: 'A', pages: 1 }, 'BL');
    const planId = e.plans[0].id;
    const l = await e.creerLocalAuto(planId, 0.4, 0.4, 'BL');
    const r = await e.creerRepere(planId, 0.4, 0.4, 'BL', l.id);
    const jpeg = new Blob(['x'], { type: 'image/jpeg' });
    await e.ajouterPhoto({ repereId: r.id, jpeg, miniature: jpeg, largeur: 1, hauteur: 1, source: 'appli', prisLe: new Date(2026, 11, 9) }, 'BL');
    const avant = e.photos[0].fichier;
    await e.modifierLocal(l.id, { ...l, nom: 'Sous-station' }, 'BL');
    expect(avant).toContain('Local-01');
    expect(e.photos[0].fichier).toContain('R+1.Sous-station/');
  });
});
