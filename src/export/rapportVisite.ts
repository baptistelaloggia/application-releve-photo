import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { decouperLignes, fenetreExtrait, nomRapportVisite } from '../domaine/rapport';
import type { Photo, Plan, Repere } from '../domaine/types';
import type { EspaceProjet } from '../projet/EspaceProjet';
import { ouvrirPagePlan } from '../pdf/pdf';

/**
 * Rapport de visite en PDF (lot 7, 22/12/2026, CONCEPTION §A.6 septendecies), sur PC :
 * - page de garde (projet, date, auteurs, niveaux visités) ;
 * - pour chaque niveau : le plan avec les repères photographiés ce jour-là, puis des fiches,
 *   3 par page : « Niveau · Local · Repère », extrait du plan centré sur le repère, photo
 *   (copie annotée s'il y en a une) et commentaire.
 * Les vidéos ne figurent pas dans le rapport (elles sont seulement comptées en page de garde).
 */

const A4 = { l: 595.28, h: 841.89 };
const MARGE = 36;
const BLEU = rgb(0.43, 0.78, 0.98);
const GRIS = rgb(0.35, 0.35, 0.35);
const ROUGE_CANEVAS = '#d32f2f';
/** Plus grand côté du plan rendu en image (px) : net à l'impression, sans dépasser la mémoire. */
const PLAN_PX = 3000;
const PHOTO_PX = 1400;

export interface Avancement {
  (texte: string): void;
}

const dateLongue = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const heure = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Texte réduit aux caractères de la police standard (WinAnsi) : les autres deviennent « ? ». */
function nettoyeur(police: PDFFont) {
  const cache = new Map<string, boolean>();
  const remplacements: Record<string, string> = { '\u2192': '->', '\u2013': '-', '\u2014': '-', '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ' };
  return (texte: string) =>
    [...texte.normalize('NFC')]
      .map((c) => {
        if (remplacements[c]) return remplacements[c];
        if (c === '\n') return c;
        let ok = cache.get(c);
        if (ok === undefined) {
          try {
            police.encodeText(c);
            ok = true;
          } catch {
            ok = false;
          }
          cache.set(c, ok);
        }
        return ok ? c : '?';
      })
      .join('');
}

function canevas(l: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(l));
  c.height = Math.max(1, Math.round(h));
  return c;
}

async function enJpeg(c: HTMLCanvasElement, qualite = 0.85): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', qualite));
  if (!blob) throw new Error("Conversion d'image impossible (mémoire insuffisante ?).");
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Marque d'un repère : point rouge cerclé de blanc et étiquette rouge. Repère posé sur l'étiquette
 * d'un local (`evide`) : simple cercle rouge, pour ne pas masquer le texte du plan.
 */
function dessinerRepere(ctx: CanvasRenderingContext2D, x: number, y: number, libelle: string, taille: number, evide = false) {
  ctx.save();
  ctx.lineWidth = taille * 0.25;
  ctx.strokeStyle = evide ? ROUGE_CANEVAS : '#fff';
  ctx.fillStyle = ROUGE_CANEVAS;
  ctx.beginPath();
  ctx.arc(x, y, taille * (evide ? 1.6 : 0.55), 0, Math.PI * 2);
  if (!evide) ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = '#fff';
  ctx.font = `bold ${taille}px Arial, sans-serif`;
  const l = ctx.measureText(libelle).width + taille * 0.6;
  const h = taille * 1.35;
  const bx = x - l / 2;
  const by = y - taille * (evide ? 2 : 0.8) - h;
  ctx.fillRect(bx, by, l, h);
  ctx.strokeRect(bx, by, l, h);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(libelle, x, by + h / 2);
  ctx.restore();
}

/** Image d'une photo réduite pour le rapport (copie annotée si elle existe). */
async function imagePhoto(espace: EspaceProjet, photo: Photo): Promise<Uint8Array> {
  const source = (photo.annotations?.length ? await espace.lireAnnotee(photo).catch(() => null) : null) ?? (await espace.lirePhoto(photo));
  const bitmap = await createImageBitmap(source);
  const e = Math.min(1, PHOTO_PX / Math.max(bitmap.width, bitmap.height));
  const c = canevas(bitmap.width * e, bitmap.height * e);
  c.getContext('2d')!.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  return enJpeg(c, 0.82);
}

