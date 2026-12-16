import { userFacingError } from '../api/userFacingError';
import { lazy, memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CircleX, Flag, Goal, Square, Trophy } from 'lucide-react';
import { gameApi } from '../api';
import type { MatchEventItem, MatchReplay, SimulationSnapshot } from '../types/game';
import { PLAYSTYLES } from '../config/tactics';
import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../config/playback';
import type { LivePlaybackClock } from '../state/playbackClock';
import { isFinalStage, roundLabel } from '../config/roundPresentation';
import { AppDialog } from './overlays/AppDialog';
import { PlaybackSpeedSelect } from './PlaybackSpeedSelect';
import { MatchScoreboard } from './MatchScoreboard';
import type { FriendlyPitchTactics, PitchClock } from './GraphicalMatch';

const GraphicalMatch = lazy(() => import('./GraphicalMatch').catch(() => ({
  default: () => <p role="status">The graphical pitch could not load. The score and match timeline are available below.</p>,
})));

const goals = new Set(['goal', 'penalty_goal', 'own_goal']);
const playstyleLabels = new Map<string, string>(Object.values(PLAYSTYLES).flat().map(([id, name]) => [id, name]));
const eventLabels: Record<Exclude<MatchEventItem['type'], 'shootout'>, string> = {
  goal: 'Goal', penalty_goal: 'Penalty scored', penalty_missed: 'Penalty missed', own_goal: 'Own goal',
  yellow_card: 'Yellow card', red_card: 'Red card', save: 'Save', foul: 'Foul',
};

const eventLabel = (event: MatchEventItem) => event.type === 'shootout'
  ? event.scored ? 'Shootout penalty scored' : 'Shootout penalty missed'
  : event.type === 'red_card' && event.secondYellow ? 'Second yellow · Red card' : eventLabels[event.type];

function momentTone(event: MatchEventItem) {
  if (event.type === 'red_card') return 'red';
  if (event.type === 'yellow_card' || event.type === 'foul') return 'yellow';
  if (event.type === 'penalty_missed' || (event.type === 'shootout' && !event.scored)) return 'miss';
  return 'goal';
}

const MatchTimeline = memo(function MatchTimeline({ events, ended, homeCode, awayCode }: {
  events: MatchEventItem[]; ended: boolean; homeCode: string; awayCode: string;
}) {
  return <div className="event-feed" aria-label="Match timeline">
    {events.length === 0 && <span>{ended ? 'No recorded events' : 'Waiting for the first event'}</span>}
    {events.map(event => (
      <div key={event.id} className="match-event">
        <span className="font-mono">{event.type === 'shootout' ? 'PEN' : `${event.minute}′`}</span>
        <span>{eventLabel(event)}{event.playerName ? ` · ${event.playerName}` : ''}
          {event.assistPlayerName && <small> · Assist {event.assistPlayerName}</small>}</span>
        <small>{event.side === 'home' ? homeCode : awayCode}</small>
      </div>
    ))}
  </div>;
});

