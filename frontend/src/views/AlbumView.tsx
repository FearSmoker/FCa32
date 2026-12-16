import { isCupCompetition, isNationalCup } from '../config/brand';
import { userFacingError } from '../api/userFacingError';
import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Lock, Search, Trophy } from 'lucide-react';
import { gameApi } from '../api';
import { communityApi } from '../api/community';
import { useAccount } from '../state/AccountContext';
import { useGame } from '../state/GameContext';
import type { AlbumResponse } from '../types/api';
import type { AlbumCatalogId, TournamentSticker } from '../types/game';
import { TeamBadge } from '../components/icons/TeamBadge';
import { AppDialog } from '../components/overlays/AppDialog';
import { CupChallengeBadge } from '../components/CupChallengeBadge';
import { useCatalogChoices } from './RatingsView';

const ALBUM_PAGE_SIZE = 60;

export const AlbumView: React.FC = () => {
  const { competition, competitionTab, leagueChoice, setCompetition, startNewGame, busyAction } = useGame();
  const { state: account, setProfileOpen } = useAccount();
  const catalogChoices = useCatalogChoices();
  const [activeTab, setActiveTab] = useState<AlbumCatalogId>(competitionTab === 'leagues' ? leagueChoice.id as AlbumCatalogId : competition);
  const accountId = account?.user?.id;
  const [album, setAlbum] = useState<AlbumResponse | null>(null);
  const [filter, setFilter] = useState<'all' | 'collected' | 'missing'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [openedId, setOpenedId] = useState<string>();
  const [openedSticker, setOpenedSticker] = useState<TournamentSticker>();
  const [stickerError, setStickerError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    gameApi
      .getAlbum(activeTab, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setAlbum(res);
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(userFacingError(err, 'Could not load your album.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, retry, accountId]);

  useEffect(() => {
    if (!openedId) return;
    const controller = new AbortController();
    const request = accountId ? communityApi.sticker : gameApi.getTournamentSticker.bind(gameApi);
    void request(openedId, controller.signal).then(sticker => {
      if (!controller.signal.aborted) setOpenedSticker(sticker);
    }).catch(err => {
      if (!controller.signal.aborted) setStickerError(userFacingError(err, 'Could not open the sticker.'));
    });
    return () => controller.abort();
  }, [openedId, accountId]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (album?.entries ?? []).filter((entry) => {
      if (filter === 'collected' && !entry.collected) return false;
      if (filter === 'missing' && entry.collected) return false;
      if (
        q &&
        !entry.teamName.toLowerCase().includes(q) &&
        !entry.teamCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [album, filter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / ALBUM_PAGE_SIZE));
  const pagedEntries = filteredEntries.slice(
    (page - 1) * ALBUM_PAGE_SIZE,
    page * ALBUM_PAGE_SIZE
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
        <div>
          <span className="section-kicker">Collectible Matchday Progress</span>
          <h1
            className="font-display"
            style={{ fontSize: '2.2rem', fontWeight: 800, textTransform: 'uppercase' }}
          >
            Sticker Album
          </h1>
        </div>

        <div className="comp-switcher album-catalogs" role="tablist" aria-label="Competition Sticker Album">
          {catalogChoices.map(({id: code, name}) => (
            <button
              key={code}
              type="button"
              role="tab"
              aria-selected={activeTab === code}
              className="comp-pill"
              data-comp={isCupCompetition(code) ? code : 'leagues'}
              onClick={() => {
                setActiveTab(code);
                if (isCupCompetition(code)) setCompetition(code);
                setPage(1);
              }}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      {account?.enabled && !accountId && <div className="surface-card panel-card community-actions">
        <span>Sign in before starting a campaign to save its stickers to your album.</span>
        <button type="button" className="btn btn-sm" onClick={() => setProfileOpen(true)}>Sign in</button>
      </div>}

      {/* Summary & Filter Bar */}
      <div
        className="surface-card panel-card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <Trophy size={22} color="var(--wc-accent)" aria-hidden="true" />
          <div>
            <div className="font-display tabular-nums" style={{ fontSize: '1.45rem', fontWeight: 800 }}>
              {album ? `${album.collectedCount} / ${album.totalCount}` : '—'} Stickers
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
              All {album ? album.totalCount : '—'}{' '}
              {isNationalCup(activeTab) ? 'nations' : 'clubs'} from the archive
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
          <search>
            <label htmlFor="album-search" className="visually-hidden">
              Search club or nation sticker
            </label>
            <div style={{ position: 'relative' }}>
              <Search
                size={14}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  insetInlineStart: '0.6rem',
                  insetBlockStart: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--ink-muted)',
                }}
              />
              <input
                id="album-search"
                type="search"
                placeholder="Search club or nation..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                style={{
                  padding: '0.42rem 0.65rem 0.42rem 1.9rem',
                  borderRadius: 'var(--radius-sm)',
                  border: '1.5px solid var(--border-strong)',
                  background: 'var(--bg-surface)',
                  fontSize: 'var(--form-control-font-size, 0.82rem)',
                }}
              />
            </div>
          </search>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
            {(['all', 'collected', 'missing'] as const).map((f) => (
              <button
                key={f}
                type="button"
                className="option-chip"
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  setPage(1);
                }}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sticker Grid */}
      {loading ? (
        <div className="surface-card panel-card" style={{ padding: '2rem', textAlign: 'center' }}>
          Loading sticker album...
        </div>
      ) : error ? <div className="surface-card panel-card" role="alert">
        <p>{error}</p>
        <button type="button" className="btn btn-sm" onClick={() => setRetry(value => value + 1)}>Retry</button>
      </div> : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 210px), 1fr))',
              gap: '0.9rem',
            }}
          >
            {pagedEntries.map((item) => (
              <article
                key={item.teamId}
                className="surface-card panel-card"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                  borderColor: item.collected ? 'var(--wc-accent)' : 'var(--border-subtle)',
                  opacity: item.collected ? 1 : 0.72,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <TeamBadge
                    teamCode={item.teamCode}
                    countryCode={item.countryCode}
                    competition={isCupCompetition(activeTab) ? activeTab : 'ucl'}
                    size={28}
                  />
                  {item.collected ? (
                    <span className="pos-pill" style={{ background: 'var(--wc-accent)', color: '#111622' }}>
                      COLLECTED
                    </span>
                  ) : (
                    <Lock size={14} color="var(--ink-muted)" aria-label="Missing sticker" />
                  )}
                </div>

                <div>
                  <h2 className="font-display" style={{ fontSize: '1.2rem', fontWeight: 800 }}>
                    {item.teamName}
                  </h2>
                  <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
                    {item.collected
                      ? `${item.bestOutcome} (${item.bestRecord}) · ${item.latestEdition}`
                      : 'Missing from album'}
                  </div>
                </div>

                {(item.stickerId || item.startingSquadId) && <button
                  type="button"
                  className="btn btn-sm"
                  style={{ marginTop: 'auto' }}
                  disabled={busyAction}
                  onClick={() => {
                    if (item.stickerId) {
                      setOpenedSticker(undefined);
                      setStickerError('');
                      setOpenedId(item.stickerId);
                    } else if (item.startingSquadId) {
                      const leagueId = isCupCompetition(activeTab) ? undefined : activeTab;
                      const year = Number(item.startingSquadId?.split('/')[1]);
                      void startNewGame({ competition: isCupCompetition(activeTab) ? activeTab : 'ucl', mode: 'free',
                        manualSquadId: item.startingSquadId, leagueId,
                        leagueEditionYear: leagueId && leagueId !== 'archive' ? year : undefined });
                    }
                  }}
                >
                  {item.stickerId ? 'View sticker' : 'Build from this squad'}
                </button>}
              </article>
            ))}
          </div>

          {totalPages > 1 && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                gap: '0.75rem',
              }}
            >
              <button
                type="button"
                className="btn btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={15} aria-hidden="true" />
                <span>Prev</span>
              </button>
              <span className="font-mono tabular-nums" style={{ fontSize: '0.84rem', fontWeight: 700 }}>
                Page {page} of {totalPages} ({filteredEntries.length.toLocaleString()}{' '}
                {isNationalCup(activeTab) ? 'nations' : 'clubs'})
              </span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <span>Next</span>
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          )}
        </>
      )}
      <AppDialog open={!!openedId} title={openedSticker?.featuredTeamName ?? 'Tournament sticker'}
        titleId="album-sticker-title" onClose={() => setOpenedId(undefined)}>
        {stickerError ? <p role="alert">{stickerError}</p> : !openedSticker ? <p role="status">Loading sticker…</p> : <>
          <div className="sticker-record-row">
            <p>{openedSticker.featuredEdition} · {openedSticker.finishLabel ?? openedSticker.outcomeHeadline} · {openedSticker.wins}–{openedSticker.draws}–{openedSticker.losses}</p>
            <CupChallengeBadge sticker={openedSticker} />
          </div>
          <ul className="room-roster">{openedSticker.lineup.map(({ slotIndex, role, card, tournamentGoals }) =>
            <li key={slotIndex}><span>{role} · {card.player_name}</span><strong>{tournamentGoals ? `${tournamentGoals} goals` : ''}</strong></li>
          )}</ul>
        </>}
      </AppDialog>
    </div>
  );
};
