/**
 * Règles pures du rapport de visite (lot 7, 22/12/2026, CONCEPTION §A.6 septendecies) : nom du
 * fichier, découpage des textes en lignes, fenêtre de l'extrait de plan autour d'un repère.
 */

/** Nom du rapport rangé dans 02_EXPORTS : « XXX_Rapport-visite_2026-12-08.pdf ». */
export function nomRapportVisite(codeAffaire: string, date: string): string {
  return `${codeAffaire}_Rapport-visite_${date}.pdf`;
}

/**
 * Découpe un texte en lignes d'au plus `largeurMax` (mesure fournie par la police), en coupant
 * aux espaces ; un mot trop long est coupé au caractère. Au-delà de `maxLignes`, la dernière
 * ligne se termine par « … ».
 */
export function decouperLignes(texte: string, largeurMax: number, mesure: (t: string) => number, maxLignes = Infinity): string[] {
  const lignes: string[] = [];
  for (const paragraphe of texte.replace(/\r/g, '').split('\n')) {
    let courante = '';
    for (const mot of paragraphe.split(/\s+/).filter(Boolean)) {
      const essai = courante ? `${courante} ${mot}` : mot;
      if (mesure(essai) <= largeurMax) {
        courante = essai;
        continue;
      }
      if (courante) lignes.push(courante);
      // Mot plus large que la ligne : coupé au caractère.
      let reste = mot;
      while (mesure(reste) > largeurMax && reste.length > 1) {
        let n = reste.length - 1;
        while (n > 1 && mesure(reste.slice(0, n)) > largeurMax) n--;
        lignes.push(reste.slice(0, n));
        reste = reste.slice(n);
      }
      courante = reste;
    }
    lignes.push(courante);
  }
  while (lignes.length > 1 && lignes[lignes.length - 1] === '') lignes.pop();
  if (lignes.length <= maxLignes) return lignes;
  const gardees = lignes.slice(0, maxLignes);
  let derniere = gardees[maxLignes - 1];
  while (derniere && mesure(`${derniere}…`) > largeurMax) derniere = derniere.slice(0, -1);
  gardees[maxLignes - 1] = `${derniere.trimEnd()}…`;
  return gardees;
}

/**
 * Fenêtre carrée (en coordonnées relatives à la page) centrée sur un repère, de côté `cote` fois
 * la plus grande dimension du plan, décalée pour rester dans la page.
 * largeur / hauteur : dimensions du plan (dans n'importe quelle unité).
 */
export function fenetreExtrait(x: number, y: number, largeur: number, hauteur: number, cote = 0.22) {
  const c = cote * Math.max(largeur, hauteur);
  const w = Math.min(1, c / largeur);
  const h = Math.min(1, c / hauteur);
  const borne = (v: number, t: number) => Math.max(0, Math.min(1 - t, v - t / 2));
  return { x: borne(x, w), y: borne(y, h), w, h };
}
