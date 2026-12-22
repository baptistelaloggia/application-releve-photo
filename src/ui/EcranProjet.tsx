import { useState } from 'react';
import { useRetour } from './retour';
import { MosaiquePhotos } from './photo/MosaiquePhotos';
import { CopieGalerie } from './photo/CopieGalerie';
import { RapportVisite } from './RapportVisite';
import { normaliserCodeNiveau } from '../domaine/niveaux';
import type { EspaceProjet } from '../projet/EspaceProjet';
import type { ProjetConnu } from '../stockage/registre';
import { BarreRecherche } from './BarreRecherche';
import { EcranPlan } from './plan/EcranPlan';
import { dateLisible, Journal, Message, tailleLisible, texteErreur } from './commun';
import { ImportPlans } from './ImportPlans';
import { DetectionGlobale } from './DetectionGlobale';
import { Echanges } from './Echanges';
import { TransitProjet } from './TransitProjet';
import { choixDeDossierDisponible, estTelephone } from '../stockage/acces';
import { preparerMiniature } from '../photo/compression';

interface Props {
  espace: EspaceProjet;
  connu: ProjetConnu;
  auteur: string;
  /** Paquet .zip à importer dès l'ouverture. */
  paquetInitial?: File | null;
  surFermer: () => void;
}

