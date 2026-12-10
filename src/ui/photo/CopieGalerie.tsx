import { useState } from 'react';
import type { Photo } from '../../domaine/types';
import type { EspaceProjet } from '../../projet/EspaceProjet';
import { texteErreur } from '../commun';
import { useRetour } from '../retour';

/**
 * Copie des photos d'une visite dans le téléphone (10/12/2026, CONCEPTION §A.6 sexdecies).
 * Une PWA ne peut pas écrire dans la galerie : les photos passent par le menu de partage
 * d'Android (Google Photos, Fichiers…). Action toujours volontaire, jamais automatique : le choix
 * de l'appli de destination appartient à l'utilisateur (écart possible à CONCEPTION §A.4 si c'est
 * un service en ligne, signalé à l'écran).
 *
 * Le partage doit suivre de près un appui (règle des navigateurs) : les fichiers sont d'abord lus,
 * puis chaque lot est partagé par son propre bouton.
 */

/** Fichiers par partage : au-delà, certains téléphones refusent [À VÉRIFIER selon le modèle]. */
const PAR_LOT = 20;

export function partageFichiersDisponible(): boolean {
  try {
    const essai = new File([new Uint8Array(1)], 'essai.jpg', { type: 'image/jpeg' });
    return typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [essai] });
  } catch {
    return false;
  }
}

const dateLisible = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const typeMime = (p: Photo) => (p.type === 'video' ? (p.extension === 'webm' ? 'video/webm' : 'video/mp4') : 'image/jpeg');

export function CopieGalerie({ espace, surFermer }: { espace: EspaceProjet; surFermer: () => void }) {
  useRetour(true, surFermer, 2);
  // Dates de visite, la plus récente d'abord.
  const dates = [...new Set(espace.photos.map((p) => p.date))].sort().reverse();
  const [date, setDate] = useState(dates[0] ?? '');
  const [lots, setLots] = useState<{ fichiers: File[]; fait: boolean }[] | null>(null);
  const [etat, setEtat] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const photos = espace.photos.filter((p) => p.date === date).sort((a, b) => a.fichier.localeCompare(b.fichier));
  const taille = photos.reduce((t, p) => t + (p.taille ?? 0), 0);

  async function preparer() {
    setErreur(null);
    setEtat('Lecture des photos…');
    try {
      const fichiers: File[] = [];
      for (const p of photos) {
        const blob = await espace.lirePhoto(p);
        fichiers.push(new File([blob], p.fichier.split('/').pop()!, { type: typeMime(p), lastModified: Date.parse(p.prisLe) }));
      }
      const l = [];
      for (let i = 0; i < fichiers.length; i += PAR_LOT) l.push({ fichiers: fichiers.slice(i, i + PAR_LOT), fait: false });
      setLots(l);
      setEtat(null);
    } catch (e) {
      setEtat(null);
      setErreur(texteErreur(e));
    }
  }

  async function partager(i: number) {
    if (!lots) return;
    setErreur(null);
    try {
      await navigator.share({ files: lots[i].fichiers });
      setLots(lots.map((l, j) => (j === i ? { ...l, fait: true } : l)));
    } catch (e) {
      // Partage annulé par l'utilisateur : rien à signaler.
      if (!(e instanceof DOMException && e.name === 'AbortError')) setErreur(`Partage impossible : ${texteErreur(e)}`);
    }
  }

  return (
    <div className="copie-galerie carte" role="dialog" aria-label="Copier les photos dans le téléphone">
      <h3>📲 Copier les photos dans le téléphone</h3>
      {!dates.length ? (
        <p>Aucune photo dans ce projet.</p>
      ) : (
        <>
          <label>
            Visite du{' '}
            <select
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setLots(null);
              }}
            >
              {dates.map((d) => (
                <option key={d} value={d}>
                  {dateLisible(d)} ({espace.photos.filter((p) => p.date === d).length})
                </option>
              ))}
            </select>
          </label>
          <p className="discret petit-texte">
            {photos.length} fichier{photos.length > 1 ? 's' : ''}, {(taille / 1048576).toFixed(0)} Mo. Dans le menu de partage, choisissez
            par exemple « Fichiers » (copie dans le téléphone) ou « Google Photos ».
          </p>
          <p className="discret petit-texte avertissement">
            ⚠ Google Photos ou un autre service en ligne place les photos du client sur un compte extérieur à l'entreprise : à valider avec
            la DSI.
          </p>
          {!lots ? (
            <button className="principal" disabled={!photos.length || !!etat} onClick={() => void preparer()}>
              {etat ?? 'Préparer'}
            </button>
          ) : (
            <div className="boutons">
              {lots.map((l, i) => (
                <button key={i} className={l.fait ? '' : 'principal'} onClick={() => void partager(i)}>
                  {l.fait ? '✓ ' : ''}Partager {lots.length > 1 ? `${i * PAR_LOT + 1} à ${i * PAR_LOT + l.fichiers.length}` : `les ${l.fichiers.length} fichiers`}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {erreur && <p className="texte-erreur">{erreur}</p>}
    </div>
  );
}
