import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { elementsSvg, resumeAnnotations, tournerAnnotations } from '../../domaine/annotations';
import { fabriquerCopieAnnotee } from '../../photo/annotation';
import { tournerPhoto } from '../../photo/compression';
import type { Photo } from '../../domaine/types';
import type { EspaceProjet } from '../../projet/EspaceProjet';
import { dureeLisible } from '../../photo/enregistrement';
import { retirerPhotosExportees } from '../../stockage/registre';
import { texteErreur } from '../commun';
import { SEUIL_FLOU } from '../../photo/nettete';
import { ComparaisonPhotos } from './ComparaisonPhotos';
import { EditeurAnnotations } from './EditeurAnnotations';
import { appliquerPhrase, BoutonDicter, compteRenduPhrase } from './Dictee';

interface Props {
  espace: EspaceProjet;
  photos: Photo[];
  indexInitial: number;
  surFermer: () => void;
  /** Après une modification (commentaire, annotations, note vocale, suppression, retour au panier). */
  surModifie: () => void;
  /** Ouvre directement l'éditeur d'annotations (depuis l'appareil photo). */
  annoterDesLOuverture?: boolean;
  /** Utilisateur de l'appareil (auteur des notes vocales). */
  auteur?: string;
  /**
   * Affichage épuré (mosaïque, 09/12/2026) : la photo occupe tout l'écran, sans menus ;
   * « ⓘ » affiche les détails et les outils.
   */
  epure?: boolean;
}

/**
 * Photo ou vidéo en grand. On passe à la précédente ou à la suivante par les flèches sur les côtés,
 * en balayant du doigt, ou par les touches ← → du clavier.
 */
