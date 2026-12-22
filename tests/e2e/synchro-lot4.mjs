// Test de bout en bout du lot 4 : aller-retour PC ↔ téléphone par paquets .zip.
// Deux contextes de navigateur, chacun avec son propre stockage, jouent les deux appareils.
// Le « serveur » du PC est simulé par un dossier du stockage interne (choix de dossier simulé).
// Usage : npm run build && node tests/e2e/synchro-lot4.mjs   (CAPTURES=dossier pour les captures)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { arborescenceOpfs, chromium, pdfFictif, servir } from './outils.mjs';

const { devices } = createRequire(import.meta.url)('playwright');
const racine = resolve(import.meta.dirname, '../..');
const captures = process.env.CAPTURES;
/** Nombre de photos de la rafale sur le TGBT (NB_SYNCHRO=300 pour une visite complète). */
const NB = Number(process.env.NB_SYNCHRO ?? 3);
const temp = await mkdtemp(join(tmpdir(), 'paquets-'));

const serveur = await servir(join(racine, 'dist'));
const url = `http://localhost:${serveur.address().port}/`;
const navigateur = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });

async function appareil(nom, options) {
  const contexte = await navigateur.newContext({ ...options, permissions: ['camera'], acceptDownloads: true });
  if (nom === 'pc') {
    await contexte.addInitScript(() => {
      window.showDirectoryPicker = async ({ id } = {}) =>
        (await navigator.storage.getDirectory()).getDirectoryHandle(`simule-${id ?? 'x'}`, { create: true });
      // Comme sur le PC de test du 16/11/2026 : le stockage interne refuse d'écrire les paquets .zip.
      const origine = FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable = async function (...a) {
        const flux = await origine.apply(this, a);
        if (!this.name.endsWith('.zip')) return flux;
        flux.write = async () => {
          throw new DOMException('An attempt was made to write to a file or directory which could not be modified due to the state of the underlying filesystem.', 'NoModificationAllowedError');
        };
        return flux;
      };
    });
  }
  const page = await contexte.newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(`${nom} : ${e}`));
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  await page.getByLabel('Initiales ou nom').fill(nom === 'pc' ? 'BL' : 'BL-tel');
  await page.getByRole('button', { name: 'Continuer' }).click();
  return { page, erreurs, capture: (n) => captures && page.screenshot({ path: join(captures, `synchro-${nom}-${n}.png`), fullPage: nom === 'pc' }) };
}

/** Clique sur « Télécharger » et enregistre le paquet sur le disque. */
async function telecharger(page, nomFichier) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Télécharger' }).click()]);
  const chemin = join(temp, nomFichier);
  await dl.saveAs(chemin);
  console.log(`Paquet : ${dl.suggestedFilename()}`);
  return { chemin, nom: dl.suggestedFilename() };
}

const pc = await appareil('pc', { viewport: { width: 1280, height: 900 } });
const tel = await appareil('telephone', { ...devices['Pixel 7'] });

