// Test de bout en bout des réglages d'ergonomie du 21/11/2026, sur un téléphone simulé (Pixel 7) :
//   1. pincement à deux doigts posés sur des étiquettes de locaux : le plan zoome ;
//   2. la ligne d'un niveau ouvre le plan (sans lien souligné) ;
//   3. dictée « 🎙 Dicter » (reconnaissance simulée) : sigles corrigés (« cé té a » → CTA),
//      commentaire de la photo ;
//   4. visionneuse : détails en glissant vers le haut, zoom à deux doigts, photo supprimée en glissant
//      vers le bas (« Annuler » possible).
// Usage : npm run build && node tests/e2e/ergonomie.mjs   (CAPTURES=dossier pour les captures)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { chromium, pdfFictif, servir } from './outils.mjs';

const { devices } = createRequire(import.meta.url)('playwright');
const racine = resolve(import.meta.dirname, '../..');
const captures = process.env.CAPTURES;
const serveur = await servir(join(racine, 'dist'));
const url = `http://localhost:${serveur.address().port}/`;
const navigateur = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const contexte = await navigateur.newContext({ ...devices['Pixel 7'], permissions: ['camera', 'microphone'] });
await contexte.addInitScript(() => {
  // Reconnaissance vocale simulée : elle « entend » une phrase dont les sigles sont mal écrits.
  class ReconnaissanceFictive {
    start() {
      setTimeout(() => {
        this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'cé té a non conforme, calorifuge absent' } }] });
        this.onend?.();
      }, 300);
    }
    stop() {}
    abort() {}
  }
  window.SpeechRecognition = ReconnaissanceFictive;
});
const page = await contexte.newPage();
const erreurs = [];
page.on('pageerror', (e) => erreurs.push(String(e)));
page.on('dialog', (d) => d.accept());
const capture = (nom) => captures && page.screenshot({ path: join(captures, `ergonomie-${nom}.png`) });
const cdp = await contexte.newCDPSession(page);

