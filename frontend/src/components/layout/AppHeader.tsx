import React from 'react';
import { BookOpen, ChevronDown, HelpCircle, IdCard, Trophy } from 'lucide-react';
import { BRAND_CONFIG } from '../../config/brand';
import { useGame, type AppView } from '../../state/GameContext';
import { useAccount } from '../../state/AccountContext';
import { isBackendConfigured } from '../../api';
import { SettingsPopover } from '../overlays/SettingsPopover';

export const AppHeader: React.FC = () => {
  const {
    view,
    setView,
    competitionTab,
    setCompetitionTab,
    draftForCompetition: session,
    openDraftArena,
    streamerMode,
    bootstrap,
    setHowToPlayOpen,
    t,
  } = useGame();
  const {state: account, setProfileOpen} = useAccount();

  const activeCompInfo = bootstrap?.competitions.find((c) => c.competition === competitionTab);
  const albumCountText = activeCompInfo
    ? `${activeCompInfo.albumCollected}/${activeCompInfo.albumTotal}`
    : '0';
  const playView = session?.status === 'completed' ? 'sticker'
    : session?.status === 'simulating' ? 'simulation' : 'draft';
  const playLabel = playView === 'simulation' ? session?.season ? 'Live Season' : 'Live Tournament'
    : playView === 'sticker' ? session?.season ? 'Season Results' : 'Tournament Results'
    : t('nav.draft') + (session ? ` (${session.telemetry.filledCount}/11)` : '');
  const playShort = playView === 'simulation' ? 'Live' : playView === 'sticker' ? 'Results'
    : t('nav.draftShort') + (session ? ` ${session.telemetry.filledCount}/11` : '');
  const destinations: Array<{ view: AppView; label: string; short?: string }> = [
    { view: 'home', label: t('nav.home') },
    { view: playView, label: playLabel, short: playShort },
    { view: 'album', label: t('nav.album'), short: t('nav.albumShort') },
    { view: 'archive', label: t('nav.archive') },
    { view: 'scorers', label: 'Scorers' },
    ...(isBackendConfigured ? [{view: 'ratings' as const, label: 'Ratings'}] : []),
  ];
  const navButtons = destinations.map(destination => (
    <button key={destination.view} type="button" className="nav-link-btn" aria-label={destination.label}
      aria-current={view === destination.view || (view === 'league-setup' && destination.view === 'home') ||
        (view === 'rating-review' && destination.view === 'ratings') ? 'page' : undefined}
      onClick={() => destination.view === 'draft' ? openDraftArena() : setView(destination.view)}>
      <span className="nav-label-full">{destination.label}</span>
      {destination.short && <span className="nav-label-short" aria-hidden="true">{destination.short}</span>}
    </button>
  ));

  return (
    <header className="app-header">
      <div className={`app-header-inner ${streamerMode ? 'streamer-safe' : ''}`}>
        <div className="brand-group">
          <button
            type="button"
            className="brand-btn"
            aria-label={`${BRAND_CONFIG.appName} — Return to hub`}
            onClick={() => setView('home')}
          >
            <span className="brand-mark">{BRAND_CONFIG.appName}</span>
            <span className="brand-divider" aria-hidden="true" />
            <span className="brand-sub">
              <span className="brand-sub-title">Matchday Studio</span>
              <span className="brand-sub-tag">{BRAND_CONFIG.appSubtitle}</span>
            </span>
          </button>

          <div className="comp-switcher" role="group" aria-label="Competition">
            {([['worldcup', 'World Cup'], ['ucl', 'UCL'], ['leagues', 'Leagues']] as const).map(([id, label]) =>
              <button key={id} type="button" className="comp-pill" data-comp={id} aria-pressed={competitionTab === id}
                onClick={() => {
                  setCompetitionTab(id);
                  if (view === 'league-setup' || (id === 'leagues' &&
                    view !== 'home' && view !== 'draft' && view !== 'free' && view !== 'archive' &&
                    view !== 'ratings' && view !== 'rating-review' && view !== 'album')) setView('home');
                }}>{label}</button>)}
          </div>
        </div>

        <nav className="header-nav" aria-label="Primary">
          {navButtons}
        </nav>

        <div className="header-actions">
          {isBackendConfigured && <button type="button" className="icon-pill-btn profile-trigger" aria-label="Profile"
            onClick={() => setProfileOpen(true)}>
            <IdCard size={16} aria-hidden="true" />
            <span>{account?.user?.handle ? '@' + account.user.handle : 'Profile'}</span>
          </button>}
          <button
            type="button"
            className="icon-pill-btn"
            aria-label="How to Play"
            onClick={() => setHowToPlayOpen(true)}
          >
            <HelpCircle size={15} aria-hidden="true" />
            <span className="visually-hidden">How to Play</span>
          </button>

          <button
            type="button"
            className="icon-pill-btn"
            aria-label={competitionTab === 'leagues' ? 'Sticker Album' : `Sticker Album: ${albumCountText} collected`}
            onClick={() => setView('album')}
          >
            <Trophy size={14} aria-hidden="true" />
            {competitionTab !== 'leagues' && <span className="tabular-nums">{albumCountText}</span>}
          </button>

          <button
            type="button"
            className="icon-pill-btn"
            aria-label="Squad archive"
            onClick={() => setView('archive')}
          >
            <BookOpen size={14} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="icon-pill-btn"
            popoverTarget="settings-popover"
          >
            <span>{t('settings.title')}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <nav className={isBackendConfigured ? 'mobile-subnav with-ratings' : 'mobile-subnav'} aria-label="Mobile navigation">
        {navButtons}
      </nav>

      <SettingsPopover popoverId="settings-popover" />
    </header>
  );
};
