import { useEffect, useRef, useState } from 'react';
import { ErreurPasUnProjet, type EspaceProjet } from '../projet/EspaceProjet';
import { creerProjetDepuisPaquet, ouvrirProjet } from '../projet/ouverture';
import { lireEnTete } from '../projet/paquet';
import { lireConfigTransit } from '../transit/config';
import { listerProjetsTransit, telechargerCopie, type VersionCopie } from '../transit/protocole';
import { TransitGraph } from '../transit/TransitGraph';
import { avecDelai, choisirDossier, choixDeDossierDisponible, dossierAppareil, dossierProjetAppareil, verifierPermission } from '../stockage/acces';
import { listerProjetsConnus, oublierProjet, type ProjetConnu, type TypeEmplacement } from '../stockage/registre';
import { dateLisible, Message, texteErreur } from './commun';
import { StockageAppareil } from './StockageAppareil';
import { IndiceDepot, ZoneDepot } from './ZoneDepot';

interface Props {
  surNouveau: () => void;
  surDiagnostic: () => void;
  surReglagesTransit: () => void;
  surOuvert: (espace: EspaceProjet, connu: ProjetConnu, paquet?: File | null) => void;
}

export function Accueil({ surNouveau, surDiagnostic, surReglagesTransit, surOuvert }: Props) {
  const [transit, setTransit] = useState<TransitGraph | null>(null);
  const [projetsTransit, setProjetsTransit] = useState<VersionCopie[] | null>(null);
  useEffect(() => {
    void lireConfigTransit().then((c) => setTransit(c ? new TransitGraph(c) : null));
  }, []);
  const [recents, setRecents] = useState<ProjetConnu[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [etape, setEtape] = useState<string | null>(null);
  const surPC = choixDeDossierDisponible();

  const actualiser = () => void listerProjetsConnus().then(setRecents);
  // Ouverture suivie (21/12/2026) : nombre de fichiers lus, alerte si le dossier ne répond plus, abandon possible.
  const [suivi, setSuivi] = useState<{ fichiers: number; secondes: number; muet: number } | null>(null);
  const abandon = useRef<(() => void) | null>(null);

  async function ouvrirSuivi(handle: FileSystemDirectoryHandle, type: TypeEmplacement, nom: string) {
    setEtape(`Ouverture du projet « ${nom} »…`);
    let fichiers = 0;
    let dernier = Date.now();
    const debut = Date.now();
    setSuivi({ fichiers: 0, secondes: 0, muet: 0 });
    const minuterie = window.setInterval(
      () => setSuivi({ fichiers, secondes: Math.round((Date.now() - debut) / 1000), muet: Math.round((Date.now() - dernier) / 1000) }),
      500,
    );
    const abandonnee = new Promise<never>((_, ko) => {
      abandon.current = () => ko(new Error(`Ouverture du projet « ${nom} » abandonnée.`));
    });
    try {
      return await Promise.race([
        avecDelai(
          ouvrirProjet(handle, type, () => {
            fichiers++;
            dernier = Date.now();
          }),
          180,
          'Ouverture du projet',
        ),
        abandonnee,
      ]);
    } finally {
      window.clearInterval(minuterie);
      abandon.current = null;
      setSuivi(null);
    }
  }
  useEffect(actualiser, []);

  async function executer(action: () => Promise<void>) {
    setErreur(null);
    setOccupe(true);
    try {
      await action();
    } catch (e) {
      setErreur(
        e instanceof ErreurPasUnProjet
          ? "Ce dossier n'est pas un projet. Choisissez le dossier du projet lui-même (« 2026-XXX_NomProjet », celui qui contient le sous-dossier _data)."
          : texteErreur(e),
      );
    } finally {
      setOccupe(false);
      setEtape(null);
    }
  }

  const ouvrirDossier = () =>
    executer(async () => {
      setEtape(
        "Choisissez le dossier du projet, puis acceptez « Modifier les fichiers » dans la fenêtre d'autorisation du navigateur (elle peut s'ouvrir derrière l'appli).",
      );
      const handle = await choisirDossier('projet', setEtape);
      if (!handle) return;
      const { espace, connu } = await ouvrirSuivi(handle, 'dossier', handle.name);
      surOuvert(espace, connu);
    });

  /**
   * Paquet .zip reçu de l'autre appareil : ouvre le projet s'il est déjà connu ici,
   * sinon le crée (stockage interne sur téléphone, dossier du serveur sur PC), puis l'importe.
   */
  const importerPaquet = (fichier: File) =>
    executer(async () => {
      setEtape('Lecture du paquet…');
      const { manifeste } = await lireEnTete(fichier);
      const connu = recents.find((p) => p.id === manifeste.projet.id);
      if (connu) {
        const handle = connu.handle ?? (await dossierProjetAppareil(connu.dossier));
        if (!(await verifierPermission(handle, true))) throw new Error("L'autorisation d'accès au dossier a été refusée.");
        const { espace, connu: c } = await ouvrirSuivi(handle, connu.type, connu.nom);
        surOuvert(espace, c, fichier);
        return;
      }
      let parent: FileSystemDirectoryHandle | null;
      if (surPC) {
        setEtape(
          `Nouveau projet « ${manifeste.projet.nom} » : choisissez le dossier du serveur qui le contiendra, puis acceptez « Modifier les fichiers ».`,
        );
        parent = await choisirDossier('parent-projets', setEtape);
      } else parent = await dossierAppareil();
      if (!parent) return;
      setEtape(`Création du projet « ${manifeste.projet.nom} »…`);
      const { espace, connu: c } = await creerProjetDepuisPaquet(parent, surPC ? 'dossier' : 'appareil', manifeste.projet);
      surOuvert(espace, c, fichier);
    });

  // Dossier de projet glissé depuis l'Explorateur (PC, 22/12/2026) : l'autorisation « Modifier les
  // fichiers » demande un clic, d'où le bouton « Ouvrir ce projet » après le dépôt.
  const [dossierDepose, setDossierDepose] = useState<FileSystemDirectoryHandle | null>(null);
  const ouvrirDossierDepose = (handle: FileSystemDirectoryHandle) =>
    executer(async () => {
      setDossierDepose(null);
      setEtape("Autorisation d'accès au dossier : acceptez « Modifier les fichiers ».");
      if (!(await verifierPermission(handle, true))) throw new Error("L'autorisation d'accès au dossier a été refusée.");
      const { espace, connu } = await ouvrirSuivi(handle, 'dossier', handle.name);
      surOuvert(espace, connu);
    });
  function depotBrut(e: React.DragEvent<HTMLDivElement>): boolean {
    if (!surPC) return false;
    const elements = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
    type AvecHandle = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
    const premier = elements[0] as AvecHandle | undefined;
    if (!premier?.getAsFileSystemHandle || elements.some((i) => i.getAsFile()?.name.toLowerCase().endsWith('.zip'))) return false;
    // Le handle doit être demandé pendant l'évènement de dépôt.
    void premier.getAsFileSystemHandle().then((h) => {
      if (h?.kind === 'directory') {
        setErreur(null);
        setDossierDepose(h as FileSystemDirectoryHandle);
      } else setErreur('Déposez ici un dossier de projet (« 2026-XXX_NomProjet ») ou un paquet .zip.');
    });
    return true;
  }

  const ouvrirRecent = (p: ProjetConnu) =>
    executer(async () => {
      const handle = p.handle ?? (await dossierProjetAppareil(p.dossier));
      setEtape("Autorisation d'accès au dossier : acceptez la demande du navigateur si elle apparaît.");
      if (!(await verifierPermission(handle, true))) {
        throw new Error("L'autorisation d'accès au dossier a été refusée.");
      }
      const { espace, connu } = await ouvrirSuivi(handle, p.type, p.nom);
      surOuvert(espace, connu);
    });

  return (
    <>
      {!surPC && (
        <Message type="info">
          Sur téléphone, les projets sont rangés dans le stockage interne de l'application (section « Stockage du
          téléphone », plus bas). Ils sont envoyés au serveur partagé par paquet .zip ou par le transit SharePoint.
        </Message>
      )}
      {etape && (
        <Message type="info">
          {etape}
          {suivi && (
            <>
              {' '}
              {suivi.fichiers} fichier{suivi.fichiers > 1 ? 's' : ''} lu{suivi.fichiers > 1 ? 's' : ''} · {suivi.secondes} s{' '}
              <button className="petit" onClick={() => abandon.current?.()}>
                Abandonner
              </button>
              {suivi.muet >= 15 && (
                <span className="bloc-alerte" role="alert">
                  Le dossier ne répond plus depuis {suivi.muet} s. Vérifiez que le serveur est joignable (connexion au réseau de
                  l'entreprise ou VPN, lecteur réseau ouvert dans l'Explorateur), puis réessayez.
                </span>
              )}
            </>
          )}
        </Message>
      )}
      {erreur && <Message type="erreur">{erreur}</Message>}

      {dossierDepose && (
        <Message type="info">
          Dossier déposé : « {dossierDepose.name} ».{' '}
          <button className="principal petit" disabled={occupe} onClick={() => void ouvrirDossierDepose(dossierDepose)}>
            Ouvrir ce projet
          </button>{' '}
          <button className="petit" onClick={() => setDossierDepose(null)}>
            Annuler
          </button>
        </Message>
      )}
      <ZoneDepot
        accept=".zip,application/zip"
        texte={surPC ? 'Déposez un dossier de projet ou un paquet .zip' : 'Déposez le paquet .zip ici'}
        desactive={occupe}
        surDepotBrut={depotBrut}
        surRefus={setErreur}
        surFichiers={([f]) => void importerPaquet(f)}
      >
      <section className="actions-accueil">
        <button className="principal grand" onClick={surNouveau} disabled={occupe}>
          + Nouveau projet
        </button>
        {surPC && (
          <button className="grand" onClick={ouvrirDossier} disabled={occupe}>
            Ouvrir un projet existant…
          </button>
        )}
        <label className={`bouton-fichier grand${occupe ? ' desactive' : ''}`}>
          Importer un paquet .zip…
          <input
            type="file"
            accept=".zip,application/zip"
            disabled={occupe}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importerPaquet(f);
            }}
          />
        </label>
      </section>
      {surPC && <IndiceDepot texte="Astuce : glissez-déposez ici un dossier de projet depuis l'Explorateur, ou un paquet .zip." />}
      </ZoneDepot>

      <section className="carte">
        <h2>Projets récents</h2>
        {recents.length === 0 ? (
          <p className="discret">Aucun projet ouvert sur cet appareil pour l'instant.</p>
        ) : (
          <ul className="liste-projets">
            {recents.map((p) => (
              <li key={p.id}>
                <button className="projet" onClick={() => ouvrirRecent(p)} disabled={occupe}>
                  <strong>{p.nom}</strong>
                  <span className="discret">
                    {p.dossier} · {p.type === 'dossier' ? (surPC ? 'dossier PC' : 'dossier du téléphone') : 'appareil'} · ouvert le{' '}
                    {dateLisible(p.dernierAcces)}
                    {!surPC && p.type === 'dossier' && (
                      <span className="texte-erreur">
                        {' '}
                        · très lent sur téléphone : recréez ce projet avec « Nouveau projet » (stockage interne de l'appli)
                      </span>
                    )}
                  </span>
                </button>
                <button
                  className="discret petit"
                  title="Retirer de la liste (le dossier n'est pas supprimé)"
                  onClick={() => void oublierProjet(p.id).then(actualiser)}
                >
                  Retirer
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!surPC && <StockageAppareil surModifie={actualiser} />}

      <section className="carte">
        <h2>Transit SharePoint</h2>
        {transit ? (
          <>
            <p className="discret">
              Projets dont une copie de travail est publiée sur le transit : un appui la récupère sur cet appareil (projet
              créé ou mis à jour).
            </p>
            <div className="boutons">
              <button
                disabled={occupe}
                onClick={() =>
                  void executer(async () => {
                    setEtape('Connexion à SharePoint…');
                    setProjetsTransit(await listerProjetsTransit(transit));
                  })
                }
              >
                Projets disponibles sur le transit…
              </button>
              <button className="petit" onClick={surReglagesTransit}>
                Réglages SharePoint
              </button>
            </div>
            {projetsTransit && projetsTransit.length === 0 && <p className="discret">Aucun projet publié sur le transit.</p>}
            {projetsTransit && projetsTransit.length > 0 && (
              <ul className="liste-projets">
                {projetsTransit.map((v) => (
                  <li key={v.projet.id}>
                    <button
                      className="projet"
                      disabled={occupe}
                      onClick={() =>
                        void executer(async () => {
                          setEtape(`Téléchargement de la copie de travail de « ${v.projet.nom} »…`);
                          const fichier = await telechargerCopie(transit, v.projet);
                          await importerPaquet(fichier);
                        })
                      }
                    >
                      <strong>{v.projet.nom}</strong>
                      <span className="discret">
                        {v.projet.dossier} · publié le {dateLisible(v.publieLe)} par {v.publiePar}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <p className="discret">
              Non configuré. Le transit SharePoint remplace le câble USB pour les échanges entre téléphone et serveur ; il
              demande des valeurs fournies par la DSI.
            </p>
            <div className="boutons">
              <button className="petit" onClick={surReglagesTransit}>
                Réglages SharePoint
              </button>
            </div>
          </>
        )}
      </section>

      {surPC && (
        <section className="carte">
          <h2>Tester l'écriture sur le serveur</h2>
          <p>
            Vérifie que l'application peut créer, écrire, renommer et supprimer des fichiers dans un dossier, par exemple
            sur le lecteur réseau partagé.
          </p>
          <button onClick={surDiagnostic}>Lancer le test…</button>
        </section>
      )}
    </>
  );
}