/** Pincement à deux doigts : départ sur a et b, écartés d'un facteur k autour de leur milieu. */
async function pincer(a, b, k) {
  const milieu = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const points = (t) => [a, b].map((p, id) => ({ x: milieu.x + (p.x - milieu.x) * t, y: milieu.y + (p.y - milieu.y) * t, id }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(1) });
  for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(1 + ((k - 1) * i) / 10) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

try {
  await page.goto(url);
  await page.getByLabel('Initiales ou nom').fill('BL');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByRole('button', { name: '+ Nouveau projet' }).click();
  await page.getByLabel("Code d'affaire").fill('T07');
  await page.getByLabel('Nom du projet').fill('Ergonomie fictive');
  await page.getByLabel('Toiture (TT)').uncheck();
  await page.getByRole('button', { name: 'Créer le projet' }).click();
  await page.getByRole('heading', { name: 'Ergonomie fictive' }).waitFor();
  // Plan chargé : une grille serrée d'étiquettes de bureaux.
  const etiquettes = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) etiquettes.push([150 + i * 110, 250 + j * 110, [`BUREAU ${i}${j}`, `B${i}${j}0`, '12,0 m²']]);
  await page.locator('input[type=file][accept*=pdf]').setInputFiles({
    name: 'plan R+1.pdf',
    mimeType: 'application/pdf',
    buffer: pdfFictif('Plan fictif R+1', etiquettes),
  });
  await page.getByRole('button', { name: 'Importer 1 plan' }).click();
  await page.getByText(/Plan importé/).waitFor();

  // 2. La ligne du niveau est un bouton (pas de lien souligné).
  const ligne = page.getByRole('row', { name: /Ouvrir le plan R\+1/ });
  assert.equal(await ligne.locator('.lien-niveau').evaluate((e) => getComputedStyle(e).textDecorationLine), 'none');
  await capture('1-niveaux');
  await ligne.click({ position: { x: 300, y: 10 } }); // n'importe où sur la ligne
  await page.locator('.visionneuse[data-fond-pret]').waitFor();
  await page.getByRole('tab', { name: /Locaux/ }).click();
  await page.getByRole('button', { name: 'Détecter les locaux' }).click();
  await page.getByRole('button', { name: 'Enregistrer 24 locaux' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.marqueur-local').length === 24);
  await page.getByRole('tab', { name: 'Terrain' }).click();

  // 1. Pincement, les deux doigts posés sur des étiquettes.
  const zoomAvant = Number(await page.locator('.visionneuse').getAttribute('data-zoom'));
  const e1 = await page.locator('.marqueur .marqueur-libelle', { hasText: 'BUREAU 11' }).boundingBox();
  const e2 = await page.locator('.marqueur .marqueur-libelle', { hasText: 'BUREAU 22' }).boundingBox();
  await pincer({ x: e1.x + e1.width / 2, y: e1.y + e1.height / 2 }, { x: e2.x + e2.width / 2, y: e2.y + e2.height / 2 }, 2.2);
  await page.waitForTimeout(300);
  const zoomApres = Number(await page.locator('.visionneuse').getAttribute('data-zoom'));
  console.log(`Pincement sur deux étiquettes : zoom ${zoomAvant} % → ${zoomApres} %`);
  assert.ok(zoomApres > zoomAvant * 1.5, 'le plan doit zoomer');
  await page.waitForTimeout(900);
  assert.equal(await page.locator('.camera').count(), 0, 'le pincement ne doit pas ouvrir l’appareil photo');
  await capture('2-pincement');

  // 3. Deux photos du local « BUREAU 11 », puis dictée sur la dernière.
  await page.locator('.marqueur .marqueur-libelle', { hasText: 'BUREAU 11' }).click();
  await page.locator('.camera-declencheur:not([disabled])').waitFor({ timeout: 30_000 });
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Prendre la photo' }).click();
  await page.waitForFunction(() => !/enregistrement/.test(document.querySelector('.camera-compteur')?.textContent ?? ''), null, { timeout: 60_000 });
  await page.locator('.camera-derniere').getByRole('button', { name: '🎙 Dicter' }).click();
  await page.locator('.camera-info', { hasText: '« CTA non conforme, calorifuge absent » ajouté au commentaire' }).waitFor({ timeout: 15_000 });
  await capture('3-dictee');
  await page.goBack();
  await page.locator('.camera').waitFor({ state: 'detached' });

  // 4. Visionneuse (10/12/2026) : photo en plein écran, détails en glissant vers le haut, zoom à
  //    deux doigts, glisser vers le bas : photo supprimée sans confirmation, « Annuler » possible.
  await page.locator('.marqueur .marqueur-libelle', { hasText: 'BUREAU 11' }).dblclick();
  const voile = page.locator('.voile-photo');
  await voile.waitFor();
  assert.equal(await voile.locator('.photo-position').innerText(), '2/2');
  assert.equal(await voile.locator('.photo-infos').count(), 0, 'détails cachés sur téléphone');
  const zone = await voile.locator('.photo-image').boundingBox();
  const centre = { x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 };
  const glisser = async (dy, y = centre.y) => {
    await page.mouse.move(centre.x, y);
    await page.mouse.down();
    await page.mouse.move(centre.x, y + dy, { steps: 8 });
    await page.mouse.up();
  };
  await glisser(-150); // vers le haut : détails
  await voile.locator('.photo-infos').waitFor();
  assert.equal(await voile.locator('textarea').inputValue(), 'CTA non conforme, calorifuge absent');
  await glisser(150, zone.y + 60); // vers le bas, sur la photo, détails ouverts : ils se referment
  await voile.locator('.photo-infos').waitFor({ state: 'detached' });
  // Pincement à deux doigts : la photo s'agrandit.
  await pincer({ x: centre.x - 60, y: centre.y }, { x: centre.x + 60, y: centre.y }, 2.5);
  await page.waitForTimeout(200);
  const echelle = await voile.locator('.photo-cadre').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
  console.log(`Zoom à deux doigts : ×${echelle.toFixed(2)}`);
  assert.ok(echelle > 2, 'la photo doit être agrandie');
  await capture('4-zoom');
  // Double appui : retour à la taille de l'écran.
  await page.mouse.dblclick(centre.x, centre.y);
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.photo-cadre')).transform).a === 1);
  // Glisser vers le bas : supprimée tout de suite ; « Annuler » la fait revenir.
  await glisser(200);
  await page.locator('.bandeau-annuler').waitFor();
  await page.waitForFunction(() => document.querySelector('.photo-position')?.textContent === '1/1');
  await capture('5-annuler');
  await page.locator('.bandeau-annuler').getByRole('button', { name: 'Annuler' }).click();
  await page.waitForFunction(() => document.querySelector('.photo-position')?.textContent === '2/2');
  // Touche Suppr (PC) : confirmation validée par Entrée (ici acceptée), puis « Annuler » possible.
  let question = '';
  page.once('dialog', (d) => (question = d.message())); // acceptée par le gestionnaire général du test
  await page.keyboard.press('Delete');
  await page.locator('.bandeau-annuler').waitFor();
  assert.equal(question, 'Supprimer cette photo ?');
  await page.waitForFunction(() => document.querySelector('.photo-position')?.textContent === '1/1');
  await page.locator('.bandeau-annuler').getByRole('button', { name: 'Annuler' }).click();
  await page.waitForFunction(() => document.querySelector('.photo-position')?.textContent === '2/2');
  // Écran large en paysage : les détails passent dans un bandeau à gauche de la photo.
  const tailleTel = page.viewportSize();
  await page.setViewportSize({ width: 1400, height: 800 });
  await glisser(-150);
  await voile.locator('.photo-infos').waitFor();
  const infos = await voile.locator('.photo-infos').boundingBox();
  const image = await voile.locator('.photo-image').boundingBox();
  assert.ok(infos.x < image.x && Math.abs(infos.height - 800) < 2 && Math.abs(image.height - 800) < 2, 'détails à gauche, photo sur toute la hauteur');
  await voile.locator('.photo-infos .poignee').evaluate((e) => e.click());
  await voile.locator('.photo-infos').waitFor({ state: 'detached' });
  // Molette de la souris (PC) : zoom sur la photo, puis retour à la taille de l'écran.
  // (Téléphone simulé : Playwright y change la molette en défilement tactile, d'où l'évènement envoyé directement.)
  const molette = (deltaY) =>
    voile.locator('.photo-image').evaluate((e, deltaY) => {
      const r = e.getBoundingClientRect();
      e.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }));
    }, deltaY);
  await molette(-600);
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.photo-cadre')).transform).a > 1.5);
  await molette(3000);
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.photo-cadre')).transform).a === 1);
  await page.setViewportSize(tailleTel);
  // De nouveau, sans annuler : la suppression devient définitive au bout de 6 s.
  await glisser(200);
  await page.locator('.bandeau-annuler').waitFor();
  await page.locator('.bandeau-annuler').waitFor({ state: 'detached', timeout: 10_000 });
  assert.equal(await page.locator('.photo-position').innerText(), '1/1');
  console.log('Photo supprimée en glissant vers le bas (annulable) ; la visionneuse reste ouverte sur la suivante');
  const nb = await page.evaluate(async () => {
    let d = await navigator.storage.getDirectory();
    for (const m of ['projets', `${new Date().getFullYear()}-T07_Ergonomie-fictive`, '_data', 'photos']) d = await d.getDirectoryHandle(m);
    let n = 0;
    for await (const _ of d.keys()) n++;
    return n;
  });
  assert.equal(nb, 1);

  assert.deepEqual(erreurs, []);
  console.log('OK : ergonomie');
} finally {
  await navigateur.close();
  serveur.close();
}
