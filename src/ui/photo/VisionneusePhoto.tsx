import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { elementsSvg, resumeAnnotations } from '../../domaine/annotations';
import type { Photo } from '../../domaine/types';
import type { EspaceProjet } from '../../projet/EspaceProjet';
import { dureeLisible, mimeNote } from '../../photo/enregistrement';
import { retirerPhotosExportees } from '../../stockage/registre';
import { tailleLisible, texteErreur } from '../commun';
import { SEUIL_FLOU } from '../../photo/nettete';
import { ComparaisonPhotos } from './ComparaisonPhotos';
import { EditeurAnnotations } from './EditeurAnnotations';
import { BarreTags } from './BarreTags';
import { appliquerPhrase, BoutonDicter, BoutonNoteVocale, compteRenduPhrase } from './NoteVocale';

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
export function VisionneusePhoto({ espace, photos: photosRecues, indexInitial, surFermer, surModifie, annoterDesLOuverture, auteur, epure }: Props) {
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
  const [audio, setAudio] = useState<string | null>(null);
  const [commentaire, setCommentaire] = useState(photo?.commentaire ?? '');
  const [erreur, setErreur] = useState<string | null>(null);
  const [annoter, setAnnoter] = useState(!!annoterDesLOuverture);
  /** Comparaison avant / après avec une photo plus ancienne du même repère (lot 6). */
  const [comparer, setComparer] = useState(false);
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
  }, [espace, photo?.id, photo?.fichier]);

  const cleNote = photo?.noteVocale ? `${photo.fichier}|${photo.noteVocale.enregistreLe}` : '';
  useEffect(() => {
    setAudio(null);
    if (!photo?.noteVocale) return;
    let url: string | null = null;
    let annule = false;
    const extension = photo.noteVocale.extension;
    void espace
      .lireNoteVocale(photo)
      .then((b) => {
        if (annule) return;
        if (!b) return setAudio('absente');
        // Type précisé d'après l'extension : un fichier lu sur le serveur n'en porte pas toujours.
        url = URL.createObjectURL(new Blob([b], { type: mimeNote(extension) }));
        setAudio(url);
      })
      .catch(() => !annule && setAudio('absente'));
    return () => {
      annule = true;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [espace, cleNote]);

  useEffect(() => {
    const clavier = (e: KeyboardEvent) => {
      if (annoter || (e.target as HTMLElement).closest?.('textarea, input')) return;
      if (e.key === 'ArrowLeft') aller(index - 1);
      else if (e.key === 'ArrowRight') aller(index + 1);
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
    <div className={`voile-photo epure${details && (epure || window.innerWidth < 900) ? ' details' : ''}`} role="dialog" aria-label={video ? 'Vidéo' : 'Photo'}>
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
      {details && <div className="photo-infos">
        <div className="titre-projet">
          <div>
            <strong>{repere ? repere.numero : 'Panier à classer'}</strong>{' '}
            <span className="discret">
              {video ? `Vidéo ${dureeLisible(photo.duree ?? 0)} · ` : ''}
              {new Date(photo.prisLe).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · {photo.prisPar} ·{' '}
              {photo.largeur} × {photo.hauteur} · {tailleLisible(photo.taille)}
            </span>
            <div className="discret mono petit-texte">{photo.fichier.split('/').pop()}</div>
          </div>
          <div className="boutons">
            <button onClick={surFermer}>Fermer</button>
          </div>
        </div>
        <div className="boutons">
          {!video && (
            <button className="petit" onClick={() => setAnnoter(true)}>
              ✏️ {photo.annotations?.length ? 'Modifier les annotations' : 'Annoter'}
            </button>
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
          <BoutonNoteVocale
            libelle={photo.noteVocale ? '🎤 Réenregistrer la note' : '🎤 Note vocale'}
            surEnregistre={(note, transcription) =>
              agir(async () => {
                await espace.enregistrerNoteVocale(photo.id, note, auteur ?? photo.prisPar);
                // Phrase transcrite : ajoutée au commentaire ; les tags qu'elle cite sont ajoutés.
                const r = await appliquerPhrase(espace, photo.id, transcription.texte);
                setCommentaire(espace.photos.find((p) => p.id === photo.id)?.commentaire ?? commentaire);
                if (r.phrase || transcription.erreur) setInfoDictee(compteRenduPhrase(r, transcription.erreur));
                await aRenvoyer(photo.id);
              })
            }
          />
        </div>
        {!video && !!photo.annotations?.length && <p className="discret petit-texte">Annotations : {resumeAnnotations(photo.annotations)}</p>}
        <BarreTags
          key={photo.id}
          selection={photo.tags ?? []}
          surChange={(tags) =>
            void agir(async () => {
              await espace.etiqueterPhoto(photo.id, tags);
              await aRenvoyer(photo.id);
            })
          }
        />
        {photo.noteVocale && (
          <div className="note-vocale">
            {audio === 'absente' ? (
              <span className="texte-erreur">
                Fichier de la note vocale absent ({photo.fichier.split('/').pop()?.replace(/\.[^.]+$/, '')}_note.{photo.noteVocale.extension}) : la
                note n'a pas été transmise. Sur le téléphone, renvoyez la visite (la photo repart avec sa note).
              </span>
            ) : audio ? (
              <audio
                key={audio}
                src={audio}
                controls
                preload="metadata"
                onError={() => setErreur(`Note vocale illisible par ce navigateur (format ${photo.noteVocale?.extension}).`)}
              />
            ) : (
              <span className="discret">Chargement de la note…</span>
            )}
            <button
              className="petit discret"
              onClick={() => confirm('Supprimer la note vocale ?') && void agir(() => espace.enregistrerNoteVocale(photo.id, null, auteur ?? photo.prisPar))}
            >
              Supprimer la note
            </button>
          </div>
        )}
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