export function VisionneusePhoto({ espace, photos: photosRecues, indexInitial, surFermer, surModifie, annoterDesLOuverture, epure }: Props) {
  // Photo en grand (10/12/2026) : sur téléphone, les détails sont cachés (glisser vers le haut ou « ⓘ ») ;
  // sur PC (grand écran), ils restent affichés sous la photo, sauf depuis la mosaïque.
  const [details, setDetails] = useState(!epure && window.innerWidth >= 900);
  // Photos supprimées depuis la visionneuse : retirées de la liste, on reste sur la suivante.
  const [supprimees, setSupprimees] = useState<Set<string>>(new Set());
  const photos = photosRecues.filter((p) => !supprimees.has(p.id));
  const [index, setIndex] = useState(indexInitial);
  const [, setVersion] = useState(0);
  const base = photos[Math.min(index, photos.length - 1)];
  // Toujours l'état le plus récent (après annotation ou note vocale).
  const photo = base ? (espace.photos.find((p) => p.id === base.id) ?? base) : undefined;
  const [src, setSrc] = useState<string | null>(null);
  const debutPanneau = useRef<{ x: number; y: number } | null>(null);
  const [commentaire, setCommentaire] = useState(photo?.commentaire ?? '');
  const [erreur, setErreur] = useState<string | null>(null);
  const [annoter, setAnnoter] = useState(!!annoterDesLOuverture);
  /** Comparaison avant / après avec une photo plus ancienne du même repère (lot 6). */
  const [comparer, setComparer] = useState(false);
  const [tourne, setTourne] = useState(false);
  /**
   * Gestes sur la photo (10/12/2026) :
   * - pincer à deux doigts : zoom (jusqu'à ×6), puis un doigt déplace la photo agrandie ;
   *   double appui : zoom ×2,5 ou retour à la taille de l'écran ;
   * - balayer à gauche ou à droite : photo suivante ou précédente ;
   * - glisser vers le bas : photo supprimée, avec « Annuler » pendant quelques secondes ;
   * - glisser vers le haut : détails et outils (vers le bas, ils se referment).
   */
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 });
  const [glisse, setGlisse] = useState<{ dx: number; dy: number } | null>(null);
  const doigts = useRef(new Map<number, { x: number; y: number }>());
  const geste = useRef<{
    debut: { x: number; y: number };
    pincement: { d0: number; s0: number; x0: number; y0: number; m0: { x: number; y: number } } | null;
    multi: boolean;
    zoomDepart: { s: number; x: number; y: number };
  } | null>(null);
  const dernierAppui = useRef(0);
  const zoneImage = useRef<HTMLDivElement>(null);

  function relatif(x: number, y: number) {
    const r = zoneImage.current?.getBoundingClientRect();
    return r ? { x: x - (r.left + r.width / 2), y: y - (r.top + r.height / 2) } : { x, y };
  }
  function borner(z: { s: number; x: number; y: number }) {
    const r = zoneImage.current?.getBoundingClientRect();
    if (!r || z.s <= 1) return { s: 1, x: 0, y: 0 };
    const mx = ((z.s - 1) * r.width) / 2;
    const my = ((z.s - 1) * r.height) / 2;
    return { s: z.s, x: Math.max(-mx, Math.min(mx, z.x)), y: Math.max(-my, Math.min(my, z.y)) };
  }
  // Molette de la souris (PC, 22/12/2026) : zoom centré sur le pointeur, jusqu'à ×6 ; la photo
  // agrandie se déplace ensuite en la faisant glisser.
  useEffect(() => {
    const zone = zoneImage.current;
    if (!zone) return;
    const molette = (e: WheelEvent) => {
      e.preventDefault();
      const m = relatif(e.clientX, e.clientY);
      setZoom((z) => {
        const s = Math.max(1, Math.min(6, z.s * Math.exp(-e.deltaY * 0.0015)));
        return borner({ s, x: m.x - ((m.x - z.x) * s) / z.s, y: m.y - ((m.y - z.y) * s) / z.s });
      });
    };
    zone.addEventListener('wheel', molette, { passive: false });
    return () => zone.removeEventListener('wheel', molette);
  });
  function pincement() {
    const [a, b] = [...doigts.current.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), m: relatif((a.x + b.x) / 2, (a.y + b.y) / 2) };
  }
  function appui(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, video, a')) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* doigt levé */
    }
    doigts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (doigts.current.size === 1) {
      geste.current = { debut: { x: e.clientX, y: e.clientY }, pincement: null, multi: false, zoomDepart: zoom };
    } else if (doigts.current.size === 2 && geste.current) {
      const p = pincement();
      geste.current.multi = true;
      geste.current.pincement = { d0: Math.max(10, p.d), s0: zoom.s, x0: zoom.x, y0: zoom.y, m0: p.m };
      setGlisse(null);
    }
  }
  function mouvement(e: PointerEvent<HTMLDivElement>) {
    const g = geste.current;
    if (!g || !doigts.current.has(e.pointerId)) return;
    doigts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.pincement && doigts.current.size >= 2) {
      const { d, m } = pincement();
      const { d0, s0, x0, y0, m0 } = g.pincement;
      const s = Math.max(1, Math.min(6, (s0 * d) / d0));
      // Le point de la photo sous les doigts reste sous les doigts.
      setZoom(borner({ s, x: m.x - ((m0.x - x0) * s) / s0, y: m.y - ((m0.y - y0) * s) / s0 }));
      return;
    }
    if (g.multi) return;
    const dx = e.clientX - g.debut.x;
    const dy = e.clientY - g.debut.y;
    if (g.zoomDepart.s > 1) setZoom(borner({ s: g.zoomDepart.s, x: g.zoomDepart.x + dx, y: g.zoomDepart.y + dy }));
    else setGlisse({ dx, dy });
  }
  function relache(e: PointerEvent<HTMLDivElement>) {
    const g = geste.current;
    doigts.current.delete(e.pointerId);
    if (!g) return;
    if (doigts.current.size > 0) {
      // Un doigt reste après un pincement : il déplace la photo depuis là.
      const [reste] = [...doigts.current.values()];
      g.pincement = null;
      g.debut = reste;
      g.zoomDepart = zoom;
      return;
    }
    geste.current = null;
    setGlisse(null);
    if (g.multi || e.type === 'pointercancel') return;
    const dx = e.clientX - g.debut.x;
    const dy = e.clientY - g.debut.y;
    if (Math.hypot(dx, dy) < 10) {
      // Double appui : zoom ×2,5 sur le point touché, ou retour.
      const t = Date.now();
      if (t - dernierAppui.current < 320) {
        dernierAppui.current = 0;
        const m = relatif(e.clientX, e.clientY);
        setZoom(zoom.s > 1 ? { s: 1, x: 0, y: 0 } : borner({ s: 2.5, x: -m.x * 1.5, y: -m.y * 1.5 }));
      } else dernierAppui.current = t;
      return;
    }
    if (g.zoomDepart.s > 1) return;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) aller(index + (dx < 0 ? 1 : -1));
    else if (dy > 110 && dy > 1.5 * Math.abs(dx)) {
      if (details) setDetails(false);
      else supprimerCourante();
    } else if (dy < -80 && -dy > 1.5 * Math.abs(dx)) setDetails(true);
  }

  /**
   * Suppression sans confirmation, mais annulable (10/12/2026) : la photo disparaît tout de suite,
   * et n'est effacée de l'appareil qu'au bout de 6 s, ou à la fermeture de la visionneuse.
   */
  const [annulable, setAnnulable] = useState<{ id: string; index: number } | null>(null);
  const aEffacer = useRef<{ id: string; minuteur: number } | null>(null);
  const effacer = useRef<() => void>(() => undefined);
  effacer.current = () => {
    const a = aEffacer.current;
    if (!a) return;
    aEffacer.current = null;
    window.clearTimeout(a.minuteur);
    setAnnulable(null);
    void espace
      .supprimerPhoto(a.id)
      .then(() => surModifie())
      .catch((e) => setErreur(texteErreur(e)));
  };
  useEffect(() => () => effacer.current(), []);
  function supprimerCourante() {
    if (!photo) return;
    effacer.current(); // une suppression précédente encore annulable devient définitive
    const id = photo.id;
    setSupprimees((s) => new Set([...s, id]));
    setAnnulable({ id, index });
    setIndex((i) => Math.min(i, Math.max(0, photos.length - 2)));
    aEffacer.current = { id, minuteur: window.setTimeout(() => effacer.current(), 6000) };
    navigator.vibrate?.(30);
  }
  function annulerSuppression() {
    const a = aEffacer.current;
    if (!a || !annulable) return;
    window.clearTimeout(a.minuteur);
    aEffacer.current = null;
    setSupprimees((s) => new Set([...s].filter((x) => x !== a.id)));
    setIndex(annulable.index);
    setAnnulable(null);
  }
  // Dernière photo supprimée : la visionneuse se ferme une fois la suppression définitive.
  useEffect(() => {
    if (!photos.length && !annulable) surFermer();
  });

  /** Compte rendu de la dernière dictée ou note vocale transcrite. */
  const [infoDictee, setInfoDictee] = useState<string | null>(null);
  const [original, setOriginal] = useState(false);
  const [taille, setTaille] = useState<{ l: number; h: number } | null>(null);
  const video = photo?.type === 'video';
  const dernier = photos.length - 1;
  const aller = (i: number) => setIndex(Math.max(0, Math.min(dernier, i)));

  useEffect(() => {
    if (!photo) return;
    setCommentaire(photo.commentaire);
    setZoom({ s: 1, x: 0, y: 0 });
    setSrc(null);
    setTaille(null);
    setErreur(null);
    setInfoDictee(null);
    let url: string | null = null;
    let annule = false;
    espace
      .lirePhoto(photo)
      .then((b) => {
        if (annule) return;
        url = URL.createObjectURL(video ? new Blob([b], { type: photo.extension === 'webm' ? 'video/webm' : 'video/mp4' }) : b);
        setSrc(url);
      })
      .catch((e) => !annule && setErreur(texteErreur(e)));
    return () => {
      annule = true;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [espace, photo?.id, photo?.fichier, photo?.empreinte]);

  useEffect(() => {
    const clavier = (e: KeyboardEvent) => {
      if (annoter || (e.target as HTMLElement).closest?.('textarea, input')) return;
      if (e.key === 'ArrowLeft') aller(index - 1);
      else if (e.key === 'ArrowRight') aller(index + 1);
      // Suppr (PC) : confirmation validable par Entrée, puis « Annuler » possible quelques secondes.
      else if (e.key === 'Delete' && photo) {
        e.preventDefault();
        if (window.confirm(`Supprimer ${video ? 'cette vidéo' : 'cette photo'} ?`)) supprimerCourante();
      }
      // Échap : géré comme le bouton Retour (ui/retour.ts).
    };
    window.addEventListener('keydown', clavier);
    return () => window.removeEventListener('keydown', clavier);
  });

  const bandeauAnnuler = annulable && (
    <div className="bandeau-annuler" role="status">
      Photo supprimée
      <button onClick={annulerSuppression}>Annuler</button>
    </div>
  );
  if (!photo) {
    return bandeauAnnuler ? <div className="voile-photo epure">{bandeauAnnuler}</div> : null;
  }
  const repere = espace.repereDe(photo);

  async function agir(action: () => Promise<unknown>, fermer = false) {
    setErreur(null);
    try {
      await action();
      setVersion((v) => v + 1);
      surModifie();
      if (fermer) surFermer();
    } catch (e) {
      setErreur(texteErreur(e));
    }
  }

  /**
   * Tourne la photo d'un quart de tour (10/12/2026) : le fichier rangé est remplacé (lisible tel
   * quel dans l'Explorateur), ses annotations tournent avec elle.
   */
  async function tourner(sens: 1 | -1) {
    if (!photo) return;
    const p = photo;
    setTourne(true);
    await agir(async () => {
      const r = await tournerPhoto(await espace.lirePhoto(p), sens);
      const annotations = p.annotations?.length ? tournerAnnotations(p.annotations, sens) : undefined;
      const copieAnnotee = annotations ? await fabriquerCopieAnnotee(r.jpeg, annotations) : null;
      await espace.remplacerImage(p.id, { ...r, annotations, copieAnnotee });
      setZoom({ s: 1, x: 0, y: 0 });
      await aRenvoyer(p.id);
    });
    setTourne(false);
  }

  /** Une photo modifiée après un envoi repart au prochain envoi, avec ses fichiers annexes. */
  const aRenvoyer = (id: string) => retirerPhotosExportees(espace.projet.id, [id]);

  // Photos du même repère, pour la comparaison : la plus récente d'une date antérieure sert d'« avant ».
  // Comparaison réservée aux repères de suivi (20/11/2026).
  const duRepere = photo.repereId && repere?.suivi ? espace.photosDuRepere(photo.repereId).filter((p) => p.type !== 'video') : [];
  const avantComparaison =
    [...duRepere].reverse().find((p) => p.date < photo.date) ?? duRepere.find((p) => p.date !== photo.date);
  if (comparer && !video && avantComparaison) {
    return (
      <ComparaisonPhotos
        espace={espace}
        photos={duRepere}
        avantInitial={avantComparaison.id}
        apresInitial={photo.id}
        titre={`Repère ${repere?.numero ?? ''} · avant / après`}
        surFermer={() => setComparer(false)}
      />
    );
  }

  if (annoter && !video) {
    return (
      <EditeurAnnotations
        espace={espace}
        photo={photo}
        surFermer={() => setAnnoter(false)}
        surEnregistre={(p) => {
          setAnnoter(false);
          setOriginal(false);
          void agir(() => aRenvoyer(p.id));
        }}
      />
    );
  }

  const annotations = !video && !original ? (photo.annotations ?? []) : [];

  return (
    <div className={`voile-photo epure${details ? ' details' : ''}`} role="dialog" aria-label={video ? 'Vidéo' : 'Photo'}>
      <div
        ref={zoneImage}
        className="photo-image"
        onPointerDown={appui}
        onPointerMove={mouvement}
        onPointerUp={relache}
        onPointerCancel={relache}
        onContextMenu={(e) => e.preventDefault()}
      >
        {!src ? (
          <span>Chargement…</span>
        ) : video ? (
          <video key={src} src={src} controls playsInline className="photo-media" />
        ) : (
          <div
            className={`photo-cadre${glisse || geste.current ? ' en-geste' : ''}`}
            style={{
              transform: glisse
                ? `translate(${Math.abs(glisse.dx) > Math.abs(glisse.dy) ? glisse.dx : 0}px, ${glisse.dy > 0 && Math.abs(glisse.dy) > Math.abs(glisse.dx) ? glisse.dy : 0}px)`
                : `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`,
              opacity: glisse && glisse.dy > 0 && !details && Math.abs(glisse.dy) > Math.abs(glisse.dx) ? Math.max(0.3, 1 - glisse.dy / 400) : 1,
            }}
          >
            <img
              src={src}
              alt={photo.fichier}
              className="photo-media"
              draggable={false}
              onLoad={(e) => setTaille({ l: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            />
            {taille && annotations.length > 0 && (
              <svg className="photo-annotations" viewBox={`0 0 ${taille.l} ${taille.h}`} aria-hidden="true">
                <g dangerouslySetInnerHTML={{ __html: elementsSvg(annotations, taille.l, taille.h) }} />
              </svg>
            )}
          </div>
        )}
        {glisse && !details && glisse.dy > 40 && Math.abs(glisse.dy) > Math.abs(glisse.dx) && (
          <div className={`indice-suppression${glisse.dy > 110 ? ' actif' : ''}`} aria-hidden="true">
            🗑 {glisse.dy > 110 ? 'Relâcher pour supprimer' : 'Glisser vers le bas pour supprimer'}
          </div>
        )}
        {index > 0 && (
          <button className="photo-fleche gauche" onClick={() => aller(index - 1)} aria-label="Photo précédente">
            ‹
          </button>
        )}
        {index < dernier && (
          <button className="photo-fleche droite" onClick={() => aller(index + 1)} aria-label="Photo suivante">
            ›
          </button>
        )}
        <span className="photo-position">
          {index + 1}/{photos.length}
          {photo.nettete !== undefined && photo.nettete < SEUIL_FLOU && <span className="photo-floue"> · ⚠ floue ({photo.nettete}/100)</span>}
        </span>
        <div className="photo-epure-boutons">
          <button aria-pressed={details} onClick={() => setDetails(!details)} aria-label="Détails et outils">
            ⓘ
          </button>
          <button className="sur-pc" onClick={surFermer} aria-label="Fermer la photo">
            ✕
          </button>
        </div>
      </div>
      {details && <div
        className="photo-infos"
        onTouchStart={(e) => {
          const t = e.touches[0];
          debutPanneau.current = e.currentTarget.scrollTop <= 0 && !(e.target as HTMLElement).closest('textarea, input') ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchEnd={(e) => {
          const d = debutPanneau.current;
          debutPanneau.current = null;
          const t = e.changedTouches[0];
          // Glisser vers le bas sur les détails : retour à la photo seule.
          if (d && t.clientY - d.y > 60 && Math.abs(t.clientX - d.x) < t.clientY - d.y) setDetails(false);
        }}
      >
        <div className="poignee" aria-hidden="true" onClick={() => setDetails(false)} />
        <div className="titre-projet">
          <div>
            <strong>{repere ? repere.numero : 'Panier à classer'}</strong>{' '}
            <span className="discret">
              {video ? `Vidéo ${dureeLisible(photo.duree ?? 0)} · ` : ''}
              {new Date(photo.prisLe).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · {photo.prisPar}
            </span>
            <div className="discret mono petit-texte">{photo.fichier.split('/').pop()}</div>
          </div>
        </div>
        <div className="boutons">
          {!video && (
            <button className="petit" onClick={() => setAnnoter(true)}>
              ✏️ {photo.annotations?.length ? 'Modifier les annotations' : 'Annoter'}
            </button>
          )}
          {!video && (
            <>
              <button className="petit" disabled={tourne} onClick={() => void tourner(-1)} aria-label="Tourner à gauche" title="Tourner d'un quart de tour à gauche">
                ↺
              </button>
              <button className="petit" disabled={tourne} onClick={() => void tourner(1)} aria-label="Tourner à droite" title="Tourner d'un quart de tour à droite">
                ↻
              </button>
            </>
          )}
          {!video && avantComparaison && (
            <button className="petit" onClick={() => setComparer(true)}>
              ↔ Comparer
            </button>
          )}
          {!video && !!photo.annotations?.length && (
            <button className="petit" aria-pressed={original} onClick={() => setOriginal(!original)}>
              {original ? 'Voir les annotations' : "Voir l'original"}
            </button>
          )}
        </div>
        {!video && !!photo.annotations?.length && <p className="discret petit-texte">Annotations : {resumeAnnotations(photo.annotations)}</p>}
        <label>
          <span className="titre-commentaire">
            Commentaire
            <BoutonDicter
              surPhrase={(texte, erreurDictee) =>
                agir(async () => {
                  const r = await appliquerPhrase(espace, photo.id, texte);
                  setCommentaire(espace.photos.find((p) => p.id === photo.id)?.commentaire ?? commentaire);
                  setInfoDictee(compteRenduPhrase(r, erreurDictee));
                  await aRenvoyer(photo.id);
                })
              }
            />
          </span>
          <textarea
            value={commentaire}
            rows={2}
            maxLength={500}
            onChange={(e) => setCommentaire(e.target.value)}
            onBlur={() => commentaire !== photo.commentaire && void agir(() => espace.commenterPhoto(photo.id, commentaire))}
          />
        </label>
        {infoDictee && <p className="discret petit-texte" role="status">{infoDictee}</p>}
        <div className="boutons">
          {repere && (
            <button className="petit" onClick={() => void agir(() => espace.classerPhoto(photo.id, null, photo.prisPar), true)}>
              Renvoyer au panier
            </button>
          )}
          <button className="petit discret" onClick={supprimerCourante}>
            Supprimer {video ? 'la vidéo' : 'la photo'}
          </button>
        </div>
        {erreur && <p className="texte-erreur">{erreur}</p>}
      </div>}
      {!details && erreur && <p className="texte-erreur photo-erreur-epure">{erreur}</p>}
      {bandeauAnnuler}
    </div>
  );
}
