import { useRef, useState, type DragEvent, type ReactNode } from 'react';

/**
 * Zone de glisser-déposer de fichiers (PC, 22/12/2026, CONCEPTION §A.6 octodecies). Elle double les
 * boutons « Choisir… », qui restent pour le téléphone (pas de glisser-déposer au doigt).
 * Les fichiers déposés sont filtrés comme l'attribut `accept` d'un <input type="file">.
 */

/** Un fichier correspond-il à une liste « accept » (« .pdf,application/pdf », « image/*,video/* ») ? */
export function fichierAccepte(fichier: { name: string; type: string }, accept: string): boolean {
  const nom = fichier.name.toLowerCase();
  const type = (fichier.type || '').toLowerCase();
  return accept
    .split(',')
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean)
    .some((a) => (a.startsWith('.') ? nom.endsWith(a) : a.endsWith('/*') ? type.startsWith(a.slice(0, -1)) : type === a));
}

interface Props {
  /** Types acceptés, comme l'attribut accept (vide : tout). */
  accept: string;
  multiple?: boolean;
  /** Texte affiché pendant le survol, par ex. « Déposez les plans PDF ici ». */
  texte: string;
  desactive?: boolean;
  surFichiers: (fichiers: File[]) => void;
  /** Pour les dépôts que les fichiers ne couvrent pas (dossier de projet) : reçoit l'évènement d'abord. */
  surDepotBrut?: (e: DragEvent<HTMLDivElement>) => boolean;
  /** Message si rien d'acceptable n'a été déposé. */
  surRefus?: (message: string) => void;
  className?: string;
  children: ReactNode;
}

const contientFichiers = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');

export function ZoneDepot({ accept, multiple, texte, desactive, surFichiers, surDepotBrut, surRefus, className, children }: Props) {
  const [survol, setSurvol] = useState(false);
  const profondeur = useRef(0);
  const fin = () => {
    profondeur.current = 0;
    setSurvol(false);
  };
  return (
    <div
      className={`zone-depot${survol ? ' survol' : ''}${className ? ` ${className}` : ''}`}
      onDragEnter={(e) => {
        if (desactive || !contientFichiers(e)) return;
        e.preventDefault();
        e.stopPropagation();
        profondeur.current++;
        setSurvol(true);
      }}
      onDragOver={(e) => {
        if (desactive || !contientFichiers(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        if (desactive || !contientFichiers(e)) return;
        e.stopPropagation();
        if (--profondeur.current <= 0) fin();
      }}
      onDrop={(e) => {
        if (desactive || !contientFichiers(e)) return;
        e.preventDefault();
        e.stopPropagation();
        fin();
        if (surDepotBrut?.(e)) return;
        const tous = [...e.dataTransfer.files];
        const bons = tous.filter((f) => !accept || fichierAccepte(f, accept));
        if (!bons.length) {
          surRefus?.(`Fichier non pris en charge ici : ${tous.map((f) => f.name).join(', ') || 'dossier'}.`);
          return;
        }
        surFichiers(multiple ? bons : bons.slice(0, 1));
      }}
    >
      {children}
      {survol && (
        <div className="zone-depot-voile" aria-hidden="true">
          <span>⬇ {texte}</span>
        </div>
      )}
    </div>
  );
}

/** Mention « ou glissez-déposez ici », cachée sur téléphone. */
export function IndiceDepot({ texte = 'ou glissez-déposez les fichiers ici' }: { texte?: string }) {
  return <span className="indice-depot discret petit-texte">{texte}</span>;
}
