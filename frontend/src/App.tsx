import React, { lazy, Suspense, useEffect, useRef } from 'react';
import { AlertCircle, Heart, RotateCcw, X } from 'lucide-react';
import { AppDialog } from './components/overlays/AppDialog';
import { AppHeader } from './components/layout/AppHeader';
import { leagueOpponentEditions, SoloCampaignOptions } from './components/DraftOptions';
import { RoomActions, RoomLineupsButton } from './components/RoomDraftPanel';
import { FriendsLobbyDialog } from './components/overlays/FriendsLobbyDialog';
import { HowToPlayDialog } from './components/overlays/HowToPlayDialog';
import { PlayerDossierDialog } from './components/overlays/PlayerDossierDialog';
import { RatingDisputeDialog } from './components/overlays/RatingDisputeDialog';
import { ProfileDialog } from './components/overlays/ProfileDialog';
import { RoomLineupDialog } from './components/overlays/RoomLineupDialog';
import { isBackendConfigured } from './api';
import { AccountProvider, useAccount } from './state/AccountContext';
import { GameProvider, useGame } from './state/GameContext';
import { AlbumView } from './views/AlbumView';
import { ArchiveView } from './views/ArchiveView';
import { DraftArenaView } from './views/DraftArenaView';
import { FreeModeView } from './views/FreeModeView';
import { HomeView } from './views/HomeView';
import { LeagueSetupView } from './views/LeagueSetupView';
import { SimulationView } from './views/SimulationView';
import { SummaryStickerView } from './views/SummaryStickerView';

const ScoresView = lazy(() => import('./views/ScoresView').then(({ ScoresView }) => ({ default: ScoresView })));
const RatingsView = lazy(() => import('./views/RatingsView').then(({ RatingsView }) => ({ default: RatingsView })));
const ScorersView = lazy(() => import('./views/ScorersView').then(({ ScorersView }) => ({ default: ScorersView })));
const BattleView = lazy(() => import('./views/BattleView').then(({ BattleView }) => ({ default: BattleView })));

