import { useEffect, useState } from 'react';
import type { EspaceProjet } from '../../projet/EspaceProjet';
import { corrigerDictee, siglesConnus } from '../../domaine/dictee';
import {
  ajouterAuCommentaire,
  demarrerTranscription,
  texteErreurTranscription,
  transcriptionDisponible,
  transcriptionLocale,
  type Transcripteur,
} from '../../photo/transcription';
import { ecrireReglage, lireReglage } from '../../stockage/registre';

/**
 * Transcription autorisée ? Sur l'appareil : toujours. En ligne (service vocal de Chrome, serveurs
 * Google) : seulement avec l'accord de l'utilisateur, demandé une fois et mémorisé sur l'appareil.
 */
export async function modeTranscription(): Promise<'locale' | 'en-ligne' | null> {
  if (!transcriptionDisponible()) return null;
  if (await transcriptionLocale()) return 'locale';
  let accord = await lireReglage<boolean>('transcriptionEnLigne');
  if (accord === undefined) {
    accord = confirm(
      'Transcrire la dictée en texte (commentaire de la photo) ?\n\n' +
        "Ce téléphone ne sait pas le faire seul : le son serait envoyé au service de reconnaissance vocale de Chrome (serveurs Google), le temps de la transcription. " +
        'Annuler : la dictée reste désactivée ; le commentaire se saisit au clavier. (Choix modifiable en effaçant les données de l’appli.)',
    );
    await ecrireReglage('transcriptionEnLigne', accord);
  }
  return accord ? 'en-ligne' : null;
}

/** Applique la phrase dictée à une photo : corrigée (sigles du métier : « cé té a » → CTA), ajoutée au commentaire. */
export async function appliquerPhrase(espace: EspaceProjet, photoId: string, brute: string): Promise<{ phrase: string }> {
  const photo = espace.photos.find((p) => p.id === photoId);
  if (!photo || !brute.trim()) return { phrase: '' };
  const phrase = corrigerDictee(brute, siglesConnus());
  await espace.commenterPhoto(photoId, ajouterAuCommentaire(photo.commentaire, phrase));
  return { phrase };
}

/** Compte rendu d'une dictée appliquée, pour l'afficher. */
export function compteRenduPhrase(r: { phrase: string }, erreur?: string): string {
  if (!r.phrase) return erreur ? `Dictée impossible : ${texteErreurTranscription(erreur)}.` : 'Aucune phrase reconnue.';
  return `« ${r.phrase} » ajouté au commentaire`;
}

/**
 * Bouton « 🎙 Dicter » (21/11/2026) : la reconnaissance vocale seule, sans enregistrement de note,
 * donc sans conflit d'accès au micro. Un appui, on parle, l'écoute s'arrête à la fin de la phrase
 * (ou d'un second appui). La phrase, corrigée pour les sigles du métier, est passée à surPhrase.
 */
export function BoutonDicter({
  surPhrase,
  className = 'petit',
}: {
  surPhrase: (texte: string, erreur?: string) => Promise<void> | void;
  className?: string;
}) {
  const [ecoute, setEcoute] = useState<Transcripteur | null>(null);
  useEffect(() => () => ecoute?.annuler(), [ecoute]);
  if (!transcriptionDisponible()) return null;

  async function demarrer() {
    const mode = await modeTranscription();
    if (!mode) return;
    const t = demarrerTranscription({ locale: mode === 'locale', continu: false, sigles: [...siglesConnus()] });
    if (!t) return void surPhrase('', 'indisponible');
    setEcoute(t);
    navigator.vibrate?.(30);
    const r = await t.termine;
    setEcoute(null);
    await surPhrase(r.texte, r.erreur);
  }

  return (
    <button
      className={`${className}${ecoute ? ' enregistre' : ''}`}
      aria-pressed={!!ecoute}
      title="Dicter le commentaire : la phrase s'ajoute au commentaire"
      onClick={() => void (ecoute ? ecoute.arreter() : demarrer())}
    >
      {ecoute ? '⏹ J’écoute… (fin)' : '🎙 Dicter'}
    </button>
  );
}
