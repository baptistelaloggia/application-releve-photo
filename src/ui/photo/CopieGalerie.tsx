import { useRef, useState } from 'react';
import type { Photo } from '../../domaine/types';
import type { EspaceProjet } from '../../projet/EspaceProjet';
import { texteErreur } from '../commun';
import { useRetour } from '../retour';

/**
 * Copie des photos d'une visite dans la galerie du téléphone (CONCEPTION §A.6 sexdecies, revu le 10/12/2026).
 * Une PWA ne peut pas écrire dans la galerie : chaque photo est enregistrée comme un téléchargement, dans le
 * dossier « Download » du téléphone, que la galerie affiche avec les autres photos (triées par date de prise de vue,
 * lue dans l'EXIF). Pas de menu de partage : il refusait les lots (« Permission denied ») et menait vers Google Photos.
 * Téléphone seulement ; action toujours volontaire. Les photos déjà copiées sont mémorisées sur l'appareil.
 */

const cleCopiees = (projetId: string) => `releve.copieGalerie.${projetId}`;
const PAUSE_MS = 350;

function lireCopiees(projetId: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(cleCopiees(projetId)) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function ecrireCopiees(projetId: string, ids: Set<string>) {
  try {
    localStorage.setItem(cleCopiees(projetId), JSON.stringify([...ids]));
  } catch {
    /* stockage du navigateur indisponible : la copie reste possible, sans mémoire */
  }
}

const dateLisible = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

function telecharger(blob: Blob, nom: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nom;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function CopieGalerie({ espace, surFermer }: { espace: EspaceProjet; surFermer: () => void }) {
  useRetour(true, surFermer, 2);
  const projetId = espace.projet.id;
  const dates = [...new Set(espace.photos.map((p) => p.date))].sort().reverse();
  const [date, setDate] = useState(dates[0] ?? '');
  const [copiees, setCopiees] = useState(() => lireCopiees(projetId));
  const [toutes, setToutes] = useState(false);
  const [avance, setAvance] = useState<{ fait: number; total: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const arret = useRef(false);

  const duJour = espace.photos.filter((p) => p.date === date).sort((a, b) => a.prisLe.localeCompare(b.prisLe));
  const nouvelles = duJour.filter((p) => !copiees.has(p.id));
  const aCopier = toutes ? duJour : nouvelles;
  const taille = aCopier.reduce((t, p) => t + (p.taille ?? 0), 0);

  async function copier() {
    setErreur(null);
    setMessage(null);
    arret.current = false;
    const faites = new Set(copiees);
    const liste: Photo[] = [...aCopier];
    setAvance({ fait: 0, total: liste.length });
    try {
      for (let i = 0; i < liste.length && !arret.current; i++) {
        const p = liste[i];
        telecharger(await espace.lirePhoto(p), p.fichier.split('/').pop()!);
        faites.add(p.id);
        ecrireCopiees(projetId, faites);
        setAvance({ fait: i + 1, total: liste.length });
        await new Promise((r) => setTimeout(r, PAUSE_MS));
      }
      setCopiees(new Set(faites));
      setMessage(
        arret.current
          ? 'Copie arrêtée. Les photos déjà copiées sont mémorisées.'
          : `${liste.length} fichier${liste.length > 1 ? 's' : ''} enregistré${liste.length > 1 ? 's' : ''} dans le dossier « Download » du téléphone : ils apparaissent dans la galerie.`,
      );
    } catch (e) {
      setCopiees(new Set(faites));
      setErreur(`Copie interrompue : ${texteErreur(e)}`);
    } finally {
      setAvance(null);
    }
  }

  return (
    <div className="copie-galerie carte" role="dialog" aria-label="Copier les photos dans la galerie">
      <h3>📲 Copier dans la galerie du téléphone</h3>
      {!dates.length ? (
        <p>Aucune photo dans ce projet.</p>
      ) : (
        <>
          <label>
            Visite du{' '}
            <select value={date} disabled={!!avance} onChange={(e) => setDate(e.target.value)}>
              {dates.map((d) => (
                <option key={d} value={d}>
                  {dateLisible(d)} ({espace.photos.filter((p) => p.date === d).length})
                </option>
              ))}
            </select>
          </label>
          <p className="discret petit-texte">
            {nouvelles.length < duJour.length
              ? `${duJour.length - nouvelles.length} déjà copiée${duJour.length - nouvelles.length > 1 ? 's' : ''}, ${nouvelles.length} nouvelle${nouvelles.length > 1 ? 's' : ''}. `
              : ''}
            Les fichiers vont dans le dossier « Download » du téléphone, visible dans la galerie. Au premier essai, Chrome
            demande d'autoriser le téléchargement de plusieurs fichiers : acceptez.
          </p>
          {nouvelles.length < duJour.length && (
            <label className="petit-texte">
              <input type="checkbox" checked={toutes} disabled={!!avance} onChange={(e) => setToutes(e.target.checked)} /> Recopier aussi les
              photos déjà copiées
            </label>
          )}
          <div className="boutons">
            {avance ? (
              <>
                <span>
                  Copie {avance.fait} / {avance.total}…
                </span>
                <button onClick={() => (arret.current = true)}>Arrêter</button>
              </>
            ) : (
              <button className="principal" disabled={!aCopier.length} onClick={() => void copier()}>
                Copier {aCopier.length} fichier{aCopier.length > 1 ? 's' : ''} ({Math.max(1, Math.round(taille / 1048576))} Mo)
              </button>
            )}
          </div>
        </>
      )}
      {message && <p className="texte-succes">{message}</p>}
      {erreur && <p className="texte-erreur">{erreur}</p>}
    </div>
  );
}