/** Dessine une image dans un cadre, centrée, sans la déformer. */
function placerImage(page: PDFPage, image: PDFImage, x: number, y: number, l: number, h: number) {
  const e = Math.min(l / image.width, h / image.height);
  const w = image.width * e;
  const hh = image.height * e;
  page.drawImage(image, { x: x + (l - w) / 2, y: y + (h - hh) / 2, width: w, height: hh });
}

export async function creerRapportVisite(espace: EspaceProjet, date: string, avancer: Avancement): Promise<{ nom: string; pdf: Blob }> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Rapport de visite du ${date}`);
  doc.setProducer('Relevé photo sur plans');
  const normale = await doc.embedFont(StandardFonts.Helvetica);
  const grasse = await doc.embedFont(StandardFonts.HelveticaBold);
  const propre = nettoyeur(normale);
  const { projet } = espace;

  const duJour = espace.photos.filter((p) => p.date === date);
  const photos = duJour.filter((p) => p.type !== 'video');
  const nbVideos = duJour.length - photos.length;
  const repereDe = new Map(espace.reperes.map((r) => [r.id, r]));
  const nomLocal = (r: Repere | undefined) => (r?.localId ? (espace.locaux.find((l) => l.id === r.localId)?.nom ?? 'Local') : 'Hors local');
  const libelleRepere = (r: Repere) => (r.surEtiquette ? nomLocal(r) : r.numero);

  // Photos classées, par plan (dans l'ordre des niveaux), puis local, repère et heure.
  const parPlan = new Map<string, Photo[]>();
  const nonClassees: Photo[] = [];
  for (const p of photos) {
    const r = p.repereId ? repereDe.get(p.repereId) : undefined;
    if (!r || !espace.planParId(r.planId)) nonClassees.push(p);
    else parPlan.set(r.planId, [...(parPlan.get(r.planId) ?? []), p]);
  }
  const niveaux = espace.niveaux
    .map((n) => ({ niveau: n, plan: espace.planDuNiveau(n.id) }))
    .filter((x): x is { niveau: typeof x.niveau; plan: Plan } => !!x.plan && parPlan.has(x.plan.id));
  const cleTri = (p: Photo) => {
    const r = repereDe.get(p.repereId!)!;
    return `${nomLocal(r).toLowerCase()}|${r.numero}|${p.prisLe}`;
  };

  // ------------------------------------------------------------ page de garde
  const garde = doc.addPage([A4.l, A4.h]);
  let y = A4.h - 120;
  garde.drawText('Rapport de visite', { x: MARGE, y, size: 28, font: grasse });
  y -= 40;
  garde.drawText(propre(projet.nom), { x: MARGE, y, size: 18, font: grasse });
  y -= 24;
  garde.drawText(propre(`Affaire ${projet.codeAffaire}`), { x: MARGE, y, size: 12, font: normale, color: GRIS });
  y -= 36;
  const auteurs = [...new Set(duJour.map((p) => p.prisPar).filter(Boolean))].join(', ');
  const lignesGarde = [
    `Date de la visite : ${dateLongue(date)}`,
    auteurs ? `Photos prises par : ${auteurs}` : '',
    `${photos.length} photo${photos.length > 1 ? 's' : ''}${nbVideos ? ` (et ${nbVideos} vidéo${nbVideos > 1 ? 's' : ''}, non reprises dans ce rapport)` : ''}`,
  ].filter(Boolean);
  for (const t of lignesGarde) {
    for (const l of decouperLignes(propre(t), A4.l - 2 * MARGE, (s) => normale.widthOfTextAtSize(s, 12))) {
      garde.drawText(l, { x: MARGE, y, size: 12, font: normale });
      y -= 18;
    }
  }
  y -= 18;
  garde.drawText('Niveaux visités', { x: MARGE, y, size: 14, font: grasse });
  y -= 22;
  for (const { niveau, plan } of niveaux) {
    const n = parPlan.get(plan.id)!.length;
    garde.drawText(propre(`${niveau.code} · ${espace.libelle(niveau)} : ${n} photo${n > 1 ? 's' : ''}`), { x: MARGE + 12, y, size: 12, font: normale });
    y -= 18;
  }
  if (nonClassees.length) garde.drawText(propre(`Photos non classées : ${nonClassees.length}`), { x: MARGE + 12, y, size: 12, font: normale });

  // ------------------------------------------------------------ fiches (3 par page)
  const HAUT_BLOC = (A4.h - 2 * MARGE - 18) / 3;
  let page: PDFPage | null = null;
  let rang = 3;
  const entete = (titre: string) => {
    page = doc.addPage([A4.l, A4.h]);
    page.drawText(propre(titre), { x: MARGE, y: A4.h - MARGE + 4, size: 9, font: normale, color: GRIS });
    rang = 0;
  };
  async function fiche(titre: string, photo: Photo, extrait: PDFImage | null, enteteSection: string) {
    if (rang >= 3) entete(enteteSection);
    const p = page as unknown as PDFPage;
    const haut = A4.h - MARGE - 18 - rang * HAUT_BLOC;
    rang++;
    // Bandeau titre : « Niveau · Local · Repère », heure et auteur à droite.
    const hb = 18;
    p.drawRectangle({ x: MARGE, y: haut - hb, width: A4.l - 2 * MARGE, height: hb, color: BLEU });
    const droite = propre(`${heure(photo.prisLe)}${photo.prisPar ? ` · ${photo.prisPar}` : ''}`);
    const ld = normale.widthOfTextAtSize(droite, 9);
    const titreCourt = decouperLignes(propre(titre), A4.l - 2 * MARGE - ld - 20, (s) => grasse.widthOfTextAtSize(s, 11), 1)[0];
    p.drawText(titreCourt, { x: MARGE + 6, y: haut - hb + 5, size: 11, font: grasse });
    p.drawText(droite, { x: A4.l - MARGE - 6 - ld, y: haut - hb + 5, size: 9, font: normale });
    // Commentaire sous les images (3 lignes au plus).
    const taille = 9;
    const commentaire = photo.commentaire?.trim()
      ? decouperLignes(propre(photo.commentaire.trim()), A4.l - 2 * MARGE, (s) => normale.widthOfTextAtSize(s, taille), 3)
      : [];
    const hc = commentaire.length * (taille + 3) + (commentaire.length ? 6 : 0);
    const hi = HAUT_BLOC - hb - hc - 14;
    const yi = haut - hb - 6 - hi;
    const le = Math.min(hi, 200);
    if (extrait) {
      placerImage(p, extrait, MARGE, yi, le, hi);
      p.drawRectangle({ x: MARGE, y: yi, width: le, height: hi, borderColor: GRIS, borderWidth: 0.5 });
    } else {
      p.drawText('Photo non classée', { x: MARGE + 6, y: yi + hi / 2, size: 9, font: normale, color: GRIS });
    }
    const image = await doc.embedJpg(await imagePhoto(espace, photo));
    placerImage(p, image, MARGE + le + 10, yi, A4.l - 2 * MARGE - le - 10, hi);
    let yc = yi - 6 - taille;
    for (const l of commentaire) {
      p.drawText(l, { x: MARGE, y: yc, size: taille, font: normale });
      yc -= taille + 3;
    }
  }

  let fait = 0;
  for (const { niveau, plan } of niveaux) {
    const liste = [...parPlan.get(plan.id)!].sort((a, b) => cleTri(a).localeCompare(cleTri(b)));
    avancer(`Plan du niveau ${niveau.code}…`);
    // Rendu du plan à haute définition, une seule fois par niveau.
    const pdfPage = await ouvrirPagePlan(`rapport:${plan.empreinte}`, await espace.lirePlan(plan));
    const v1 = pdfPage.getViewport({ scale: 1 });
    const echelle = PLAN_PX / Math.max(v1.width, v1.height);
    const vue = pdfPage.getViewport({ scale: echelle });
    const propreCanevas = canevas(vue.width, vue.height);
    const ctx0 = propreCanevas.getContext('2d')!;
    ctx0.fillStyle = '#fff';
    ctx0.fillRect(0, 0, propreCanevas.width, propreCanevas.height);
    await pdfPage.render({ canvas: propreCanevas, viewport: vue }).promise;
    const W = propreCanevas.width;
    const H = propreCanevas.height;
    const tailleMarque = Math.max(14, Math.round(Math.max(W, H) * 0.009));

    // Page du plan avec tous les repères photographiés ce jour-là.
    const reperes = [...new Set(liste.map((p) => p.repereId!))].map((id) => repereDe.get(id)!);
    const avecReperes = canevas(W, H);
    const ctx = avecReperes.getContext('2d')!;
    ctx.drawImage(propreCanevas, 0, 0);
    for (const r of reperes) dessinerRepere(ctx, r.x * W, r.y * H, libelleRepere(r), tailleMarque, !!r.surEtiquette);
    const imagePlan = await doc.embedJpg(await enJpeg(avecReperes));
    avecReperes.width = avecReperes.height = 1; // mémoire libérée
    const paysage = W > H;
    const pagePlan = doc.addPage(paysage ? [A4.h, A4.l] : [A4.l, A4.h]);
    const [pl, ph] = paysage ? [A4.h, A4.l] : [A4.l, A4.h];
    pagePlan.drawText(propre(`${niveau.code} · ${espace.libelle(niveau)}`), { x: MARGE, y: ph - MARGE - 4, size: 16, font: grasse });
    pagePlan.drawText(propre(`Repères photographiés le ${dateLongue(date)}`), { x: MARGE, y: ph - MARGE - 20, size: 10, font: normale, color: GRIS });
    placerImage(pagePlan, imagePlan, MARGE, MARGE, pl - 2 * MARGE, ph - 2 * MARGE - 30);

    // Extraits du plan autour de chaque repère (une fois par repère).
    const extraits = new Map<string, PDFImage>();
    for (const r of reperes) {
      const f = fenetreExtrait(r.x, r.y, W, H);
      const sx = f.x * W;
      const sy = f.y * H;
      const sw = f.w * W;
      const sh = f.h * H;
      const e = Math.min(1, 700 / Math.max(sw, sh));
      const c = canevas(sw * e, sh * e);
      const cx = c.getContext('2d')!;
      cx.drawImage(propreCanevas, sx, sy, sw, sh, 0, 0, c.width, c.height);
      dessinerRepere(cx, (r.x * W - sx) * e, (r.y * H - sy) * e, libelleRepere(r), Math.max(12, tailleMarque * e * 1.6), !!r.surEtiquette);
      extraits.set(r.id, await doc.embedJpg(await enJpeg(c, 0.85)));
    }
    propreCanevas.width = propreCanevas.height = 1;

    rang = 3; // les fiches d'un niveau commencent sur une nouvelle page
    for (const p of liste) {
      avancer(`Photos : ${++fait} / ${photos.length}`);
      const r = repereDe.get(p.repereId!)!;
      const titre = r.surEtiquette ? `${niveau.code} · ${nomLocal(r)}` : `${niveau.code} · ${nomLocal(r)} · ${r.numero}`;
      await fiche(titre, p, extraits.get(r.id) ?? null, `${projet.nom} · ${niveau.code} · visite du ${date}`);
    }
  }
  if (nonClassees.length) {
    rang = 3;
    for (const p of [...nonClassees].sort((a, b) => a.prisLe.localeCompare(b.prisLe))) {
      avancer(`Photos : ${++fait} / ${photos.length}`);
      await fiche('Photo non classée', p, null, `${projet.nom} · photos non classées · visite du ${date}`);
    }
  }

  // Pied de page : numéro de page.
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const t = `${i + 1} / ${pages.length}`;
    p.drawText(t, { x: p.getWidth() - MARGE - normale.widthOfTextAtSize(t, 8), y: MARGE / 2, size: 8, font: normale, color: GRIS });
  });
  avancer('Enregistrement du PDF…');
  const octets = await doc.save();
  return { nom: nomRapportVisite(projet.codeAffaire, date), pdf: new Blob([octets as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }) };
}
