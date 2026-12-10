// Visite en sous-sol (09/12/2026) : appareil photo et mosaïque, dans Chromium avec une caméra simulée.
//   1. La visée propose la lampe et le grand angle (caméra simulée qui les annonce) ; visée sombre :
//      la lampe est conseillée.
//   2. Après chaque photo, l'image reste figée à l'écran avec le contrôle de netteté :
//      photo nette → « ✓ Nette », puis la visée revient seule ;
//      photo floue → « ⚠ Photo floue », « Supprimer et reprendre » la supprime.
//   3. Mosaïque plein écran des photos du niveau, filtre « Floues », photo en plein écran sans
//      menus (« ⓘ » pour les détails) ; le bouton Retour ferme la photo, puis la mosaïque.
//   4. Mode « local » : l'appui long crée « Local 01 », qui se renomme dans sa fiche.
// Usage : npm run build && node tests/e2e/camera-mosaique.mjs   (CAPTURES=dossier)
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { chromium, pdfFictif, servir } from './outils.mjs';

const racine = resolve(import.meta.dirname, '../..');
const captures = process.env.CAPTURES;
const serveur = await servir(join(racine, 'dist'));
const url = `http://localhost:${serveur.address().port}/`;
const navigateur = await chromium.launch();
const contexte = await navigateur.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, permissions: ['camera'] });
await contexte.addInitScript(() => {
  // Téléphone simulé : la copie dans la galerie n'est proposée que sur téléphone.
  Object.defineProperty(navigator, 'userAgentData', { value: { mobile: true }, configurable: true });
  delete window.showDirectoryPicker;
  delete Window.prototype.showDirectoryPicker;
  // Caméra simulée : une scène de local technique, nette ou floue (window.__flou), claire ou
  // sombre (window.__sombre). Elle annonce une lampe et un zoom 0,5× ; les réglages demandés
  // sont notés dans window.__reglages. Pas d'ImageCapture : la photo est copiée de la visée.
  delete window.ImageCapture;
  window.__flou = false;
  window.__sombre = false;
  window.__reglages = [];
  navigator.mediaDevices.getUserMedia = async () => {
    const c = document.createElement('canvas');
    c.width = 1280;
    c.height = 960;
    const g = c.getContext('2d');
    const dessiner = () => {
      g.filter = window.__flou ? 'blur(10px)' : 'none';
      const l = window.__sombre ? 0.12 : 1;
      g.fillStyle = `rgb(${190 * l},${190 * l},${180 * l})`;
      g.fillRect(0, 0, 1280, 960);
      for (let i = 0; i < 8; i++) {
        g.fillStyle = `rgb(${(60 + i * 15) * l},${70 * l},${90 * l})`;
        g.fillRect(80 + i * 150, 0, 30 + i * 4, 960);
      }
      for (let i = 0; i < 12; i++) {
        g.fillStyle = `rgb(${240 * l},${240 * l},${240 * l})`;
        g.fillRect(120 + (i % 4) * 280, 200 + Math.floor(i / 4) * 220, 220, 90);
        g.fillStyle = `rgb(${15 * l},${15 * l},${15 * l})`;
        g.font = 'bold 30px sans-serif';
        g.fillText(`CTA-0${i} 4500`, 130 + (i % 4) * 280, 255 + Math.floor(i / 4) * 220);
      }
    };
    dessiner();
    // Arrêté avec la piste : sinon chaque ouverture de la visée ajoute un dessin flou en boucle, qui
    // finit par saturer le navigateur (une seconde par accès aux fichiers).
    const minuteur = setInterval(dessiner, 100);
    const flux = c.captureStream(15);
    const piste = flux.getVideoTracks()[0];
    const arreter = piste.stop.bind(piste);
    piste.stop = () => {
      clearInterval(minuteur);
      arreter();
    };
    piste.getCapabilities = () => ({ torch: true, zoom: { min: 0.5, max: 4 } });
    piste.applyConstraints = async (r) => void window.__reglages.push(JSON.stringify(r));
    return flux;
  };
});
const page = await contexte.newPage();
const erreurs = [];
page.on('pageerror', (e) => erreurs.push(String(e)));
page.on('dialog', (d) => d.accept());
const capture = (nom) => captures && page.screenshot({ path: join(captures, `camera-${nom}.png`) });

