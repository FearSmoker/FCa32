import React, { useRef } from 'react';
import { BookOpen, ChevronDown, HelpCircle, Menu, Settings, Trophy, UserRound } from 'lucide-react';
import { BRAND_CONFIG, COMPETITION_TABS } from '../../config/brand';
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
  const { setProfileOpen } = useAccount();
  const headerRef = useRef<HTMLElement>(null);
  const navigationRef = useRef<HTMLElement>(null);

  const activeCompInfo = bootstrap?.competitions.find((c) => c.competition === competitionTab);
  const albumCountText = activeCompInfo
    ? `${activeCompInfo.albumCollected}/${activeCompInfo.albumTotal}`
    : '0';
  const playView = session?.status === 'completed' ? 'sticker'
    : session?.status === 'simulating' ? 'simulation' : 'draft';
  const playLabel = playView === 'simulation' ? session?.season ? 'Live Season' : 'Live Tournament'
    : playView === 'sticker' ? session?.season ? 'Season Results' : 'Tournament Results'
    : t('nav.draft') + (session ? ` (${session.telemetry.filledCount}/11)` : '');
  const playShort = playView === 'simulation' ? 'Live' : playView === 'sticker' ? 'Results' : t('nav.draftShort');
  const menuDestinations: Array<{ view: AppView; label: string }> = [
    { view: 'scorers', label: 'Scorers' },
    ...(isBackendConfigured ? [{view: 'ratings' as const, label: 'Ratings'}] : []),
  ];
  const positionPopover = () => {
    const header = headerRef.current;
    if (header) header.style.setProperty('--header-popover-top', `${header.getBoundingClientRect().bottom + 6}px`);
  };

  const selectDestination = (destination: AppView) => {
    if (destination === 'draft') openDraftArena();
    else setView(destination);
    window.scrollTo(0, 0);
  };

  const handleNavigationKey = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = buttons.findIndex(button => button === document.activeElement);
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    event.preventDefault();
    buttons[(next + buttons.length) % buttons.length]?.focus();
  };

  return (
    <header ref={headerRef} className="app-header">
      <div className={`app-header-inner ${streamerMode ? 'streamer-safe' : ''}`}>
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

        <div className="header-game-controls">
          <div className="comp-switcher" role="group" aria-label="Competition">
            {COMPETITION_TABS.filter(([id]) => isBackendConfigured || (id !== 'euro' && id !== 'copa')).map(([id, label]) =>
              <button key={id} type="button" className="comp-pill" data-comp={id} aria-pressed={competitionTab === id}
                onClick={() => {
                  setCompetitionTab(id);
                  if (view === 'league-setup' || (id === 'leagues' &&
                    view !== 'home' && view !== 'draft' && view !== 'free' && view !== 'archive' &&
                    view !== 'ratings' && view !== 'rating-review' && view !== 'album')) setView('home');
                }}>{label}</button>)}
          </div>

          <nav className="header-game-nav" aria-label="Primary">
            <button type="button" className="nav-link-btn"
              aria-current={view === 'home' || view === 'league-setup' ? 'page' : undefined}
              onClick={() => selectDestination('home')}>
              {t('nav.home')}
            </button>
            <button type="button" className="nav-link-btn" aria-label={playLabel}
              aria-current={view === playView ? 'page' : undefined}
              onClick={() => selectDestination(playView)}>
              <span className="header-play-full">{playLabel}</span>
              <span className="header-play-short" aria-hidden="true">{playShort}</span>
            </button>
          </nav>
        </div>

        <div className="header-actions">
          {isBackendConfigured && <button type="button" className="icon-pill-btn profile-trigger" aria-label="Profile"
            title="Profile"
            onClick={() => setProfileOpen(true)}>
            <UserRound size={16} aria-hidden="true" />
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
            {competitionTab !== 'leagues' && <span className="header-album-count tabular-nums">{albumCountText}</span>}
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
            className="icon-pill-btn header-settings-trigger"
            popoverTarget="settings-popover"
            aria-label={t('settings.title')}
            onClick={positionPopover}
          >
            <span>{t('settings.title')}</span>
            <ChevronDown className="header-settings-chevron" size={14} aria-hidden="true" />
            <Settings className="header-settings-icon" size={16} aria-hidden="true" />
          </button>

          <button type="button" className="icon-pill-btn" popoverTarget="primary-navigation"
            aria-label="Menu" title="Menu" onClick={positionPopover}>
            <Menu size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      <nav ref={navigationRef} id="primary-navigation" popover="auto" className="navigation-popover" aria-label="More pages"
        onToggle={({ currentTarget, newState }) => {
          if (newState === 'open') currentTarget.querySelector('button')?.focus({ preventScroll: true });
        }}
        onKeyDown={handleNavigationKey}>
        {menuDestinations.map(destination => (
          <button key={destination.view} type="button" className="nav-link-btn"
            aria-current={view === destination.view ||
              (view === 'rating-review' && destination.view === 'ratings') ? 'page' : undefined}
            onClick={() => {
              navigationRef.current?.hidePopover();
              selectDestination(destination.view);
            }}>
            {destination.label}
          </button>
        ))}
      </nav>

      <SettingsPopover popoverId="settings-popover" />
    </header>
  );
};
