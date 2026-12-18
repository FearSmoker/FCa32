import { KnockoutBoard } from '../components/CampaignSheet';
import React, { useState } from 'react';
import { ArrowRight, FastForward, Pause, Play, Table2 } from 'lucide-react';
import { COMPETITIONS_META } from '../config/brand';
import { useGame } from '../state/GameContext';
import { StandingsTable } from '../components/StandingsTable';
import { MatchPlayback } from '../components/MatchPlayback';
import { MatchScoreboard } from '../components/MatchScoreboard';
import { PlaybackSpeedSelect } from '../components/PlaybackSpeedSelect';
import { MINDSET_LABELS, SIMULATION_PRESETS } from '../config/tactics';
import { PreMatchTacticsPanel } from '../components/PreMatchTacticsPanel';
import { AppDialog } from '../components/overlays/AppDialog';
import { playbackFixtureKey } from '../state/playbackClock';
import { campaignGroups, isFinalStage, roundLabel } from '../config/roundPresentation';


export const SimulationView: React.FC = () => {
  const {
    session,
    simulation,
    advanceSimulation,
    playbackMode,
    setPlaybackMode,
    playbackSpeed,
    setPlaybackSpeed,
    livePlaybackClock,
    playbackFinished,
    sharedPlaybackFinished,
    skippingRoomPlayback,
    resumeRoomPlayback,
    busyAction,
    setView,
    t,
  } = useGame();

  const [fullTableOpen, setFullTableOpen] = useState(false);
  const [graphicsOpen, setGraphicsOpen] = useState(false);
  const [skipControlSlot, setSkipControlSlot] = useState<HTMLSpanElement | null>(null);
  const moreFixtures = (simulation?.playbackIndex ?? 0) + 1 < (simulation?.playbackCount ?? 0);
  const entireRoundSkipped = simulation?.roundMatches?.length &&
    simulation.roundMatches.every(match => simulation.skippedMatchIds?.includes(match.matchId));
  const resultsVisible = playbackFinished && (!moreFixtures || Boolean(entireRoundSkipped));

  if (!session || !simulation) {
    return (
      <div className="surface-card panel-card" style={{ textAlign: 'center', padding: '3rem' }}>
        <p style={{ color: 'var(--ink-secondary)', marginBottom: '1rem' }}>
          No active tournament simulation. Draft an XI first.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => setView('draft')}>
          Go to Draft Arena
        </button>
      </div>
    );
  }

  const compMeta = COMPETITIONS_META[simulation.competition];
  const userRow = simulation.fullStandingsRows.find((r) => r.isUserTeam);
  const authoritative = simulation.revision !== undefined;
  const canControl = simulation.canControl !== false;
  const canAdvance = canControl || simulation.personalPlayback;
  const match = authoritative ? null : simulation.currentMatch;
  const roundCode = simulation.roundMatches?.[0]?.stageId ?? simulation.currentMatch?.stageId;
  const isFinal = isFinalStage(roundCode) || (!roundCode && /^final$/i.test(simulation.phaseTitle));
  const isThirdPlace = roundCode === 'THIRD';
  const roundTies = simulation.phase === 'knockout_stage' && !isFinal && !isThirdPlace
    ? simulation.knockoutBracket.filter(tie => tie.roundCode === roundCode) : [];
  const showStandings = simulation.phase === 'league_phase' || Boolean(simulation.season && !isFinal);
  const showRoundDetails = !authoritative || showStandings || roundTies.length > 0;
  const canSkipStage = !isFinal && simulation.phase !== 'stage_transition'
    && simulation.phase !== 'completed' && Boolean(simulation.roundMatches?.length || match);
  const canSkipCampaign = !isFinal && (canSkipStage || (session.friendRoomCode && simulation.phase === 'stage_transition'));
  const playbackKey = playbackFixtureKey(simulation) ?? `${simulation.sessionId}:${simulation.phase}`;

  if (simulation.preMatch) return <PreMatchTacticsPanel key={simulation.preMatch.revision}
    draft={session} prep={simulation.preMatch} canControl={canControl} />;

  const styleLabel = MINDSET_LABELS[simulation.activeMindset ?? session.style];

  return (
    <div className={`simulation-screen ${graphicsOpen ? 'animation-mounted' : ''}`}>
      <header className="simulation-heading">
        <div>
          <h1 className="workspace-title">{roundLabel(roundCode, simulation.phaseTitle)}</h1>
          <p>{[simulation.season?.name, simulation.season?.edition].filter(Boolean).join(' · ') || compMeta.shortName}
            {' · '}{simulation.record.wins}–{simulation.record.draws}–{simulation.record.losses}
            {!simulation.season && <> · {simulation.isPerfectAlive ? 'Perfect run alive' : 'Unbeaten run ended'}</>}
          </p>
        </div>

        <div className="simulation-toolbar" tabIndex={0} role="region" aria-label="Match controls">
          {canAdvance && simulation.phase !== 'completed' && <div className="comp-switcher" role="group" aria-label="Simulation playback mode">
            <button
              type="button"
              className="option-chip"
              style={{ minBlockSize: '2rem', border: 0 }}
              aria-pressed={playbackMode === 'automatic'}
              onClick={() => setPlaybackMode('automatic')}
            >
              {playbackMode === 'automatic' ? <Pause size={13} /> : <Play size={13} />}
              <span>{t('sim.automatic')}</span>
            </button>
            <button
              type="button"
              className="option-chip"
              style={{ minBlockSize: '2rem', border: 0 }}
              aria-pressed={playbackMode === 'manual'}
              onClick={() => setPlaybackMode('manual')}
            >
              {t('sim.matchByMatch')}
            </button>
          </div>}
          {simulation.phase !== 'completed' && <PlaybackSpeedSelect speed={playbackSpeed} label="Speed"
            onChange={setPlaybackSpeed} />}
          <div className="simulation-skip-controls">
            {authoritative && <span className="skip-control-slot" ref={setSkipControlSlot} />}
            {canSkipStage && !skippingRoomPlayback &&
              <button type="button" className="btn btn-sm" disabled={busyAction}
                onClick={() => void advanceSimulation('skip_round')}>
                {simulation.season ? 'Skip matchday' : 'Skip round'}
              </button>}
            {canSkipCampaign && !skippingRoomPlayback &&
              <button type="button" className="btn btn-sm" disabled={busyAction}
                onClick={() => void advanceSimulation('skip_to_end')}>
                <FastForward size={14} aria-hidden="true" />
                <span>{simulation.season ? 'Skip to season result' : 'Skip cup'}</span>
              </button>}
            {skippingRoomPlayback && <button type="button" className="btn btn-sm" onClick={resumeRoomPlayback}>
              Show match playback
            </button>}
          </div>
        </div>
      </header>
      {skippingRoomPlayback && <p className="room-skip-status" role="status">
        Playback is skipped on your screen. Tactics decisions stay available and results appear when the room finishes.
      </p>}

      {authoritative && <MatchPlayback key={playbackKey} snapshot={simulation} playbackFinished={playbackFinished}
        speed={playbackSpeed} clock={livePlaybackClock} graphicsOpen={graphicsOpen} setGraphicsOpen={setGraphicsOpen}
        skipControlSlot={skipControlSlot}
        onSkipMatch={!busyAction ? matchId => void advanceSimulation('skip_match', matchId) : undefined} />}
      <p className="simulation-context">
        {session.formation} · {styleLabel} · {simulation.simulationPreset
          ? SIMULATION_PRESETS[simulation.simulationPreset] : session.difficulty === 'classic' ? 'Classic' : 'From Memory'}
        {!resultsVisible && simulation.phase !== 'completed' && ' · Match in progress'}
      </p>
      {simulation.phase === 'completed' && <button className="btn btn-sm" onClick={() => setView('scores')}>Scores and tables</button>}
      {simulation.championName && <p className="panel-card"><strong>Champion</strong> · {simulation.championName}</p>}

      {/* Stage Transition Card */}
      {simulation.phase === 'stage_transition' && simulation.stageTransitionSummary ? (
        <section className="surface-card" style={{ padding: '3rem 1.5rem', textAlign: 'center' }}>
          <div className="section-kicker">{simulation.stageTransitionSummary.finishedStageTitle}</div>
          <div style={{ marginBlock: '0.9rem', color: 'var(--ink-muted)', fontSize: '0.82rem' }}>
            W–D–L
          </div>
          <div
            className="font-display tabular-nums"
            style={{ fontSize: '3.8rem', fontWeight: 800, lineHeight: 0.95 }}
          >
            {simulation.record.wins}–{simulation.record.draws}–{simulation.record.losses}
          </div>
          <p style={{ marginTop: '0.85rem', color: 'var(--ink-secondary)', fontWeight: 600 }}>
            {simulation.stageTransitionSummary.nextStageTitle} ·{' '}
            {simulation.stageTransitionSummary.seedRankLabel}
          </p>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            style={{ marginTop: '1.5rem' }}
            disabled={busyAction || !canAdvance}
            onClick={() => void advanceSimulation('continue_stage')}
          >
            <span>{t('sim.continue')}</span>
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        </section>
      ) : resultsVisible && showRoundDetails && (
        <div className={authoritative ? "sim-grid authoritative-grid" : "sim-grid"}>
          {/* LEFT: Matchday Fixture + Goal Feed + Neighbors */}
          <div hidden={authoritative} style={{ display: authoritative ? 'none' : 'flex', flexDirection: 'column', gap: '1.1rem' }}>
            {match && (
              <section className="surface-card panel-card" aria-label="Current match result">
                <div className="section-kicker">{roundLabel(match.stageId, match.matchdayLabel)}</div>
                <MatchScoreboard home={{ name: session.teamName ?? 'My XI' }}
                  away={{ name: match.opponentTeamName, edition: match.opponentEdition }}
                  score={{ home: match.userGoals, away: match.opponentGoals }}
                  shootout={match.penalties && { home: match.penalties.userScore, away: match.penalties.opponentScore }}
                  completed />

                {match.penalties && (
                  <div
                    className="font-mono"
                    style={{
                      marginTop: '0.6rem',
                      fontSize: '0.78rem',
                      color: 'var(--wc-accent)',
                      fontWeight: 700,
                    }}
                  >
                    Penalties ({match.penalties.userScore}–{match.penalties.opponentScore})
                  </div>
                )}

                <div
                  className="event-feed"
                  style={{
                    borderInlineStartColor:
                      match.outcome === 'L' ? 'var(--danger)' : 'var(--success)',
                  }}
                >
                  {match.events.length === 0 ? (
                    <span style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
                      Goalless stalemate after 90 minutes.
                    </span>
                  ) : (
                    match.events.map((ev) => (
                      <div
                        key={ev.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.55rem',
                          fontSize: '0.84rem',
                          fontWeight: 700,
                          color: ev.side === 'away' ? 'var(--cta-primary)' : 'var(--ink-primary)',
                        }}
                      >
                        <span className="font-mono tabular-nums" style={{ minInlineSize: '2.1rem', color: 'var(--ink-muted)' }}>
                          {ev.minute}&apos;
                        </span>
                        <span>•</span>
                        <span style={{ textTransform: 'uppercase' }}>{ev.playerName}</span>
                        {ev.assistPlayerName && (
                          <span style={{ fontSize: '0.74rem', fontWeight: 500, color: 'var(--ink-muted)' }}>
                            (ast. {ev.assistPlayerName})
                          </span>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </section>
            )}

            {/* Matches of Table Neighbors */}
            {match && !isFinal && !isThirdPlace && match.neighborMatches.length > 0 && (
              <section className="surface-card panel-card" aria-label="Neighboring fixtures">
                <div className="section-kicker" style={{ marginBottom: '0.75rem' }}>
                  {roundLabel(match.stageId, match.matchdayLabel)} · Matches of Table Neighbours
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {match.neighborMatches.map(fixture => <MatchScoreboard key={fixture.matchId}
                    home={{ name: fixture.homeTeamName, edition: fixture.homeEdition }}
                    away={{ name: fixture.awayTeamName, edition: fixture.awayEdition }}
                    score={{ home: fixture.homeGoals, away: fixture.awayGoals }} completed compact />)}
                </div>
              </section>
            )}
          </div>

          {/* RIGHT: Standings Table OR Knockout Bracket */}
          <div className="sim-round-details">
            {roundTies.length > 0 ? (
              <section className="surface-card panel-card" aria-label="Knockout round fixtures">
                <h2 className="section-kicker knockout-round-heading">{roundTies[0].roundLabel} fixtures</h2>
                <div className="knockout-bracket-list">
                  {roundTies.map((tie) => (
                    <div key={tie.tieId} className={`knockout-tie${tie.isUserTie ? ' is-user-tie' : ''}`}>
                      <div className="knockout-tie-score">
                        <div className={tie.winnerSide === 'home' ? 'is-winner' : undefined}>
                          <strong>{tie.homeTeamName}</strong><small>{tie.homeEdition}</small>
                        </div>
                        <span className="font-mono tabular-nums knockout-score">{tie.scoreDisplay}</span>
                        <div className={tie.winnerSide === 'away' ? 'is-winner' : undefined}>
                          <strong>{tie.awayTeamName}</strong><small>{tie.awayEdition}</small>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : showStandings && (
              <section className="surface-card panel-card" aria-label="Competition standings">
                <div className="standings-heading">
                  <span className="section-kicker">{simulation.standingsTitle}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setFullTableOpen(true)}
                  >
                    <Table2 size={14} aria-hidden="true" />
                    <span>
                      {t('sim.showFullTable')} ({simulation.fullStandingsRows.length})
                    </span>
                  </button>
                </div>

                <div
                  className="table-wrapper"
                  tabIndex={0}
                  role="region"
                  aria-label={simulation.standingsTitle}
                >
                  <StandingsTable title={simulation.standingsTitle} rows={simulation.standingsRows}
                    competition={simulation.competition} layout={simulation.season ? 'league' : 'compact'} />
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {/* Bottom Sticky Action Bar */}
      {simulation.phase !== 'stage_transition' && simulation.phase !== 'completed' && (
        <div className="sim-bottom-bar">
          {resultsVisible ? <div className="sim-record">
            <span className="font-display tabular-nums" style={{ fontSize: '1.25rem', fontWeight: 800 }}>
              {userRow ? `#${userRow.rank} · ` : ''}{simulation.record.points} PTS
            </span>
            <span style={{ opacity: 0.72, fontSize: '0.82rem' }}>
              Record: {simulation.record.wins}-{simulation.record.draws}-{simulation.record.losses}
            </span>
          </div> : <span> Standings update at full time</span>}

          {canAdvance ? <button
            type="button"
            className="btn btn-primary"
            disabled={busyAction || !sharedPlaybackFinished}
            onClick={() => void advanceSimulation('next_match')}
          >
            <span>
              {simulation.season && simulation.campaignSteps.at(-1)?.status === 'current'
                ? 'View season result'
                : !simulation.season && !moreFixtures && simulation.phase === 'league_phase' && simulation.currentMatchIndex === (simulation.competition === 'ucl' ? 8 : 3)
                ? `Finish ${simulation.competition === 'ucl' ? 'League Phase' : 'Group Stage'}`
                : isFinal
                  ? 'View Final Sticker'
                  : t('sim.nextMatch')}
            </span>
            <ArrowRight size={16} aria-hidden="true" />
          </button> : playbackFinished && <span>Waiting for the host to advance</span>}
        </div>
      )}

      {resultsVisible && simulation.knockoutBracket.length > 0 &&
        <KnockoutBoard ties={simulation.knockoutBracket} />}

      <div className="campaign-progress" aria-label="Campaign progress">
        {campaignGroups(simulation).map(({ label, steps }, index) => (
          <section key={`${label}-${index}`} className="campaign-group" aria-label={label}
            style={{ flexGrow: Math.min(steps.length, 8) }}>
            <h2 className="section-kicker">{label}</h2>
            <ol>
              {steps.map(step => (
                <li key={step.index} className="campaign-step-block" data-status={step.status}
                  title={`${step.label} · ${step.status}`}
                  aria-current={step.status === 'current' ? 'step' : undefined}>
                  <span className="visually-hidden">{step.label} · {step.status}</span>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>

      {/* Full Standings Modal */}
      <AppDialog
        open={fullTableOpen && resultsVisible && showStandings}
        onClose={() => setFullTableOpen(false)}
        title={simulation.standingsTitle}
        titleId="full-standings-title"
      >
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Full standings table">
          <StandingsTable title={simulation.standingsTitle} rows={simulation.fullStandingsRows}
            competition={simulation.competition} layout="full" />
        </div>
      </AppDialog>
    </div>
  );
};