try {
  await page.goto(url);
  await page.getByLabel('Initiales ou nom').fill('BL');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByRole('button', { name: '+ Nouveau projet' }).click();
  await page.getByLabel("Code d'affaire").fill('T09');
  await page.getByLabel('Nom du projet').fill('Sous-sol fictif');
  await page.getByLabel('Toiture (TT)').uncheck();
  await page.getByRole('button', { name: 'Créer le projet' }).click();
  await page.getByRole('heading', { name: 'Sous-sol fictif' }).waitFor();
  await page.locator('input[type=file][accept*=pdf]').setInputFiles({
    name: 'plan R+1.pdf',
    mimeType: 'application/pdf',
    buffer: pdfFictif('Plan fictif R+1', [[200, 400, ['CHAUFFERIE', 'LT001', '40 m²']], [500, 400, ['LOCAL CTA', 'LT002', '30 m²']]]),
  });
  await page.getByRole('button', { name: 'Importer 1 plan' }).click();
  await page.getByText(/Plan importé/).waitFor();
  await page.locator('tr:has(strong:text-is("R+1"))').locator('td').first().click();
  await page.locator('.visionneuse[data-fond-pret]').waitFor();
  await page.getByRole('tab', { name: /Locaux/ }).click();
  await page.getByRole('button', { name: 'Détecter les locaux' }).click();
  await page.getByRole('button', { name: 'Enregistrer 2 locaux' }).click();
  await page.getByRole('button', { name: 'Enregistrer 2 locaux' }).waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.marqueur .marqueur-libelle').length === 2);

  // 1. Visée : lampe et grand angle proposés.
  await page.locator('.marqueur .marqueur-libelle', { hasText: 'CHAUFFERIE' }).click();
  await page.locator('.camera-declencheur:not([disabled])').waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: '🔦 Lampe' }).click();
  await page.getByRole('button', { name: '⤢ ×0,5' }).click();
  await page.locator('button[aria-pressed="true"]', { hasText: '⤢ ×0,5' }).waitFor();
  const reglages = await page.evaluate(() => window.__reglages);
  assert.deepEqual(reglages, ['{"advanced":[{"torch":true}]}', '{"advanced":[{"zoom":0.5}]}']);
  await page.getByRole('button', { name: '🔦 Lampe' }).click(); // lampe éteinte
  await page.evaluate(() => (window.__sombre = true));
  await page.locator('.camera-sombre', { hasText: 'Peu de lumière' }).waitFor({ timeout: 5000 });
  await capture('1-sombre');
  await page.evaluate(() => (window.__sombre = false));
  await page.locator('.camera-sombre').waitFor({ state: 'detached', timeout: 5000 });

  // 2. Photo nette : figée avec « ✓ Nette », puis la visée revient seule.
  await page.getByRole('button', { name: 'Prendre la photo' }).click();
  const verdict = page.locator('.camera-verdict');
  await verdict.filter({ hasText: '✓ Nette' }).waitFor({ timeout: 15_000 });
  console.log(`Photo nette : ${await verdict.innerText()}`);
  await capture('2-nette');
  await page.locator('.camera-revue.visible').waitFor({ state: 'detached', timeout: 5000 }).catch(() => undefined);
  await page.waitForFunction(() => !document.querySelector('.camera-revue.visible'), null, { timeout: 5000 });

  // Photo floue : l'alerte reste affichée ; « Supprimer et reprendre » la supprime.
  await page.evaluate(() => (window.__flou = true));
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Prendre la photo' }).click();
  await verdict.filter({ hasText: '⚠ Photo floue' }).waitFor({ timeout: 15_000 });
  console.log(`Photo floue : ${(await verdict.innerText()).replace(/\n/g, ' ')}`);
  await capture('3-floue');
  await page.waitForTimeout(2000);
  assert.equal(await page.locator('.camera-revue.visible.floue').count(), 1, "l'alerte de flou doit rester affichée");
  await page.getByRole('button', { name: '🗑 Supprimer et reprendre' }).click();
  await page.locator('.camera-info', { hasText: 'Photo floue supprimée' }).waitFor();
  // Une seconde photo floue, gardée : elle apparaîtra dans le filtre « Floues » de la mosaïque.
  await page.getByRole('button', { name: 'Prendre la photo' }).click();
  await verdict.filter({ hasText: '⚠ Photo floue' }).waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Garder' }).click();
  await page.waitForFunction(() => !/enregistrement/.test(document.querySelector('.camera-compteur')?.textContent ?? ''), null, { timeout: 60_000 });
  assert.match(await page.locator('.camera-compteur').innerText(), /^2 prises/);
  // Accès aux dernières photos depuis la visée (à la place de « Appareil du téléphone »).
  await page.getByRole('button', { name: 'Dernières photos prises' }).click();
  await page.locator('.camera .mosaique').waitFor();
  assert.equal(await page.locator('.camera .mosaique .mosaique-case').count(), 2);
  await capture('3b-dernieres');
  await page.goBack(); // Retour : ferme la mosaïque, la visée reste ouverte
  await page.locator('.camera .mosaique').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.camera').count(), 1);
  await page.goBack();
  await page.locator('.camera').waitFor({ state: 'detached' });
  // Réouverture : le grand angle (×0,5) est repris, la lampe éteinte reste éteinte.
  await page.evaluate(() => (window.__reglages = []));
  await page.locator('.marqueur .marqueur-libelle', { hasText: 'CHAUFFERIE' }).click();
  await page.locator('button[aria-pressed="true"]', { hasText: '⤢ ×0,5' }).waitFor({ timeout: 10_000 });
  assert.deepEqual(await page.evaluate(() => window.__reglages), ['{"advanced":[{"zoom":0.5}]}']);
  await page.goBack();
  await page.locator('.camera').waitFor({ state: 'detached' });

  // 3. Mosaïque du niveau.
  await page.getByRole('button', { name: 'Toutes les photos du niveau' }).click();
  const mosaique = page.locator('.mosaique');
  await mosaique.waitFor();
  assert.equal(await mosaique.locator('.mosaique-case').count(), 2);
  assert.equal(await mosaique.locator('.mosaique-case.floue').count(), 1);
  await capture('4-mosaique');
  await mosaique.getByRole('button', { name: '⚠ Floues (1)' }).click();
  assert.equal(await mosaique.locator('.mosaique-case').count(), 1);
  await mosaique.getByRole('button', { name: /⚠ Floues/ }).click();
  await mosaique.locator('.mosaique-case').first().click();
  const voile = page.locator('.voile-photo.epure');
  await voile.waitFor();
  assert.equal(await voile.locator('.photo-infos').count(), 0, 'pas de menus en plein écran');
  assert.equal(await voile.locator('.photo-position').innerText(), '1/2');
  await voile.getByRole('button', { name: 'Photo suivante' }).click();
  await voile.locator('.photo-position', { hasText: '2/2' }).waitFor();
  await voile.locator('.photo-floue').waitFor();
  await capture('5-plein-ecran');
  await voile.getByRole('button', { name: 'Détails et outils' }).click();
  await voile.locator('.photo-infos').waitFor();
  await page.goBack();
  await voile.waitFor({ state: 'detached' });
  await mosaique.waitFor();
  await page.goBack();
  await mosaique.waitFor({ state: 'detached' });
  await page.locator('.visionneuse').waitFor();

  // 4. Mode « local » (10/12/2026) : l'appui long crée « Local 01 » et ouvre la visée ; au retour,
  //    la fiche du nouveau local s'ouvre pour le renommer.
  await page.getByRole('button', { name: /^Mode point/ }).click();
  await page.getByRole('button', { name: /^Mode local/ }).waitFor();
  const cta = await page.locator('.marqueur .marqueur-libelle', { hasText: 'LOCAL CTA' }).boundingBox();
  // Appui long du doigt (événements tactiles).
  const cdp = await contexte.newCDPSession(page);
  const doigt = [{ x: cta.x + cta.width / 2, y: cta.y + 110, id: 0 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: doigt });
  await page.waitForTimeout(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(1500); await capture('dbg-local');
  await page.locator('.camera-titre', { hasText: 'Local 01' }).waitFor({ timeout: 15_000 });
  await page.locator('.camera-declencheur:not([disabled])').waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Prendre la photo' }).click();
  await page.waitForFunction(() => /1 prise/.test(document.querySelector('.camera-compteur')?.textContent ?? ''), null, { timeout: 30_000 });
  await page.waitForFunction(() => !/enregistrement/.test(document.querySelector('.camera-compteur')?.textContent ?? ''), null, { timeout: 60_000 });
  await page.goBack();
  await page.locator('.camera').waitFor({ state: 'detached' });
  const nom = page.locator('.fiche-local input').first();
  await nom.waitFor();
  assert.equal(await nom.inputValue(), 'Local 01');
  await nom.fill('Sous-station');
  await nom.press('Enter');
  await page.locator('.marqueur .marqueur-libelle', { hasText: 'Sous-station' }).waitFor();
  await page.waitForTimeout(1000);
  assert.equal(await page.getByText('Introuvable').count(), 0, 'pas d’erreur au renommage');
  await capture('6-mode-local');

  // 5. Photo prise téléphone tenu en paysage, écran resté en portrait (10/12/2026) : tournée
  //    d'office. La visée simulée fait 1 280 × 960 ; haut du téléphone à gauche → quart antihoraire.
  await page.evaluate(() => (window.__flou = false));
  await page.goBack(); // fiche du local fermée
  await page.locator('.marqueur .marqueur-libelle', { hasText: 'CHAUFFERIE' }).click();
  await page.locator('.camera-declencheur:not([disabled])').waitFor({ timeout: 30_000 });
  await page.evaluate(() => {
    const e = new Event('devicemotion');
    e.accelerationIncludingGravity = { x: 9.8, y: 0.3, z: 0 };
    window.dispatchEvent(e);
  });
  await page.getByRole('button', { name: 'Prendre la photo' }).click();
  await page.waitForFunction(() => /1 prise/.test(document.querySelector('.camera-compteur')?.textContent ?? ''), null, { timeout: 30_000 });
  await page.waitForFunction(() => !/enregistrement/.test(document.querySelector('.camera-compteur')?.textContent ?? ''), null, { timeout: 60_000 });
  await page.goBack();
  await page.locator('.camera').waitFor({ state: 'detached' });
  const dimensions = () =>
    page.evaluate(async () => {
      let d = await navigator.storage.getDirectory();
      d = await d.getDirectoryHandle('projets');
      for await (const [n, h] of d.entries()) if (n.includes('Sous-sol')) d = h;
      d = await (await d.getDirectoryHandle('_data')).getDirectoryHandle('photos');
      const photos = [];
      for await (const [, f] of d.entries()) photos.push(JSON.parse(await (await f.getFile()).text()));
      const p = photos.sort((a, b) => b.prisLe.localeCompare(a.prisLe))[0];
      return `${p.largeur}×${p.hauteur}`;
    });
  assert.equal(await dimensions(), '960×1280', 'photo en paysage tournée');
  // Le niveau affiche son nombre de photos dans la liste, sans le nom du fichier PDF.
  assert.match(await page.getByLabel('Niveau affiché').locator('option:checked').innerText(), /R\+1 · .* \(4\)$/);
  assert.equal(await page.getByText(/\.pdf · ind\./).count(), 0);

  // 6. Rotation à la main dans la visionneuse : ↻ remet la photo en paysage.
  await page.getByRole('button', { name: 'Toutes les photos du niveau' }).click();
  await mosaique.waitFor();
  // Zoom des vignettes (PC) : plus grandes, et gardé à la réouverture.
  const tailleCase = () => mosaique.evaluate((e) => e.style.getPropertyValue('--case'));
  const tailleAvant = await tailleCase();
  await mosaique.getByRole('button', { name: 'Vignettes plus grandes' }).click();
  await mosaique.getByRole('button', { name: 'Vignettes plus grandes' }).click();
  const tailleApres = await tailleCase();
  assert.ok(parseInt(tailleApres) > parseInt(tailleAvant), `vignettes agrandies (${tailleAvant} → ${tailleApres})`);
  await capture('7-mosaique-zoom');
  // Ordre de la mosaïque : CHAUFFERIE (3 photos, la dernière est celle prise en paysage), puis Sous-station.
  await mosaique.locator('.mosaique-case').nth(2).click();
  await voile.waitFor();
  assert.equal(await voile.locator('.photo-position').innerText(), '3/4');
  await voile.getByRole('button', { name: 'Détails et outils' }).click();
  await voile.getByRole('button', { name: 'Tourner à droite' }).click();
  for (let i = 0; i < 50 && (await dimensions()) !== '1280×960'; i++) await page.waitForTimeout(200);
  assert.equal(await dimensions(), '1280×960', 'photo tournée à la main');
  await page.goBack();
  await voile.waitFor({ state: 'detached' });
  await page.goBack();
  await mosaique.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Toutes les photos du niveau' }).click();
  assert.equal(await tailleCase(), tailleApres, 'zoom des vignettes gardé');
  await page.goBack();
  await mosaique.waitFor({ state: 'detached' });

  // Mosaïque de tout le projet, depuis l'écran du projet (le Retour ferme d'abord la fiche du local).
  const titre = page.getByRole('heading', { name: 'Sous-sol fictif' });
  for (let i = 0; i < 3 && !(await titre.isVisible()); i++) {
    await page.goBack();
    await page.waitForTimeout(300);
  }
  await page.getByRole('button', { name: '▦ Toutes les photos du projet (4)' }).click();
  await mosaique.waitFor();
  assert.equal(await mosaique.locator('.mosaique-case').count(), 4);
  await page.goBack();
  await page.getByRole('heading', { name: 'Sous-sol fictif' }).waitFor();

  // Copie des photos de la visite dans la galerie du téléphone : un téléchargement par photo (§A.6 sexdecies).
  const telecharges = [];
  page.on('download', (d) => telecharges.push(d.suggestedFilename()));
  await page.getByRole('button', { name: '📲 Copier les photos dans la galerie' }).click();
  const copie = page.getByRole('dialog', { name: 'Copier les photos dans la galerie' });
  await copie.getByRole('button', { name: /^Copier 4 fichiers/ }).click();
  await copie.getByText('4 fichiers enregistrés').waitFor({ timeout: 15000 });
  for (let i = 0; i < 20 && telecharges.length < 4; i++) await page.waitForTimeout(200);
  assert.equal(telecharges.length, 4, `téléchargements : ${telecharges.join(', ')}`);
  for (const f of telecharges) assert.match(f, /_P\d{3}_\d{4}-\d{2}-\d{2}_\d{2}\.jpg$/, f);
  // Les photos déjà copiées sont mémorisées : plus rien de nouveau à copier.
  await copie.getByText('4 déjà copiées, 0 nouvelle').waitFor();
  await page.goBack();
  await copie.waitFor({ state: 'detached' });

  assert.deepEqual(erreurs, []);
  console.log('OK : appareil photo et mosaïque');
} finally {
  await navigateur.close();
  serveur.close();
}