export function MatchClock({ match, liveClock, skipPlayback, initialProgress = 0, playbackMs, finalLabel = 'Full time',
  onPlaybackEnd, graphicsOpen, setGraphicsOpen, friendlyTactics, hideRatings = false }: {
  match: MatchReplay; liveClock?: LivePlaybackClock | null; skipPlayback?: boolean; initialProgress?: number;
  playbackMs: number; finalLabel?: string;
  onPlaybackEnd?: () => void;
  graphicsOpen?: boolean;
  setGraphicsOpen?: (open: boolean) => void;
  friendlyTactics?: FriendlyPitchTactics;
  hideRatings?: boolean;
}) {
  const start = skipPlayback ? playbackMs : initialProgress * playbackMs;
  const [elapsed, setElapsed] = useState(() => liveClock && !skipPlayback ? performance.now() - liveClock.origin : start);
  const clock = useRef<{ origin: number; duration: number; initialProgress: number; settled: boolean; lastMinute: number } | null>(null);
  const presentedMinute = useRef(0);
  const pitchId = useId();
  const events = useMemo(() => [...match.events, ...(match.pitch?.fouls ?? [])].sort((a, b) => a.minute - b.minute),
    [match.events, match.pitch?.fouls]);
  const finalTick = Math.max(match.duration, events.at(-1)?.minute ?? 0);
  useLayoutEffect(() => {
    const now = performance.now();
    const previous = clock.current;
    // Replays own this clock. Live matches share a local clock with the tournament controls.
    let time = liveClock && !skipPlayback ? now - liveClock.origin : start;
    if (!liveClock && !skipPlayback && previous?.initialProgress === initialProgress) {
      const elapsed = now - previous.origin;
      time = elapsed < previous.duration ? (elapsed / previous.duration) * playbackMs
        : playbackMs + elapsed - previous.duration;
    }
    const origin = now - time;
    clock.current = { origin, duration: playbackMs, initialProgress, settled: start >= playbackMs, lastMinute: finalTick };
    setElapsed(time);
    if (start >= playbackMs || time >= playbackMs + 700) return;
    const timer = window.setInterval(() => {
      const time = performance.now() - origin;
      setElapsed(time);
      if (time >= playbackMs + 700) window.clearInterval(timer);
    }, 60);
    return () => window.clearInterval(timer);
  }, [finalTick, liveClock, skipPlayback, initialProgress, playbackMs, start]);
  const getPitchClock: PitchClock = useCallback(() => {
    const active = clock.current;
    if (!active) return { minute: 0, settled: true, durationMs: 12000 };
    const time = performance.now() - active.origin;
    const settled = active.settled || time >= active.duration + 650;
    const liveMinute = Math.max(0, active.lastMinute * time / active.duration);
    const minute = settled ? active.lastMinute : Math.min(liveMinute, presentedMinute.current);
    return { minute, settled,
      durationMs: active.duration };
  }, []);
  const ended = elapsed >= playbackMs;
  useEffect(() => {
    const current = clock.current;
    if (ended && current && performance.now() - current.origin >= current.duration) onPlaybackEnd?.();
  }, [ended, onPlaybackEnd]);
  const playedMinutes = Math.max(0, Math.min(finalTick, finalTick * elapsed / playbackMs));
  const minute = Math.floor(playedMinutes);
  const firstHidden = elapsed < 0 ? 0 : events.findIndex(event => event.minute > minute);
  const nextMinute = firstHidden < 0 ? undefined : events[firstHidden]?.minute;
  useLayoutEffect(() => {
    // Only gate the pitch on actual pending events. Stopping it at every
    // minute boundary causes visible stutter between scoreboard ticks.
    presentedMinute.current = ended || nextMinute === undefined ? Infinity : Math.max(0, nextMinute - .001);
    const current = clock.current;
    if (!graphicsOpen || !current || ended || nextMinute === undefined || !finalTick) return;
    // Consecutive shootout kicks can be closer than the normal 60 ms tick.
    // Wake the scoreboard for the next event, without starting a second clock.
    const due = current.origin + nextMinute * current.duration / finalTick;
    const timer = window.setTimeout(() => setElapsed(performance.now() - current.origin),
      Math.max(0, Math.ceil(due - performance.now())));
    return () => window.clearTimeout(timer);
  }, [ended, nextMinute, graphicsOpen, finalTick, playbackMs, liveClock, start]);
  const visibleCount = ended || firstHidden < 0 ? events.length : firstHidden;
  const feed = useMemo(() => events.slice(0, visibleCount), [events, visibleCount]);
  const score = { home: 0, away: 0 };
  const shootout = { home: 0, away: 0 };
  let event: MatchEventItem | undefined;
  for (const item of feed) {
    const isGoal = goals.has(item.type);
    if (isGoal) score[item.side]++;
    if (item.type === 'shootout' && item.scored) shootout[item.side]++;
    if (ended || item.type === 'save') continue;
    const beginsAt = item.minute * playbackMs / Math.max(1, finalTick);
    if (beginsAt < Math.max(0, start) || elapsed - beginsAt >= Math.min(1500, playbackMs / 6)) continue;
    if (!event || item.minute > event.minute || isGoal) event = item;
  }
  if (ended) {
    score.home = match.homeGoals;
    score.away = match.awayGoals;
  }

  const showResult = ended && start < playbackMs && elapsed - playbackMs < 700 && finalLabel === 'Full time';
  const shootoutScore = match.penalties && (minute > match.duration || ended) ? (ended ? match.penalties : shootout) : undefined;
  const result = match.penalties ?? (match.aggregate?.leg === 2 ? match.aggregate : score);
  const winner = result.home === result.away ? '' : result.home > result.away ? match.homeTeamName : match.awayTeamName;
  const tone = event ? momentTone(event) : 'result';
  const ResultIcon = isFinalStage(match.stageId) && winner ? Trophy : Flag;
  const MomentIcon = tone === 'goal' ? Goal : tone === 'miss' ? CircleX : tone === 'result' ? ResultIcon : Square;
  const headline = event ? eventLabel(event) : winner ? `${winner} win` : 'Match drawn';
  const detail = event ? event.playerName || (event.side === 'home' ? match.homeTeamName : match.awayTeamName)
    : match.penalties ? 'On penalties' : match.aggregate?.leg === 2 ? 'On aggregate' : '';
  const scoreChanged = !!event && goals.has(event.type);
  const metrics = [
    ['Shots', match.metrics.home.chances, match.metrics.away.chances],
    ['Shots on target', match.metrics.home.shotsOnTarget, match.metrics.away.shotsOnTarget],
    ['Expected goals', match.metrics.home.expectedGoals, match.metrics.away.expectedGoals],
    ['Possession', `${match.metrics.home.possession}%`, `${match.metrics.away.possession}%`],
    ...(hideRatings ? [] : [['OVR', match.metrics.home.ovr, match.metrics.away.ovr]]),
    ['Chemistry', match.metrics.home.chemistry, match.metrics.away.chemistry],
    ['Playstyle fit', match.metrics.home.fit, match.metrics.away.fit],
  ];
  return <>
    <div className="match-clock">{ended ? finalLabel : elapsed < 0 ? 'Kickoff shortly'
      : minute > match.duration ? 'Shootout' : `${Math.min(minute, match.duration)}′`}</div>
    <MatchScoreboard home={{ name: match.homeTeamName, edition: match.homeEdition }}
      away={{ name: match.awayTeamName, edition: match.awayEdition }} score={score} shootout={shootoutScore}
      completed={ended && finalLabel === 'Full time'} scoreChanged={scoreChanged} />
    {setGraphicsOpen && <div className="graphical-match-controls">
      <button type="button" className="btn btn-sm" aria-expanded={Boolean(graphicsOpen)} aria-controls={pitchId}
        onClick={() => setGraphicsOpen(!graphicsOpen)}>
        {graphicsOpen ? 'Hide graphical view' : 'View graphical UI'}
      </button>
    </div>}
    <div id={pitchId} hidden={!graphicsOpen}>
      {graphicsOpen && <Suspense fallback={<p role="status">Loading the graphical pitch…</p>}>
        <GraphicalMatch match={match} events={events} clock={getPitchClock} eventLabel={eventLabel} friendlyTactics={friendlyTactics} />
      </Suspense>}
    </div>
    {shootoutScore && <div className="match-clock">
      Penalties {shootoutScore.home}–{shootoutScore.away}
    </div>}
    {ended && match.aggregate && <div className="match-clock">
      Aggregate {match.aggregate.home}–{match.aggregate.away}
      {match.aggregate.leg === 2 && winner && <> · {winner} advance</>}
    </div>}
    {start < playbackMs && <div className="match-moment-slot" role="status" aria-atomic="true">
      {(event || showResult) && <div className="match-moment" data-tone={tone} key={event ? event.id : 'result'}>
        <MomentIcon className="match-moment-icon" size={16} aria-hidden="true" />
        <span><strong>{headline}</strong>{detail && <small>{detail}</small>}</span>
      </div>}
    </div>}
    <MatchTimeline events={feed} ended={ended} homeCode={match.homeTeamCode} awayCode={match.awayTeamCode} />
    {ended && <details className="match-metrics"><summary>Match metrics and tactics</summary>
      <div className="match-comparison match-tactics">
        <span>{[match.homeTactics?.formation, playstyleLabels.get(match.metrics.home.playstyle)].filter(Boolean).join(' · ')}</span>
        <small>vs</small>
        <span>{[match.awayTactics?.formation, playstyleLabels.get(match.metrics.away.playstyle)].filter(Boolean).join(' · ')}</span>
      </div>
      {metrics.map(([label, home, away]) => <div className="match-comparison match-metric" key={label}><b>{home}</b><span>{label}</span><b>{away}</b></div>)}
    </details>}
  </>;
}