const AppContent: React.FC = () => {
  const { view, competitionTab, catalogId, draftForCompetition: session, room, errorMessage, clearError, setView, t, draftSetupStep,
    chooseDraftMode, chooseTacticsPolicy, pendingCampaignSetup, bootstrap, roomLineupMemberId, setRoomLineupMemberId,
    cancelDraftMode, busyAction, resetDraft, freeModeOpen, setFreeModeOpen, setFriendsLobbyMode, refreshBootstrap } = useGame();
  const accountId = useAccount().state?.user?.id;
  const campaignEditions = bootstrap?.competitions.find(item => item.competition === pendingCampaignSetup?.competition)?.draftEditions;
  const campaignLeague = pendingCampaignSetup?.leagueId;
  const opponentEditions = campaignLeague
    ? leagueOpponentEditions(bootstrap?.leagues?.find(league => league.id === campaignLeague), campaignEditions)
    : campaignEditions;
  const previousAccountId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (previousAccountId.current === accountId) return;
    previousAccountId.current = accountId;
    void refreshBootstrap();
  }, [accountId, refreshBootstrap]);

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

        {room && (view !== 'draft' || !session) && <section className="room-quick-actions" aria-label="Current room">
          <strong>{room.roomName}</strong>
          <RoomLineupsButton room={room} />
          <RoomActions room={room} />
        </section>}
        {view === 'draft' && session && !session.friendRoomCode &&
          session.status !== 'simulating' && session.status !== 'completed' &&
          <div className="draft-reset-row">
            <button type="button" className="btn btn-sm" disabled={busyAction} onClick={() => void resetDraft()}>
              <RotateCcw size={15} aria-hidden="true" /> Reset draft
            </button>
          </div>}
        {view === 'home' && <HomeView />}
        {view === 'battle' && <Suspense fallback={<p role="status">Loading VS Battle…</p>}><BattleView /></Suspense>}
        {view === 'league-setup' && <LeagueSetupView />}
        {view === 'free' && <FreeModeView />}
        {view === 'draft' && <DraftArenaView key={`${competitionTab}:${session?.seed ?? ''}`} />}
        {view === 'simulation' && <SimulationView />}
        {view === 'sticker' && <SummaryStickerView />}
        {view === 'scores' && <Suspense fallback={<p role="status">Loading scores…</p>}><ScoresView /></Suspense>}
        {view === 'album' && <AlbumView key={`${accountId ?? 'guest'}:${catalogId}`} />}
        {view === 'archive' && <ArchiveView />}
        {view === 'scorers' && <Suspense fallback={<p role="status">Loading scorers…</p>}>
          <ScorersView key={accountId ?? 'guest'} />
        </Suspense>}
        {(view === 'ratings' || view === 'rating-review') && <Suspense fallback={<p role="status">Loading ratings…</p>}>
          <RatingsView key={view + ':' + (accountId ?? 'guest')} review={view === 'rating-review'} />
        </Suspense>}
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
          <div className="footer-brand">
            <span><strong>FCa32</strong> · Football Draft Simulator</span>
            {view === 'home' && <button type="button" className="footer-support" disabled>
              <Heart size={14} aria-hidden="true" /> Support FCa32
            </button>}
          </div>
          <nav className="footer-nav" aria-label="Footer">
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
            {isBackendConfigured && (
              <a href="/?community=ratings" onClick={(event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                setView('ratings');
                window.scrollTo(0, 0);
              }}>Disagree with a rating?</a>
            )}
          </nav>
        </div>
      </footer>

      {/* Global Accessible Dialogs */}
      <AppDialog open={freeModeOpen} title="Play Free Mode" titleId="free-mode-play-title" onClose={() => setFreeModeOpen(false)}>
        <div className="draft-mode-choices">
          <button type="button" className="option-chip" onClick={() => { setFreeModeOpen(false); setView('free'); }}>
            <strong>Solo</strong><span>Build an XI on your own</span>
          </button>
          <button type="button" className="option-chip" onClick={() => { setFreeModeOpen(false); setFriendsLobbyMode('free'); }}>
            <strong>With Friends</strong><span>Build your XI in a shared room</span>
          </button>
        </div>
      </AppDialog>
      <AppDialog open={draftSetupStep !== null}
        title={draftSetupStep === 'difficulty' ? 'Choose draft mode' : 'Campaign tactics'} titleId="draft-setup-title"
        onClose={cancelDraftMode} dismissible={!busyAction}>
        {draftSetupStep === 'difficulty' ? <div className="draft-mode-choices" key="difficulty">
          <button type="button" className="option-chip" disabled={busyAction} onClick={() => void chooseDraftMode('classic')}>
            <strong>{t('difficulty.classic')}</strong><span>Draft with player ratings visible</span>
          </button>
          <button type="button" className="option-chip" disabled={busyAction} onClick={() => void chooseDraftMode('from_memory')}>
            <strong>{t('difficulty.fromMemory')}</strong><span>Draft with player ratings hidden</span>
          </button>
        </div> : draftSetupStep === 'tactics' && <SoloCampaignOptions
          editions={campaignEditions} opponentEditions={opponentEditions} league={Boolean(campaignLeague)}
          chooseRange={Boolean(pendingCampaignSetup?.chooseRange)}
          showAiOptions={isBackendConfigured}
          disabled={busyAction} onContinue={(choice, range, opponents) => void chooseTacticsPolicy(choice, range, opponents)} />}
        {errorMessage && <p role="alert">{errorMessage}</p>}
      </AppDialog>
      <PlayerDossierDialog />
      <HowToPlayDialog />
      <FriendsLobbyDialog />
      {room && roomLineupMemberId && <RoomLineupDialog room={room} initialMemberId={roomLineupMemberId}
        onClose={() => setRoomLineupMemberId(null)} />}
      <RatingDisputeDialog />
      <ProfileDialog />
    </div>
  );
};

export function App() {
  return (
    <GameProvider>
      <AccountProvider><AppContent /></AccountProvider>
    </GameProvider>
  );
}

export default App;
