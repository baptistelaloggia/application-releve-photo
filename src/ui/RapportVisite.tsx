import { useEffect, useState } from 'react';
import type { EspaceProjet } from '../projet/EspaceProjet';
import { creerRapportVisite } from '../export/rapportVisite';
import { texteErreur } from './commun';
import { useRetour } from './retour';

/** Rapport de visite en PDF, sur PC (lot 7, 22/12/2026, CONCEPTION §A.6 septendecies). */

const dateLisible = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export function RapportVisite({ espace, surFermer }: { espace: EspaceProjet; surFermer: () => void }) {
  useRetour(true, surFermer, 2);
  const dates = [...new Set(espace.photos.filter((p) => p.type !== 'video').map((p) => p.date))].sort().reverse();
  const [date, setDate] = useState(dates[0] ?? '');
  const [etape, setEtape] = useState<string | null>(null);
  const [resultat, setResultat] = useState<{ chemin: string; url: string } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => () => void (resultat && URL.revokeObjectURL(resultat.url)), [resultat]);

  async function creer() {
    setErreur(null);
    setResultat(null);
    setEtape('Préparation…');
    try {
      const { nom, pdf } = await creerRapportVisite(espace, date, setEtape);
      setEtape('Enregistrement dans 02_EXPORTS…');
      const chemin = await espace.ecrireExport(nom, pdf);
      setResultat({ chemin, url: URL.createObjectURL(pdf) });
    } catch (e) {
      setErreur(`Rapport impossible : ${texteErreur(e)}`);
    } finally {
      setEtape(null);
    }
  }

  return (
    <div className="carte rapport-visite" role="dialog" aria-label="Rapport de visite">
      <h3>📄 Rapport de visite (PDF)</h3>
      {!dates.length ? (
        <p>Aucune photo dans ce projet.</p>
      ) : (
        <>
          <p className="discret petit-texte">
            Pour chaque niveau : le plan avec les repères photographiés ce jour-là, puis 3 photos par page avec l'extrait du plan, le
            local et le commentaire. Le PDF est rangé dans 02_EXPORTS.
          </p>
          <label>
            Visite du{' '}
            <select value={date} disabled={!!etape} onChange={(e) => setDate(e.target.value)}>
              {dates.map((d) => (
                <option key={d} value={d}>
                  {dateLisible(d)} ({espace.photos.filter((p) => p.date === d && p.type !== 'video').length} photos)
                </option>
              ))}
            </select>
          </label>{' '}
          <button className="principal" disabled={!!etape || !date} onClick={() => void creer()}>
            {etape ?? 'Créer le rapport'}
          </button>
          {resultat && (
            <p className="texte-succes">
              Rapport enregistré : {resultat.chemin}{' '}
              <a className="bouton petit" href={resultat.url} target="_blank" rel="noreferrer">
                Ouvrir
              </a>
            </p>
          )}
        </>
      )}
      {erreur && <p className="texte-erreur">{erreur}</p>}
    </div>
  );
}
