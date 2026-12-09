import { Component, type ReactNode } from 'react';

/**
 * Écran de secours (09/12/2026) : une erreur imprévue dans un écran ne laisse plus une page
 * blanche. Les photos déjà enregistrées sont sur l'appareil ; on recharge l'appli.
 */
export class Secours extends Component<{ children: ReactNode }, { erreur: Error | null }> {
  state = { erreur: null as Error | null };

  static getDerivedStateFromError(erreur: Error) {
    return { erreur };
  }

  render() {
    const e = this.state.erreur;
    if (!e) return this.props.children;
    return (
      <main className="page">
        <div className="carte">
          <h2>Un problème est survenu</h2>
          <p>Les photos déjà enregistrées sont conservées sur l'appareil. Rechargez l'appli pour reprendre.</p>
          <p className="discret petit-texte mono">{e.message}</p>
          <button className="principal" onClick={() => location.reload()}>
            Recharger l'appli
          </button>
        </div>
      </main>
    );
  }
}
