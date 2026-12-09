import { useEffect, useMemo, useState } from 'react';
import type { Photo } from '../../domaine/types';
import type { EspaceProjet } from '../../projet/EspaceProjet';
import { SEUIL_FLOU } from '../../photo/nettete';
import { useRetour } from '../retour';
import { Miniature } from './Miniature';
import { VisionneusePhoto } from './VisionneusePhoto';

interface Props {
  espace: EspaceProjet;
  auteur: string;
  /** Niveau affiché à l'ouverture (identifiant) ; absent : tout le projet. */
  niveauInitial?: string | null;
  /** Depuis l'appareil photo : toutes les photos en une grille, les plus récentes d'abord. */
  recentes?: boolean;
  surFermer: () => void;
  surModifie: () => void;
}

interface Groupe {
  cle: string;
  titre: string;
  photos: Photo[];
}

/** Photo jugée floue à la prise de vue (contrôle de netteté du 09/12/2026). */
export const estFloue = (p: Photo) => p.nettete !== undefined && p.nettete < SEUIL_FLOU;

/**
 * Toutes les photos du projet ou d'un niveau, en mosaïque plein écran (09/12/2026). Un appui
 * ouvre la photo en plein écran, sans menus ; « ⓘ » affiche ses détails. Le bouton Retour du
 * téléphone ferme la photo, puis la mosaïque.
 */
export function MosaiquePhotos({ espace, auteur, niveauInitial = null, recentes = false, surFermer, surModifie }: Props) {
  const [filtre, setFiltre] = useState<string>(niveauInitial ?? 'tout');
  const [floues, setFloues] = useState(false);
  const [ouverte, setOuverte] = useState<{ photos: Photo[]; index: number } | null>(null);
  const [version, setVersion] = useState(0);
  useRetour(!!ouverte, () => setOuverte(null), 3);

  // Plein écran (barre d'état et boutons du téléphone masqués), quand le navigateur le permet.
  useEffect(() => {
    void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => undefined);
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const groupes = useMemo(() => {
    if (recentes) {
      const photos = [...espace.photos].sort((a, b) => b.prisLe.localeCompare(a.prisLe));
      return photos.length ? [{ cle: 'recentes', titre: 'Dernières photos', photos }] : [];
    }
    const parNiveau = new Map<string, Photo[]>();
    const panier: Photo[] = [];
    for (const p of espace.photos) {
      const r = espace.repereDe(p);
      const plan = r ? espace.planParId(r.planId) : undefined;
      if (!plan) panier.push(p);
      else parNiveau.set(plan.niveauId, [...(parNiveau.get(plan.niveauId) ?? []), p]);
    }
    const nomLocal = (p: Photo) => {
      const r = espace.repereDe(p);
      return (r?.localId && espace.locaux.find((l) => l.id === r.localId)?.nom) || '';
    };
    const tri = (a: Photo, b: Photo) =>
      nomLocal(a).localeCompare(nomLocal(b), 'fr', { numeric: true }) ||
      (espace.repereDe(a)?.numero ?? '').localeCompare(espace.repereDe(b)?.numero ?? '', 'fr', { numeric: true }) ||
      a.prisLe.localeCompare(b.prisLe);
    const g: Groupe[] = espace.niveaux
      .filter((n) => parNiveau.has(n.id))
      .map((n) => ({ cle: n.id, titre: n.code, photos: parNiveau.get(n.id)!.sort(tri) }));
    if (panier.length) g.push({ cle: 'panier', titre: 'Panier à classer', photos: panier.sort((a, b) => a.prisLe.localeCompare(b.prisLe)) });
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [espace, version, espace.photos.length]);

  const visibles = groupes
    .filter((g) => filtre === 'tout' || g.cle === filtre)
    .map((g) => ({ ...g, photos: floues ? g.photos.filter(estFloue) : g.photos }))
    .filter((g) => g.photos.length);
  const toutes = visibles.flatMap((g) => g.photos);
  const nbFloues = groupes.filter((g) => filtre === 'tout' || g.cle === filtre).reduce((n, g) => n + g.photos.filter(estFloue).length, 0);

  if (ouverte) {
    return (
      <VisionneusePhoto
        espace={espace}
        photos={ouverte.photos}
        indexInitial={ouverte.index}
        auteur={auteur}
        epure
        surFermer={() => setOuverte(null)}
        surModifie={() => {
          setVersion((v) => v + 1);
          surModifie();
        }}
      />
    );
  }

  return (
    <div className="mosaique" role="dialog" aria-label="Mosaïque des photos">
      <div className="mosaique-filtres" role="group" aria-label="Photos affichées">
        <button className="mosaique-fermer" onClick={surFermer} aria-label="Fermer la mosaïque">
          ✕
        </button>
        {!recentes && [{ cle: 'tout', titre: 'Tout' }, ...groupes].map((g) => (
          <button key={g.cle} className={filtre === g.cle ? 'actif' : ''} aria-pressed={filtre === g.cle} onClick={() => setFiltre(g.cle)}>
            {g.titre === 'Panier à classer' ? 'Panier' : g.titre}
          </button>
        ))}
        {(nbFloues > 0 || floues) && (
          <button className={`floues${floues ? ' actif' : ''}`} aria-pressed={floues} onClick={() => setFloues(!floues)}>
            ⚠ Floues ({nbFloues})
          </button>
        )}
      </div>
      {!toutes.length && <p className="mosaique-vide">Aucune photo{floues ? ' floue' : ''}.</p>}
      {visibles.map((g) => (
        <section key={g.cle}>
          <h3 className="mosaique-titre">
            {g.titre} <span>{g.photos.length}</span>
          </h3>
          <div className="mosaique-grille">
            {g.photos.map((p) => (
              <button
                key={p.id}
                className={`mosaique-case${estFloue(p) ? ' floue' : ''}`}
                aria-label={`Photo ${p.fichier.split('/').pop()}`}
                onClick={() => setOuverte({ photos: toutes, index: toutes.indexOf(p) })}
              >
                <Miniature espace={espace} photo={p} taille={120} />
                {estFloue(p) && <span className="mosaique-alerte" title={`Netteté ${p.nettete}/100`}>⚠</span>}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