export function MatchPlayback({ snapshot, onSkipMatch, playbackFinished, speed, clock, graphicsOpen, setGraphicsOpen }: {
  snapshot: SimulationSnapshot;
  onSkipMatch?: (matchId: string) => void;
  playbackFinished: boolean;
  speed: PlaybackSpeed;
  clock: LivePlaybackClock | null;
  graphicsOpen: boolean;
  setGraphicsOpen: (open: boolean) => void;
}) {
  const [selected, setSelected] = useState('');
  const [history, setHistory] = useState<Array<{ label: string; matches: MatchReplay[] }> | null>(null);
  const [replay, setReplay] = useState<{ match: MatchReplay; turn: number } | null>(null);
  const [replaySpeed, setReplaySpeed] = useState<PlaybackSpeed>();
  const [failure, setFailure] = useState('');
  const [loadingReplays, setLoadingReplays] = useState(false);
  const playbackMs = clock?.durationMs ?? PLAYBACK_SPEEDS[speed].durationMs;
  const localSpeed = replaySpeed ?? speed;
  const matches = snapshot.roundMatches ?? [];
  const active = matches.find(m => m.matchId === selected) ??
    matches.find(m => m.matchId === (snapshot.playbackMatchId ?? snapshot.currentMatch?.matchId)) ?? matches[0];
  const showing = replay?.match ?? active;
  const finished = active && (snapshot.skippedMatchIds?.includes(active.matchId) ||
    snapshot.finishedPlaybackMatchIds?.includes(active.matchId));

  function startReplay(match: MatchReplay) {
    setReplaySpeed(previous => previous ?? speed);
    setReplay(previous => ({ match, turn: (previous?.turn ?? 0) + 1 }));
  }

  async function loadReplays() {
    if (!gameApi.getReplays || loadingReplays) return;
    setFailure('');
    setLoadingReplays(true);
    try { setHistory((await gameApi.getReplays(snapshot.sessionId)).rounds); }
    catch (err) { setFailure(userFacingError(err, 'Could not load replays.')); }
    finally { setLoadingReplays(false); }
  }

  return <section className="surface-card panel-card match-playback" aria-label="Shared match playback">
    <div className="room-input-row match-playback-controls">
      {matches.length > 0 && <label>Match<select aria-label="Match" value={active?.matchId ?? ''} onChange={e => {
        setReplay(null);
        setSelected(e.target.value);
      }}>
        {matches.map(match => <option key={match.matchId} value={match.matchId}>{match.homeTeamName} vs {match.awayTeamName}</option>)}
      </select></label>}
      {active && !replay && !finished && !playbackFinished && onSkipMatch &&
        <button type="button" className="btn btn-sm" onClick={() => onSkipMatch(active.matchId)}>Skip match</button>}
      <button className="btn btn-sm" disabled={loadingReplays} onClick={() => void loadReplays()}>
        {loadingReplays ? 'Loading replays…' : 'Browse replays'}
      </button>
      {showing && <button className="btn btn-sm" onClick={() => startReplay(showing)}>Replay match</button>}
      {replay && <button className="btn btn-sm" onClick={() => setReplay(null)}>Back to live</button>}
    </div>
    {replay && <PlaybackSpeedSelect label="Replay speed" speed={localSpeed} onChange={setReplaySpeed} />}
    {failure && <p role="alert">{failure}</p>}
    <AppDialog open={history !== null} onClose={() => setHistory(null)} title="Match replays" titleId="match-replays-title">
      <div className="replay-groups">
        {history?.length === 0 && <p>No replays available yet.</p>}
        {history?.map(({ label, matches: round }) => <section key={round[0]?.matchId ?? label}>
          <h2 className="section-kicker">{roundLabel(round[0]?.stageId, label)}</h2>
          {round.map(match => <button className="replay-fixture" key={match.matchId} type="button" onClick={() => {
            startReplay(match);
            setHistory(null);
          }}>
            <span>{match.homeTeamName}</span><small>vs</small><span>{match.awayTeamName}</span>
          </button>)}
        </section>)}
      </div>
    </AppDialog>
    {replay && <div className="section-kicker replay-round">{roundLabel(replay.match.stageId, replay.match.roundLabel)}</div>}
    {showing && <MatchClock key={replay ? `${showing.matchId}-replay-${replay.turn}` : showing.matchId}
      match={showing} liveClock={replay ? undefined : clock} skipPlayback={!replay && Boolean(finished)}
      graphicsOpen={graphicsOpen} setGraphicsOpen={setGraphicsOpen}
      playbackMs={replay ? PLAYBACK_SPEEDS[localSpeed].durationMs : playbackMs} />}
  </section>;
}
