import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/figtree';
import '@fontsource-variable/unbounded';
import './styles/tokens.css';
import './styles/global.css';
import './styles/community.css';
import './styles/matchday.css';
import './styles/battle.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
