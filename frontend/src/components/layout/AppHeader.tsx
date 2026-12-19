import { useRef } from 'react';
import { BookOpen, ChartNoAxesColumnIncreasing, CircleHelp, House, Moon, SlidersHorizontal, Sparkles, SquareDashed, Sticker, Sun, Swords, UserRound } from 'lucide-react';
import { isBackendConfigured } from '../../api';
import { useGame, type AppView } from '../../state/GameContext';
import { useAccount } from '../../state/AccountContext';
import { useTheme } from '../../state/useTheme';
import { CompetitionTickets, RollControl } from '../MatchdayControls';
import { SettingsPopover } from '../overlays/SettingsPopover';

export function AppHeader() {
  const { view, setView, competition, competitionTab, draftForCompetition: session, openDraftArena,
    startNewGame, busyAction, room, streamerMode, bootstrap, setHowToPlayOpen, t } = useGame();
  const { setProfileOpen } = useAccount();
  const theme = useTheme();
  const menu = useRef<HTMLElement>(null);
  const playView = session?.status === 'completed' ? 'sticker' : session?.status === 'simulating' ? 'simulation' : 'draft';
  const filled = session?.telemetry.filledCount ?? 0;
  const waitingForPick = view === 'draft' && session?.friendRoomCode === room?.roomCode &&
    Boolean(room?.turnSessionId && room.turnSessionId !== session?.sessionId);
  const scorePage = view === 'scores' || (view === 'simulation' && playView === 'sticker');
  const showCompetition = view !== 'home' && !['simulation', 'sticker', 'scores', 'battle'].includes(view) && !(view === 'draft' && session);
  const themeButtons = <div className="theme-switch" role="group" aria-label="Color theme">
    <button type="button" aria-label="Light theme" aria-pressed={theme.resolvedTheme === 'light'} onClick={() => theme.setTheme('light')}><Sun size={15} aria-hidden="true" /></button>
    <button type="button" aria-label="Dark theme" aria-pressed={theme.resolvedTheme === 'dark'} onClick={() => theme.setTheme('dark')}><Moon size={15} aria-hidden="true" /></button>
  </div>;
  const profileButton = isBackendConfigured && (
    <button type="button" className="icon-pill-btn" aria-label="Profile" title="Profile" onClick={() => setProfileOpen(true)}>
      <UserRound size={17} aria-hidden="true" />
    </button>
  );
  const playLabel = playView === 'simulation' ? session?.season ? 'Live Season' : 'Live Tournament'
    : playView === 'sticker' ? session?.season ? 'Season Results' : 'Tournament Results'
    : t('nav.draft') + (session ? ` (${filled}/11)` : '');
  const picked = bootstrap?.competitions.find(item => item.competition === competitionTab);
  const destinations: Array<{ id: AppView; icon: typeof House; label: string; description?: string; current: boolean }> = [
    { id: 'home', icon: House, label: t('nav.home'), current: view === 'home' || view === 'league-setup' },
    { id: playView, icon: SquareDashed, label: t('nav.draftShort'), description: playLabel, current: view === 'draft' || (view === 'simulation' && !scorePage) || view === 'free' },
    { id: 'album', icon: Sticker, label: t('nav.albumShort'), description: picked ? `Sticker Album: ${picked.albumCollected}/${picked.albumTotal} collected` : 'Sticker Album', current: view === 'album' || view === 'sticker' },
    { id: 'archive', icon: BookOpen, label: t('nav.archive'), current: view === 'archive' },
    { id: 'scorers', icon: Sparkles, label: 'Scorers', current: view === 'scorers' || scorePage },
    ...(isBackendConfigured ? [{ id: 'ratings' as const, icon: ChartNoAxesColumnIncreasing, label: 'Ratings', current: view === 'ratings' || view === 'rating-review' }] : []),
    { id: 'battle', icon: Swords, label: 'VS Battle', current: view === 'battle' },
  ];

  function navigate(destination: AppView) {
    if (destination === 'draft') openDraftArena();
    else setView(destination);
    window.scrollTo(0, 0);
  }

  function rollFromDock() {
    if (view === 'home' || view === 'draft' && !session) {
      if (competitionTab === 'leagues') navigate('league-setup');
      else void startNewGame({ competition });
    } else if (view === 'draft' || view === 'free' || view === 'league-setup') {
      document.getElementById('main-content')?.focus();
      const nextControl = document.querySelector<HTMLElement>('.pool-select-btn:not(:disabled)')
        ?? document.querySelector<HTMLElement>('.draft-controls select:not(:disabled), .free-layout input:not(:disabled), .draft-setup-form input');
      nextControl?.focus({ preventScroll: true });
      nextControl?.scrollIntoView({ block: 'center' });
    } else navigate(playView);
  }

  return <header className="app-header matchday-header">
    <div className="matchday-top">
      <button type="button" className="brand-btn" aria-label="FCa32 — Return to hub" onClick={() => navigate('home')}>
        <span className="brand-mark">FCa32</span>
      </button>
      {showCompetition && <CompetitionTickets />}
      <div className="matchday-tools">
        <div className="mobile-theme-controls">
          {streamerMode && profileButton}
          {themeButtons}
        </div>
        {!streamerMode && profileButton}
      </div>
    </div>

    <nav className="matchday-rail" aria-label="Primary">
      <button type="button" className="rail-brand" aria-label="FCa32 home" onClick={() => navigate('home')}>FCa32</button>
      {destinations.map(({ id, icon: Icon, label, current, ...destination }, index) =>
        <button type="button" key={id} className={`rail-link ${index > 2 ? 'rail-desktop-only' : ''}`}
          aria-label={destination.description ?? label}
          aria-current={current ? 'page' : undefined} onClick={() => navigate(id)}>
          <Icon size={19} aria-hidden="true" />
          <span>{index === 1 && id !== 'draft' ? id === 'sticker' ? 'Results' : 'Live' : label}</span>
          {index === 1 && filled > 0 && id === 'draft' && <b className="rail-draft-count" aria-hidden="true">{filled}</b>}
        </button>)}
      <span className="dock-roll-slot">
        {view === 'battle' ? <button className="battle-dock-control" type="button" aria-label="Go to VS Battle controls"
          onClick={() => document.querySelector('.battle-picks, .battle-queue, .battle-result, .battle-lobby, .battle-versus')?.scrollIntoView({block:'start'})}>
          <Swords size={20} aria-hidden="true" />Battle
        </button> : <RollControl onClick={rollFromDock}
          label={view === 'home' ? 'Roll and play' : view === 'draft' ? 'Go to draft controls' : 'Open Draft Arena'}
          subtitle={view === 'home' ? 'and play' : 'draft'} disabled={busyAction || waitingForPick} rolling={view === 'home' && busyAction} />}
      </span>
      <div className="rail-utilities">
        <div className="desktop-theme-controls">
          {streamerMode && profileButton}
          {themeButtons}
        </div>
        <button type="button" className="rail-link rail-desktop-only" aria-label="How to Play" title="How to Play"
          onClick={() => setHowToPlayOpen(true)}><CircleHelp size={19} aria-hidden="true" /></button>
        <button type="button" className="rail-link rail-desktop-only" popoverTarget="settings-popover"
          aria-label={t('settings.title')} title={t('settings.title')}><SlidersHorizontal size={19} aria-hidden="true" /></button>
        <button type="button" className="rail-link dock-more" popoverTarget="primary-navigation" aria-label="More pages">
          <SlidersHorizontal size={19} aria-hidden="true" /><span>More</span>
        </button>
      </div>
    </nav>

    <nav ref={menu} id="primary-navigation" popover="auto" className="navigation-popover matchday-more" aria-label="More pages"
      onToggle={({ currentTarget, newState }) => {
        if (newState === 'open') currentTarget.querySelector('button')?.focus({ preventScroll: true });
      }}>
      {destinations.slice(3).map(({ id, label, current }) => <button type="button" key={id} className="nav-link-btn"
        aria-current={current ? 'page' : undefined} onClick={() => { menu.current?.hidePopover(); navigate(id); }}>{label}</button>)}
      <button type="button" className="nav-link-btn" onClick={() => { menu.current?.hidePopover(); setHowToPlayOpen(true); }}>How to Play</button>
      <button type="button" className="nav-link-btn" onClick={() => {
        menu.current?.hidePopover(); document.getElementById('settings-popover')?.showPopover();
      }}>{t('settings.title')}</button>
    </nav>
    <SettingsPopover popoverId="settings-popover" theme={theme} />
  </header>;
}
