import React from 'react';
import { AlertCircle, X } from 'lucide-react';
import { AppDialog } from './components/overlays/AppDialog';
import { AppHeader } from './components/layout/AppHeader';
import { FreeModePickerDialog } from './components/overlays/FreeModePickerDialog';
import { FriendsLobbyDialog } from './components/overlays/FriendsLobbyDialog';
import { HowToPlayDialog } from './components/overlays/HowToPlayDialog';
import { PlayerDossierDialog } from './components/overlays/PlayerDossierDialog';
import { RatingDisputeDialog } from './components/overlays/RatingDisputeDialog';
import { GameProvider, useGame } from './state/GameContext';
import { AlbumView } from './views/AlbumView';
import { ArchiveView } from './views/ArchiveView';
import { DraftArenaView } from './views/DraftArenaView';
import { FreeModeView } from './views/FreeModeView';
import { HomeView } from './views/HomeView';
import { LeagueSetupView } from './views/LeagueSetupView';
import { ScorersView } from './views/ScorersView';
import { SimulationView } from './views/SimulationView';
import { SummaryStickerView } from './views/SummaryStickerView';

const AppContent: React.FC = () => {
  const { view, errorMessage, clearError, setView, t, choosingDraftMode, chooseDraftMode, cancelDraftMode, busyAction } = useGame();

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <AppHeader />

      <main id="main-content" className="app-main" tabIndex={-1}>
        {errorMessage && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              padding: '0.7rem 1rem',
              marginBottom: '1rem',
              borderRadius: 'var(--radius-md)',
              background: 'color-mix(in srgb, var(--danger) 14%, var(--bg-surface))',
              border: '1.5px solid var(--danger)',
              fontSize: '0.86rem',
              fontWeight: 600,
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <AlertCircle size={16} color="var(--danger)" aria-hidden="true" />
              {errorMessage}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              aria-label="Dismiss alert"
              onClick={clearError}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        {view === 'home' && <HomeView />}
        {view === 'league-setup' && <LeagueSetupView />}
        {view === 'free' && <FreeModeView />}
        {view === 'draft' && <DraftArenaView />}
        {view === 'simulation' && <SimulationView />}
        {view === 'sticker' && <SummaryStickerView />}
        {view === 'album' && <AlbumView />}
        {view === 'archive' && <ArchiveView />}
        {view === 'scorers' && <ScorersView />}
      </main>

      <footer
        style={{
          borderTop: '1px solid var(--border-subtle)',
          padding: '1.1rem clamp(0.85rem, 2.5vw, 1.75rem)',
          fontSize: '0.78rem',
          color: 'var(--ink-muted)',
        }}
      >
        <div
          style={{
            inlineSize: 'min(1380px, 100%)',
            marginInline: 'auto',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
          }}
        >
          <span>
            <strong>FCa32</strong> · Football Draft Simulator
          </span>
          <div style={{ display: 'flex', gap: '0.9rem' }}>
            <button
              type="button"
              style={{ background: 'none', border: 0, padding: 0, textDecoration: 'underline' }}
              onClick={() => setView('home')}
            >
              {t('nav.home')}
            </button>
            <button
              type="button"
              style={{ background: 'none', border: 0, padding: 0, textDecoration: 'underline' }}
              onClick={() => setView('album')}
            >
              {t('nav.album')}
            </button>
            <button
              type="button"
              style={{ background: 'none', border: 0, padding: 0, textDecoration: 'underline' }}
              onClick={() => setView('archive')}
            >
              {t('nav.archive')}
            </button>
          </div>
        </div>
      </footer>

      {/* Global Accessible Dialogs */}
      <AppDialog open={choosingDraftMode} title="Choose draft mode" titleId="choose-draft-mode-title"
        onClose={cancelDraftMode} dismissible={!busyAction}>
        <div className="draft-mode-choices">
          <button type="button" className="option-chip" disabled={busyAction} onClick={() => void chooseDraftMode('classic')}>
            <strong>{t('difficulty.classic')}</strong><span>Draft with player ratings visible</span>
          </button>
          <button type="button" className="option-chip" disabled={busyAction} onClick={() => void chooseDraftMode('from_memory')}>
            <strong>{t('difficulty.fromMemory')}</strong><span>Draft with player ratings hidden</span>
          </button>
        </div>
        {errorMessage && <p role="alert">{errorMessage}</p>}
      </AppDialog>
      <PlayerDossierDialog />
      <HowToPlayDialog />
      <FriendsLobbyDialog />
      <FreeModePickerDialog />
      <RatingDisputeDialog />
    </div>
  );
};

export function App() {
  return (
    <GameProvider>
      <AppContent />
    </GameProvider>
  );
}

export default App;