try {
  // ---------------------------------------------------------------- PC : préparation du projet
  let p = pc.page;
  await p.getByRole('button', { name: '+ Nouveau projet' }).click();
  await p.getByLabel("Code d'affaire").fill('T04');
  await p.getByLabel('Nom du projet').fill('Synchro fictive');
  await p.getByLabel('Toiture (TT)').uncheck();
  await p.getByRole('button', { name: /créer/i }).click();
  await p.getByRole('heading', { name: 'Synchro fictive' }).waitFor();
  const dossier = `${new Date().getFullYear()}-T04_Synchro-fictive`;
  await p.locator('input[type=file][accept*=pdf]').setInputFiles({
    name: 'plan R+1.pdf',
    mimeType: 'application/pdf',
    buffer: pdfFictif('Plan fictif R+1', [
      [200, 400, ['TGBT', 'LT001', '12,5 m²']],
      [500, 400, ['LOCAL CTA', 'LT002', '30 m²']],
    ]),
  });
  await p.getByRole('button', { name: 'Importer 1 plan' }).click();
  await p.getByText(/Plan importé/).waitFor();
  await p.getByRole('button', { name: 'Détecter les locaux sur tous les plans…' }).click();
  await p.getByRole('button', { name: 'Lancer la détection' }).click();
  await p.getByRole('button', { name: 'Enregistrer 2 locaux' }).click();
  await p.getByText(/2 locaux enregistrés/).waitFor();

  await p.getByRole('button', { name: 'Préparer le paquet pour le téléphone' }).dblclick(); // double clic : un seul export
  await p.getByText('Paquet prêt :').waitFor();
  await p.getByText(/stockage interne du navigateur refusé \(NoModificationAllowedError/).waitFor();
  assert.equal(await p.getByText(/^Paquet préparé :/).count(), 1);
  const aller = await telecharger(p, 'aller.zip');
  assert.match(aller.nom, new RegExp(`^${dossier}_pour-telephone_\\d{4}-\\d{2}-\\d{2}_\\d{4}\\.zip$`));

  // ---------------------------------------------------------------- téléphone : réception, visite
  p = tel.page;
  await p.locator('input[type=file][accept*=zip]').setInputFiles(aller.chemin);
  await p.getByRole('heading', { name: 'Synchro fictive' }).waitFor();
  await p.getByText(/Paquet de préparation de visite, préparé par BL/).waitFor();
  await tel.capture('1-apercu-aller');
  await p.getByRole('button', { name: 'Importer et ranger' }).click();
  await p.getByText(/Paquet importé/).waitFor();
  assert.equal(await p.locator('tbody tr').first().locator('.lien-niveau').count(), 1);

  await p.locator('.lien-niveau', { hasText: 'R+1' }).click();
  await p.locator('.visionneuse[data-fond-pret]').waitFor();
  // Appui sur l'étiquette du TGBT : photo du local, rafale de NB photos.
  await p.locator('.marqueur .marqueur-libelle', { hasText: 'TGBT' }).click();
  await p.getByText('R+1 · TGBT · photo du local').waitFor();
  await p.locator('.camera-declencheur:not([disabled])').waitFor({ timeout: 30_000 });
  for (let i = 0; i < NB; i++) await p.getByRole('button', { name: 'Prendre la photo' }).click();
  await p.waitForFunction(() => !/enregistrement/.test(document.querySelector('.camera-compteur')?.textContent ?? ''), null, { timeout: 600_000 });
  // Bouton Retour du téléphone (18/11/2026) : il ferme la visée et revient au plan, puis il ferme
  // la fiche du local, sans jamais quitter l'appli.
  await p.goBack();
  await p.locator('.camera').waitFor({ state: 'detached' });
  await p.getByRole('heading', { name: 'TGBT · R+1' }).waitFor();
  await p.goBack();
  await p.getByRole('heading', { name: 'TGBT · R+1' }).waitFor({ state: 'detached' });
  await p.locator('.visionneuse[data-fond-pret]').waitFor();
  // Une photo importée dans le panier (image différente : la fausse caméra donne toujours la même).
  await p.getByRole('tab', { name: /Panier/ }).click();
  const image = await p.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const g = c.getContext('2d');
    g.fillStyle = '#c33';
    g.fillRect(50, 50, 300, 200);
    const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
    return [...new Uint8Array(await b.arrayBuffer())];
  });
  await p.locator('input[type=file][accept="image/*,video/*"][multiple]').setInputFiles({ name: 'IMG_panier.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(image) });
  await p.getByRole('tab', { name: 'Panier (1)' }).waitFor({ timeout: 30_000 });
  await p.getByRole('button', { name: '← Projet' }).click();

  const t0 = Date.now();
  await p.getByRole('button', { name: `Exporter la visite pour le serveur (${NB + 1} photos)` }).click();
  await p.getByText('Paquet prêt :').waitFor({ timeout: 600_000 });
  console.log(`Export du téléphone : ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await tel.capture('2-export-retour');
  const retour = await telecharger(p, 'retour.zip');
  assert.match(retour.nom, /_retour-terrain_/);
  // Les photos exportées ne sont plus comptées comme nouvelles.
  await p.getByRole('button', { name: 'Exporter la visite pour le serveur (0 photo)' }).waitFor();

  // ---------------------------------------------------------------- PC : retour de terrain
  p = pc.page;
  await p.locator('section:has(h2:text("Échanges")) input[type=file]').setInputFiles(retour.chemin);
  await p.getByText(/Paquet de retour de terrain, préparé par BL-tel/).waitFor();
  const apercu = await p.locator('.apercu-import tbody').innerText();
  console.log('Aperçu :', apercu.replace(/\s*\n\s*/g, ' | '));
  // La fausse caméra renvoie souvent la même image : les doublons exacts sont écartés.
  const nouvelles = Number(/Photos nouvelles\s+(\d+)/.exec(apercu)[1]);
  assert.ok(nouvelles >= 2 && nouvelles <= NB + 1, `photos nouvelles : ${nouvelles}`);
  await pc.capture('3-apercu-retour');
  const t1 = Date.now();
  await p.getByRole('button', { name: 'Importer et ranger' }).click();
  await p.getByText(new RegExp(`${nouvelles} photos rangées en`)).waitFor({ timeout: 600_000 });
  console.log(`Import sur le PC : ${((Date.now() - t1) / 1000).toFixed(1)} s`);

  const jour = await p.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const arbo = await arborescenceOpfs(p, `simule-parent-projets/${dossier}/01_PHOTOS`);
  const jpg = arbo.filter((l) => l.endsWith('.jpg'));
  if (NB <= 5) console.log(jpg.join('\n'));
  // Rafale de la fausse caméra : images souvent identiques, écartées comme doublons à l'import.
  const tgbt = jpg.filter((l) => l.startsWith('01_R+1/R+1.TGBT/'));
  assert.ok(tgbt.length >= 1 && tgbt.length <= NB);
  assert.equal(tgbt[0], `01_R+1/R+1.TGBT/T04_R+1.TGBT_P001_${jour}_01.jpg`);
  // Colonne « Photos » du tableau des niveaux : les photos rangées sur le plan du R+1.
  assert.equal(
    await p.locator('tr:has(.lien-niveau:has-text("R+1")) td').nth(5).innerText(),
    String(tgbt.length),
  );
  assert.equal(jpg.filter((l) => l.startsWith('_A-CLASSER/')).length, 1);

  // Un second import du même paquet ne change rien. Il est glissé-déposé sur la carte des échanges (22/12/2026).
  const deposer = async (cible, fichiers) => {
    const dt = await p.evaluateHandle((fs) => {
      const d = new DataTransfer();
      for (const f of fs) d.items.add(new File([new Uint8Array(f.octets)], f.nom, { type: f.type }));
      return d;
    }, fichiers);
    for (const ev of ['dragenter', 'dragover', 'drop']) await cible.dispatchEvent(ev, { dataTransfer: dt });
  };
  const { readFileSync } = await import('node:fs');
  await deposer(p.locator('.zone-depot:has(h2:text("Échanges"))'), [
    { nom: 'retour.zip', type: 'application/zip', octets: [...readFileSync(retour.chemin)] },
  ]);
  await p.getByRole('button', { name: 'Rien de nouveau dans ce paquet' }).waitFor();
  await p.getByRole('button', { name: 'Annuler' }).click();

  // Le serveur a bien tout : réouverture et contrôle du rangement.
  await p.getByRole('button', { name: 'Actualiser et vérifier' }).click();
  await p.getByText('Arborescence vérifiée : tout est en ordre.').waitFor();

  // Rapport de visite en PDF (lot 7) : plan du niveau avec les repères, puis 3 photos par page.
  await p.getByRole('button', { name: '📄 Rapport de visite (PDF)…' }).click();
  const rapport = p.getByRole('dialog', { name: 'Rapport de visite' });
  await rapport.getByRole('button', { name: 'Créer le rapport' }).click();
  await rapport.getByText(`Rapport enregistré : 02_EXPORTS/T04_Rapport-visite_${jour}.pdf`).waitFor({ timeout: 120_000 });
  const octets = await p.evaluate(async (chemin) => {
    let d = await navigator.storage.getDirectory();
    const parties = chemin.split('/');
    for (const m of parties.slice(0, -1)) d = await d.getDirectoryHandle(m);
    return [...new Uint8Array(await (await (await d.getFileHandle(parties.at(-1))).getFile()).arrayBuffer())];
  }, `simule-parent-projets/${dossier}/02_EXPORTS/T04_Rapport-visite_${jour}.pdf`);
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.load(new Uint8Array(octets));
  const classees = nouvelles - 1; // une photo reste au panier
  // Garde + plan du R+1 + fiches (3 par page) + page des photos non classées.
  assert.equal(pdf.getPageCount(), 1 + 1 + Math.ceil(classees / 3) + 1, `pages du rapport (${classees} photos classées)`);
  if (process.env.RAPPORT_PDF) (await import('node:fs')).writeFileSync(process.env.RAPPORT_PDF, new Uint8Array(octets));
  console.log(`Rapport de visite : ${pdf.getPageCount()} pages, ${(octets.length / 1024).toFixed(0)} Ko`);
  await p.keyboard.press('Escape');
  await rapport.waitFor({ state: 'detached' });

  // Glisser-déposer de photos sur la fiche d'un local (PC) : rangées dans ce local.
  await p.locator('.lien-niveau:has-text("R+1")').click();
  await p.locator('.marqueur .marqueur-libelle', { hasText: 'LOCAL CTA' }).click();
  const fiche = p.locator('.zone-depot:has(form.fiche-local)');
  await fiche.waitFor();
  const jpeg = async (couleur) =>
    p.evaluate(async (couleur) => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 480;
      const x = c.getContext('2d');
      x.fillStyle = couleur;
      x.fillRect(0, 0, 640, 480);
      x.fillStyle = '#fff';
      x.fillRect(100, 100, 200, 150);
      return [...new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer())];
    }, couleur);
  await deposer(fiche, [
    { nom: 'depot-1.jpg', type: 'image/jpeg', octets: await jpeg('#c00') },
    { nom: 'depot-2.jpg', type: 'image/jpeg', octets: await jpeg('#00c') },
    { nom: 'notes.txt', type: 'text/plain', octets: [104, 105] },
  ]);
  await p.getByText('2 fichiers ajoutés au local LOCAL CTA.').waitFor();
  const arboCta = async () => (await arborescenceOpfs(p, `simule-parent-projets/${dossier}/01_PHOTOS`)).filter((l) => l.startsWith('01_R+1/R+1.LOCAL-CTA/') && l.endsWith('.jpg'));
  for (let i = 0; i < 50 && (await arboCta()).length < 2; i++) await p.waitForTimeout(200);
  assert.deepEqual(await arboCta(), [
    `01_R+1/R+1.LOCAL-CTA/T04_R+1.LOCAL-CTA_P002_${jour}_01.jpg`,
    `01_R+1/R+1.LOCAL-CTA/T04_R+1.LOCAL-CTA_P002_${jour}_02.jpg`,
  ].sort());
  console.log('Glisser-déposer : paquet .zip et 2 photos sur un local');
  assert.deepEqual([...pc.erreurs, ...tel.erreurs], []);
  console.log('OK : synchro');
} finally {
  await navigateur.close();
  serveur.close();
}
