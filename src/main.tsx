import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { Secours } from './ui/Secours';
import './ui/style.css';

createRoot(document.getElementById('racine')!).render(
  <StrictMode>
    <Secours>
      <App />
    </Secours>
  </StrictMode>,
);