export function EcranProjet({ espace, connu, auteur, paquetInitial, surFermer }: Props) {
  const [, setVersion] = useState(0);
  const [journal, setJournal] = useState<string[]>(() => [
    ...espace.avertissements.map((a) => `Attention : ${a}`),
    ...(espace.fichiersLus === 0
      ? []
      : [
    `Projet ouvert en ${espace.dureeOuverture.toFixed(1).replace('.', ',')} s, dont lecture ${espace.dureeLecture.toFixed(1).replace('.', ',')} s (${espace.fichiersLus} fichiers de données) : ${espace.detailLecture.join(' ; ')}`,
        ]),
  ]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [nouveauNiveau, setNouveauNiveau] = useState('');
  const [detectionGlobale, setDetectionGlobale] = useState(false);
  // Paquet reçu à l'ouverture : lu une seule fois (pas à chaque retour depuis un plan).
  const [paquet, setPaquet] = useState<File | null>(paquetInitial ?? null);
  const [planOuvert, setPlanOuvert] = useState<{ planId: string; localId: string | null } | null>(null);
  // Retour du téléphone sur un plan : retour à l'écran du projet.
  useRetour(!!planOuvert, () => setPlanOuvert(null), 1);
  /** Mosaïque plein écran de toutes les photos du projet (09/12/2026). */
  const [mosaique, setMosaique] = useState(false);
  // Copie des photos d'une visite dans la galerie : téléphone seulement (§A.6 sexdecies).
  const [copie, setCopie] = useState(false);
  // Rapport de visite en PDF : PC seulement (lot 7, §A.6 septendecies).
  const [rapport, setRapport] = useState(false);
  useRetour(mosaique, () => setMosaique(false), 1);
  // Noms à mettre à jour : photos rangées sous l'ancien nommage (avec numéro de local), ou locaux
  // de même nom sur un plan (18/11/2026).
  const nbARanger = espace.photosARanger().length;
  const nbEnDouble = espace.locauxEnDouble().reduce((n, g) => n + g.length, 0);
  const [occupe, setOccupe] = useState(false);
  const { projet } = espace;

  async function executer(action: () => Promise<string[] | void>) {
    setErreur(null);
    setOccupe(true);
    try {
      const lignes = await action();
      if (lignes) setJournal((j) => [...lignes, ...j]);
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setOccupe(false);
      setVersion((v) => v + 1);
    }
  }

  if (planOuvert && espace.planParId(planOuvert.planId)) {
    return (
      <EcranPlan
        key={planOuvert.planId + (planOuvert.localId ?? '')}
        espace={espace}
        auteur={auteur}
        planId={planOuvert.planId}
        localId={planOuvert.localId}
        surChangerPlan={(planId, localId) => setPlanOuvert({ planId, localId: localId ?? null })}
        surFermer={() => setPlanOuvert(null)}
        surJournal={(lignes) => setJournal((j) => [...lignes, ...j])}
      />
    );
  }

  if (mosaique) {
    return (
      <MosaiquePhotos espace={espace} auteur={auteur} surFermer={() => setMosaique(false)} surModifie={() => setVersion((v) => v + 1)} />
    );
  }

  return (
    <>
      <section className="carte">
        <div className="titre-projet">
          <div>
            <h1>{projet.nom}</h1>
            <p className="discret">
              {projet.dossier} · affaire {projet.codeAffaire} · {connu.type === 'dossier' ? 'dossier PC' : 'appareil'}
            </p>
          </div>
          <div className="boutons">
            <button
              onClick={() =>
                executer(async () => {
                  await espace.recharger();
                  const cr = await espace.appliquerArborescence();
                  return cr.length ? cr : ['Arborescence vérifiée : tout est en ordre.'];
                })
              }
              disabled={occupe}
            >
              Actualiser et vérifier
            </button>
            <button onClick={surFermer}>Fermer</button>
          </div>
        </div>
        {erreur && <Message type="erreur">{erreur}</Message>}
        {espace.illisibles.length > 0 && (
          <Message type="erreur">
            {espace.illisibles.length} fichier{espace.illisibles.length > 1 ? 's' : ''} de données illisible
            {espace.illisibles.length > 1 ? 's' : ''} (écriture interrompue, par exemple appli fermée pendant un
            enregistrement). La réparation les met de côté et retrouve les photos concernées d'après leur nom.{' '}
            <button
              className="petit"
              disabled={occupe}
              onClick={() => void executer(() => espace.reparer(auteur, preparerMiniature))}
            >
              Réparer
            </button>
          </Message>
        )}
        {(nbARanger > 0 || nbEnDouble > 0) && (
          <Message type="info">
            Le numéro des locaux ne figure plus dans les noms des dossiers et des photos.{' '}
            {nbEnDouble > 0 && `${nbEnDouble} locaux portent le même nom qu'un autre local de leur plan : ils seront numérotés (« Open Space 01 », « 02 »…). `}
            {nbARanger > 0 && `${nbARanger} photo(s) à renommer. `}
            <button className="petit" disabled={occupe} onClick={() => void executer(() => espace.mettreAJourNoms(auteur))}>
              Mettre à jour les noms
            </button>
          </Message>
        )}
        <BarreRecherche espace={espace} surChoix={(r) => setPlanOuvert({ planId: r.plan.id, localId: r.local.id })} />
        {espace.photos.length > 0 && (
          <button className="bouton-mosaique" onClick={() => setMosaique(true)}>
            ▦ Toutes les photos du projet ({espace.photos.length})
          </button>
        )}
        {espace.photos.length > 0 && estTelephone() && !copie && (
          <button className="bouton-mosaique" onClick={() => setCopie(true)}>
            📲 Copier les photos dans la galerie
          </button>
        )}
        {copie && <CopieGalerie espace={espace} surFermer={() => setCopie(false)} />}
        {espace.photos.length > 0 && choixDeDossierDisponible() && !rapport && (
          <button className="bouton-mosaique" onClick={() => setRapport(true)}>
            📄 Rapport de visite (PDF)…
          </button>
        )}
        {rapport && <RapportVisite espace={espace} surFermer={() => setRapport(false)} />}
        <Journal lignes={journal} />
      </section>

      <Echanges
        espace={espace}
        auteur={auteur}
        surPC={choixDeDossierDisponible()}
        paquetInitial={paquet}
        surPaquetLu={() => setPaquet(null)}
        surJournal={(lignes) => setJournal((j) => [...lignes, ...j])}
        surModifie={() => setVersion((v) => v + 1)}
      />

      <TransitProjet
        espace={espace}
        auteur={auteur}
        surPC={choixDeDossierDisponible()}
        surJournal={(lignes) => setJournal((j) => [...lignes, ...j])}
        surModifie={() => setVersion((v) => v + 1)}
      />

      <section className="carte">
        <h2>Niveaux et plans</h2>
        <div className="defilement">
          <table className="tableau">
            <thead>
              <tr>
                <th>Niveau</th>
                <th>Dossier photos</th>
                <th>Plan courant</th>
                <th>Indice</th>
                <th>Locaux</th>
                <th>Photos</th>
                <th>Ordre</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {/* Du plus haut (en haut du tableau) au plus bas, comme sur une coupe du bâtiment. */}
              {[...espace.niveaux].reverse().map((n, i, liste) => {
                const plan = espace.planDuNiveau(n.id);
                return (
                  // Ligne entière cliquable (21/11/2026) : elle ouvre le plan du niveau.
                  <tr
                    key={n.id}
                    className={plan ? 'ligne-ouvrable' : undefined}
                    tabIndex={plan ? 0 : undefined}
                    aria-label={plan ? `Ouvrir le plan ${n.code} ${espace.libelle(n)}` : undefined}
                    title={plan ? 'Ouvrir le plan de ce niveau' : undefined}
                    onClick={plan ? () => setPlanOuvert({ planId: plan.id, localId: null }) : undefined}
                    onKeyDown={
                      plan
                        ? (e) => {
                            if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                            e.preventDefault();
                            setPlanOuvert({ planId: plan.id, localId: null });
                          }
                        : undefined
                    }
                  >
                    <td>
                      {plan ? (
                        <span className="lien-niveau">
                          <strong>{n.code}</strong> <span>{espace.libelle(n)}</span>
                        </span>
                      ) : (
                        <>
                          <strong>{n.code}</strong> <span className="discret">{espace.libelle(n)}</span>
                        </>
                      )}
                    </td>
                    <td className="mono">{espace.dossierNiveau(n.code).split('/')[1]}</td>
                    <td>
                      {plan ? (
                        <>
                          <span className="mono">{plan.fichier.split('/').pop()}</span>
                          <br />
                          <span className="discret">
                            {plan.pages} page{plan.pages > 1 ? 's' : ''} · {tailleLisible(plan.taille)} · {plan.importePar},{' '}
                            {dateLisible(plan.importeLe)}
                          </span>
                        </>
                      ) : (
                        <span className="discret">aucun</span>
                      )}
                    </td>
                    <td>
                      {plan ? (
                        <>
                          <strong>{plan.indice}</strong>
                          {plan.historique.length > 0 && (
                            <span className="discret"> (avant : {plan.historique.map((h) => h.indice).join(', ')})</span>
                          )}
                        </>
                      ) : null}
                    </td>
                    <td>{plan ? espace.locauxDuPlan(plan.id).length : ''}</td>
                    <td>{plan ? espace.photosDuPlan(plan.id).length : ''}</td>
                    <td className="actions-ligne" onClick={(e) => e.stopPropagation()}>
                      <button
                        className="petit"
                        aria-label={`Monter le niveau ${n.code}`}
                        title="Monter d'un niveau"
                        disabled={occupe || i === 0}
                        onClick={() => void executer(() => espace.deplacerNiveau(n.id, 1))}
                      >
                        ↑
                      </button>
                      <button
                        className="petit"
                        aria-label={`Descendre le niveau ${n.code}`}
                        title="Descendre d'un niveau"
                        disabled={occupe || i === liste.length - 1}
                        onClick={() => void executer(() => espace.deplacerNiveau(n.id, -1))}
                      >
                        ↓
                      </button>
                    </td>
                    <td className="actions-ligne" onClick={(e) => plan === undefined && e.stopPropagation()}>
                      {plan && (
                        <span className="chevron-ligne" aria-hidden="true">
                          ›
                        </span>
                      )}
                      {!plan && (
                        <button
                          className="petit discret"
                          disabled={occupe}
                          onClick={() => {
                            if (confirm(`Supprimer le niveau ${n.code} ? Son dossier photos (vide) sera supprimé.`)) {
                              void executer(() => espace.supprimerNiveau(n.id));
                            }
                          }}
                        >
                          Supprimer
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <form
          className="ajout-niveau"
          onSubmit={(e) => {
            e.preventDefault();
            void executer(async () => {
              const cr = await espace.ajouterNiveau(nouveauNiveau, auteur);
              setNouveauNiveau('');
              return cr;
            });
          }}
        >
          <label>
            Ajouter un niveau
            <input
              value={nouveauNiveau}
              placeholder="SS2, R+4, R+4 mezzanine…"
              maxLength={40}
              onChange={(e) => setNouveauNiveau(e.target.value)}
            />
          </label>
          <button disabled={!nouveauNiveau.trim() || occupe}>Ajouter</button>
          {nouveauNiveau.trim() && (
            <span className="discret">
              Code : <span className="mono">{normaliserCodeNiveau(nouveauNiveau) || '—'}</span>
            </span>
          )}
        </form>
        <p className="discret">
          Un niveau intermédiaire (mezzanine, combles…) prend un code libre ; il est placé au-dessus du niveau qui commence
          son code, puis se déplace avec ↑ ↓. Les dossiers photos sont renumérotés automatiquement.
        </p>
        {espace.plans.length > 0 && !detectionGlobale && (
          <div className="boutons">
            <button onClick={() => setDetectionGlobale(true)} disabled={occupe}>
              Détecter les locaux sur tous les plans…
            </button>
          </div>
        )}
      </section>

      {detectionGlobale && (
        <DetectionGlobale
          espace={espace}
          auteur={auteur}
          surJournal={(lignes) => setJournal((j) => [...lignes, ...j])}
          surFin={() => {
            setDetectionGlobale(false);
            setVersion((v) => v + 1);
          }}
        />
      )}

      <ImportPlans
        espace={espace}
        auteur={auteur}
        occupe={occupe}
        executer={executer}
      />

    </>
  );
}
