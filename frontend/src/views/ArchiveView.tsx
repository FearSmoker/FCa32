import { COMPETITION_TABS } from '../config/brand';
import { userFacingError } from '../api/userFacingError';
import { PlayerPositions } from '../components/PlayerPositions';
import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { gameApi, isBackendConfigured } from '../api';
import { useGame } from '../state/GameContext';
import type { ArchiveSquadDetailResponse } from '../types/api';
import type { AlbumCatalogId, DraftSquad } from '../types/game';
import { TeamBadge } from '../components/icons/TeamBadge';
import { AppDialog } from '../components/overlays/AppDialog';
import { squadStageLabel } from '../config/roundPresentation';
import { PLAYSTYLES } from '../config/tactics';

const PAGE_SIZE = 36;

export const ArchiveView: React.FC = () => {
  const { bootstrap, competition: comp, competitionTab, setCompetitionTab, catalogId: activeCatalog, selectCatalog, setInspectedCard, startNewGame } = useGame();
  const inLeagues = competitionTab === 'leagues';
  const domestic = bootstrap?.leagues ?? [];
  const catalogId = inLeagues ? activeCatalog : '';
  const leagueCatalog = domestic.find(league => league.id === catalogId);
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState<'all' | 'main' | 'finals' | 'qualifying'>('all');
  const [editionYear, setEditionYear] = useState<number | ''>('');
  const [page, setPage] = useState(1);

  const [squads, setSquads] = useState<DraftSquad[]>([]);
  const [total, setTotal] = useState(0);
  const [editions, setEditions] = useState<Array<{ edition_year: number; edition: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<ArchiveSquadDetailResponse | null>(null);
  const [queryError, setQueryError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [retry, setRetry] = useState(0);
  const detailRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    setStage('all');
    setEditionYear('');
    setPage(1);
    setEditions([]);
  }, [competitionTab, catalogId]);

  useEffect(() => {
    if (inLeagues && !catalogId) {
      setSquads([]);
      setTotal(0);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setQueryError('');
    const timer = window.setTimeout(() => void gameApi
      .queryArchiveSquads({
        competition: comp,
        catalogId: catalogId || undefined,
        search: search.trim() || undefined,
        editionYear: editionYear === '' ? undefined : editionYear,
        stage,
        page,
        pageSize: PAGE_SIZE,
      }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setSquads(res.items);
        setTotal(res.total);
        if (res.availableEditions) {
          setEditions(res.availableEditions);
        }
      })
      .catch(error => {
        if (!controller.signal.aborted) setQueryError(userFacingError(error, 'Could not load the archive.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      }), search ? 150 : 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [comp, inLeagues, catalogId, search, stage, editionYear, page, retry]);

  useEffect(() => () => detailRequest.current?.abort(), [comp, catalogId, search, stage, editionYear, page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const openSquadDetail = async (squadId: string) => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setDetailError('');
    try {
      const res = await gameApi.getArchiveSquadDetail(squadId, controller.signal);
      if (!controller.signal.aborted) setDetail(res);
    } catch (error) {
      if (!controller.signal.aborted) setDetailError(userFacingError(error, 'Could not load squad.'));
    }
  };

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
          <span className="section-kicker">
            {total.toLocaleString()} squads
          </span>
          <h1
            className="font-display"
            style={{ fontSize: '2.2rem', fontWeight: 800, textTransform: 'uppercase' }}
          >
            Historical Squad Archive
          </h1>
        </div>

        <div className="archive-competition">
          <div className="comp-switcher" role="group" aria-label="Archive competition filter">
            {COMPETITION_TABS.filter(([id]) => isBackendConfigured || (id !== 'euro' && id !== 'copa')).map(([id, label]) => (
              <button key={id} type="button" className="comp-pill" data-comp={id}
                aria-pressed={competitionTab === id} onClick={() => setCompetitionTab(id)}>
                {label}
              </button>
            ))}
          </div>
          <label className="archive-league-filter">
            <span>League</span>
            <span className="archive-league-select">
              <select aria-label="League" value={catalogId} disabled={!domestic.length} onChange={event => selectCatalog(event.target.value as AlbumCatalogId)}>
                {!!domestic.length && !inLeagues && <option value="" disabled>Choose a league</option>}
                {!domestic.length && <option value="">{bootstrap ? 'No leagues available' : 'Loading leagues…'}</option>}
                {domestic.map(league => <option key={league.id} value={league.id}>{league.name}</option>)}
              </select>
              <ChevronDown size={15} aria-hidden="true" />
            </span>
          </label>
        </div>
      </div>

      {/* Search + Stage + Edition Filters */}
      <div
        className="surface-card panel-card"
        style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}
      >
        <search style={{ flex: '1 1 260px' }}>
          <label htmlFor="archive-search" className="visually-hidden">
            Search historical squads
          </label>
          <div style={{ position: 'relative' }}>
            <Search
              size={16}
              aria-hidden="true"
              style={{
                position: 'absolute',
                insetInlineStart: '0.75rem',
                insetBlockStart: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
              }}
            />
            <input
              id="archive-search"
              type="search"
              maxLength={120}
              placeholder="Search club, nation, code, or edition year..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              style={{
                inlineSize: '100%',
                padding: '0.52rem 0.75rem 0.52rem 2.3rem',
                borderRadius: 'var(--radius-sm)',
                border: '1.5px solid var(--border-strong)',
                background: 'var(--bg-surface)',
              }}
            />
          </div>
        </search>

        <div>
          <label htmlFor="archive-edition-select" className="visually-hidden">
            Filter by edition
          </label>
          <select
            id="archive-edition-select"
            value={editionYear}
            onChange={(e) => {
              setEditionYear(e.target.value ? Number(e.target.value) : '');
              setPage(1);
            }}
            style={{
              minBlockSize: '2.35rem',
              padding: '0.35rem 0.65rem',
              borderRadius: 'var(--radius-sm)',
              border: '1.5px solid var(--border-strong)',
              background: 'var(--bg-surface)',
              fontSize: 'var(--form-control-font-size, 0.84rem)',
              fontWeight: 600,
            }}
          >
            <option value="">All Editions ({editions.length})</option>
            {editions.map((ed) => (
              <option key={ed.edition_year} value={ed.edition_year}>
                {ed.edition}
              </option>
            ))}
          </select>
        </div>

        {!catalogId && comp === 'ucl' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }} role="group" aria-label="Stage filter">
            {(
              [
                ['all', 'All Stages'],
                ['main', 'Main Stage'],
                ['qualifying', 'Qualifying'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className="option-chip"
                aria-pressed={stage === val}
                onClick={() => {
                  setStage(val);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {detailError && <p role="alert">{detailError}</p>}
      {loading ? (
        <div className="surface-card panel-card" style={{ padding: '2rem', textAlign: 'center' }}>
          Querying archive...
        </div>
      ) : queryError ? (
        <div className="surface-card panel-card" role="alert">
          <p>{queryError}</p>
          <button className="btn btn-sm" onClick={() => setRetry(value => value + 1)}>Retry</button>
        </div>
      ) : squads.length === 0 ? (
        <div className="surface-card panel-card" style={{ padding: '2rem', textAlign: 'center' }}>
          No squads matched your filters.
        </div>
      ) : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))',
              gap: '0.9rem',
            }}
          >
            {squads.map((sq) => {
              const edition = leagueCatalog?.editions?.find(year => year.editionYear === sq.edition_year);
              const stageLabel = squadStageLabel(sq.stage_reached);
              return (
              <article
                key={sq.squad_id}
                className="surface-card panel-card"
                style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', alignItems: 'center', gap: '0.55rem' }}>
                    <TeamBadge
                      teamCode={sq.team_code}
                      countryCode={sq.country_code}
                      competition={catalogId ? 'ucl' : comp}
                      size={26}
                    />
                    <div>
                      <h2 className="font-display" style={{ fontSize: '1.2rem', fontWeight: 800 }}>
                        {sq.team_name}
                      </h2>
                      <div
                        className="font-mono"
                        style={{ fontSize: '0.76rem', color: 'var(--cta-primary)', fontWeight: 700 }}
                      >
                        {sq.edition}
                      </div>
                    </div>
                  </div>
                  {!catalogId && stageLabel && <span className="pos-pill">{stageLabel}</span>}
                </div>

                <div style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)' }}>
                  {sq.draft_cards} Cards · GK {sq.goalkeepers} · DF {sq.defenders} · MF{' '}
                  {sq.midfielders} · FW {sq.forwards}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', marginTop: 'auto' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => void openSquadDetail(sq.squad_id)}
                  >
                    Inspect Roster
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary archive-squad-action"
                    data-comp={competitionTab}
                    onClick={() => void startNewGame(catalogId
                      ? { competition: 'ucl', leagueId: catalogId, leagueEditionYear: catalogId === 'archive' ? undefined : sq.edition_year,
                          leagueClubId: edition?.historical || edition?.inProgress ? sq.squad_id : undefined }
                      : { competition: comp, mode: 'free', manualSquadId: sq.squad_id }
                    )}
                  >
                    {edition?.historical || edition?.inProgress ? 'Play as club' : catalogId ? 'Play season' : 'Draft XI'}
                  </button>
                </div>
              </article>
              );
            })}
          </div>

          {/* Pagination Bar */}
          {totalPages > 1 && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                gap: '0.75rem',
                paddingBlock: '0.5rem',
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
                Page {page} of {totalPages} ({total.toLocaleString()} squads)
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

      {/* Squad Detail Modal */}
      <AppDialog
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.squad.team_name} (${detail.squad.edition})` : 'Squad Detail'}
        titleId="archive-squad-detail-title"
      >
        {detail && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <div style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
              {detail.compatibleFormations.length > 0 ? <>Compatible formations · <strong>{detail.compatibleFormations.join(' · ')}</strong></>
                : 'A complete XI is unavailable for this roster.'}
              {detail.historicalClub && <div>{detail.historicalClub.wins} wins · {detail.historicalClub.draws} draws · {detail.historicalClub.losses} defeats</div>}
            </div>
            {detail.tactics && <div className="room-inputs">
              <strong>{detail.tactics.manager ?? 'Season tactics'}</strong>
              <span>{Object.values(PLAYSTYLES).flat().filter(([id]) =>
                (detail.tactics?.playstyles ?? [detail.tactics?.playstyle]).includes(id)).map(([,name])=>name).join(' · ')}</span>
              {detail.tactics.playstyles && <small>{detail.tactics.evidence_type === 'documented_tactical_profile'
                ? 'Playstyles from technical analysis' : 'Playstyles from supplied squad profile'}</small>}
              {Object.keys(detail.tactics.formation_counts).length > 0 &&
                <span>{detail.tactics.playstyles ? Object.entries(detail.tactics.formation_counts).map(([formation, matches]) =>
                  detail.tactics?.formation_matches ? `${formation} (${matches})` : formation).join(' · ')
                  : `${Object.keys(detail.tactics.formation_counts)[0]} · ${detail.tactics.formation_matches} recorded formations`}</span>}
              {detail.tactics.playstyles && detail.tactics.formation_matches > 0 &&
                <small>{detail.tactics.formation_matches} recorded starting formations</small>}
              {detail.tactics.shot_share !== null &&
                <span>{Math.round(detail.tactics.shot_share * 100)}% shot share · {detail.tactics.shot_matches} matches</span>}
            </div>}
            <div className="pool-scroll" style={{ maxBlockSize: '420px' }}>
              {detail.cards.map((card) => (
                <button
                  key={card.card_id}
                  type="button"
                  className={`pool-row${card.legend ? ' legend-card' : ''}`}
                  style={{ width: '100%', textAlign: 'start' }}
                  onClick={() => {
                    setDetail(null);
                    setInspectedCard(card);
                  }}
                >
                  <span className="pool-player">
                    <strong>{card.player_name}</strong>
                    <PlayerPositions card={card} />
                    <small>
                      Apps {card.historical_stat_coverage?.appearances === 0 ? '—' : card.appearances}
                      {' · Goals '}{card.historical_stat_coverage?.goals === 0 ? '—' : card.goals}
                      {' · Assists '}{card.historical_stat_coverage?.assists === 0 ? '—' : card.recorded_assists}
                      {' · Mins '}{card.historical_stat_coverage?.minutes === 0 ? '—' : card.minutes_played}
                    </small>
                  </span>
                  <span className="ovr-badge">
                    {card.ovr}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </AppDialog>
    </div>
  );
};
