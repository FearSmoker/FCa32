import { useEffect, useMemo, useRef, useState } from 'react';
import { gameApi } from '../api';
import { userFacingError } from '../api/userFacingError';
import { KnockoutBoard } from '../components/CampaignSheet';
import { MatchScoreboard } from '../components/MatchScoreboard';
import { StandingsTable } from '../components/StandingsTable';
import { COMPETITIONS_META } from '../config/brand';
import { roundLabel } from '../config/roundPresentation';
import { useGame } from '../state/GameContext';
import type { MatchReplay } from '../types/game';

const goalTypes = new Set(['goal', 'penalty_goal', 'own_goal']);

function MatchSheet({ match, sessionId }: { match: MatchReplay; sessionId: string }) {
  const team = (side: 'home' | 'away') => side === 'home'
    ? { name: match.homeTeamName, edition: match.homeEdition }
    : { name: match.awayTeamName, edition: match.awayEdition };
  const flip = (Boolean(match.isUserAway) || match.awayId === sessionId) && !match.isUserHome;
  const firstSide = flip ? 'away' : 'home';
  const secondSide = flip ? 'home' : 'away';
  const home = match.metrics[firstSide], away = match.metrics[secondSide];
  const count = (side: 'home' | 'away', type: string) =>
    (type === 'foul' ? match.pitch?.fouls : match.events)?.filter(event => event.side === side && event.type === type).length ?? 0;
  const stats = [
    ['Possession', `${home.possession}%`, `${away.possession}%`],
    ['Shots', home.chances, away.chances], ['Shots on target', home.shotsOnTarget, away.shotsOnTarget],
    ['Expected goals', home.expectedGoals, away.expectedGoals], ['Overall', home.ovr, away.ovr],
    ['Chemistry', home.chemistry, away.chemistry], ['Fouls', count(firstSide, 'foul'), count(secondSide, 'foul')],
    ['Yellow cards', count(firstSide, 'yellow_card'), count(secondSide, 'yellow_card')],
  ];
  return <div className="scores-pair">
    <section className="surface-card panel-card match-sheet">
      <h2 className="font-display">Match sheet · {roundLabel(match.stageId, match.roundLabel)}</h2>
      <MatchScoreboard home={team(firstSide)} away={team(secondSide)}
        score={{ home: flip ? match.awayGoals : match.homeGoals, away: flip ? match.homeGoals : match.awayGoals }}
        shootout={match.penalties && (flip ? { home: match.penalties.away, away: match.penalties.home } : match.penalties)} completed />
      <div className="match-sheet-goals">
        {([firstSide, secondSide] as const).map(side => {
          const goals = match.events.filter(event => event.side === side && goalTypes.has(event.type));
          return <ul key={side} aria-label={`${team(side).name} goals`}>
            {goals.length === 0 && <li>No goals</li>}
            {goals.map(event => <li key={event.id}>
              {event.playerName} {event.minute}′{event.type === 'own_goal' ? ' (own goal)' : event.type === 'penalty_goal' ? ' (penalty)' : ''}
              {event.assistPlayerName && <small> · Assist {event.assistPlayerName}</small>}
            </li>)}
          </ul>;
        })}
      </div>
      {match.penalties && <div className="match-sheet-penalties" aria-label="Penalty shootout">
        {([firstSide, secondSide] as const).map(side => <div key={side}><strong>{team(side).name}</strong>
          {match.events.filter(event => event.side === side && event.type === 'shootout').map(event =>
            <span key={event.id} data-scored={event.scored} title={event.playerName}
              aria-label={`${event.playerName}: ${event.scored ? 'scored' : 'missed'}`}>
              {event.scored ? '✓' : '×'}
            </span>)}
        </div>)}
      </div>}
    </section>
    <section className="surface-card panel-card">
      <h2 className="font-display">Match stats</h2>
      <table className="standings-table match-sheet-stats">
        <thead><tr><th scope="col">{team(firstSide).name}</th><th scope="col">Stat</th><th scope="col">{team(secondSide).name}</th></tr></thead>
        <tbody>{stats.map(([label, left, right]) => <tr key={label}><td>{left}</td><th scope="row">{label}</th><td>{right}</td></tr>)}</tbody>
      </table>
    </section>
  </div>;
}

export function ScoresView() {
  const { simulation, sticker, setView } = useGame();
  const id = simulation?.sessionId;
  const season = simulation?.season;
  const [filter, setFilter] = useState<'summary' | 'knockouts' | 'scorers' | 'matches'>('summary');
  const [result, setResult] = useState<{ id: string; matches: MatchReplay[] }>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [matchId, setMatchId] = useState('');
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!id || !gameApi.getReplays || simulation.phase !== 'completed') return;
    const controller = new AbortController();
    void gameApi.getReplays(id, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ id, matches: data.rounds.flatMap(round => round.matches) });
    }).catch(err => {
      if (!controller.signal.aborted) setError(userFacingError(err, 'Could not load match results.'));
    });
    return () => controller.abort();
  }, [id, simulation?.phase, retry]);

  const matches = result?.id === id ? result?.matches : undefined;
  const userMatches = useMemo(() => matches?.filter(match =>
    match.homeId === id || match.awayId === id || match.isUserHome || match.isUserAway) ?? [], [matches, id]);
  const selected = matches?.find(match => match.matchId === matchId) ?? userMatches.at(-1) ?? matches?.at(-1);
  const ties = simulation?.knockoutBracket;
  const tieMatches = useMemo(() => {
    const byTie = new Map<string, MatchReplay>();
    const latestFirst = [...matches ?? []].reverse();
    for (const tie of ties ?? []) {
      // Prefer the deciding leg when the tie was played over two fixtures.
      const match = latestFirst.find(item => item.matchId === tie.tieId || item.matchId.startsWith(tie.tieId + '-'));
      if (match) byTie.set(tie.tieId, match);
    }
    return byTie;
  }, [matches, ties]);
  const selectedTieId = [...tieMatches].find(([,match]) => match.matchId === selected?.matchId)?.[0];
  if (!simulation || simulation.phase !== 'completed') return <section className="surface-card panel-card">
    <h1 className="font-display">Scores and tables</h1>
    <p>Complete a campaign to view your scores and tables.</p>
    <button type="button" className="btn" onClick={() => setView('draft')}>Draft Arena</button>
  </section>;

  const title = season?.name ?? COMPETITIONS_META[simulation.competition].shortName;
  const scorers = [...sticker?.lineup ?? []].filter(player => player.tournamentGoals || player.tournamentAssists)
    .sort((a, b) => b.tournamentGoals - a.tournamentGoals || b.tournamentAssists - a.tournamentAssists);
  return <div className="scores-view">
    <header className="scores-heading">
      <div><h1 className="workspace-title">Scores and tables</h1><p>{title} {season?.edition ?? 'campaign'}</p></div>
      <div className="scores-filters" role="group" aria-label="Campaign results">
        {([
          ['summary', season || simulation.competition === 'ucl' ? 'Table' : 'Group'],
          ['knockouts', 'Knockouts'], ['scorers', 'Scorers'], ['matches', 'All matches'],
        ] as const).filter(([key]) => key !== 'knockouts' || simulation.knockoutBracket.length).map(([key, label]) =>
          <button type="button" className="option-chip" key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>{label}</button>)}
      </div>
    </header>
    {(filter === 'summary' || filter === 'scorers') && <div className={filter === 'summary' ? 'scores-pair' : undefined}>
      {filter === 'summary' && <section className="surface-card panel-card">
        <h2 className="font-display">{simulation.standingsTitle}</h2>
        {simulation.standingsRows.length ? <div className="table-wrapper" tabIndex={0} aria-label={simulation.standingsTitle}>
          <StandingsTable title={simulation.standingsTitle} rows={simulation.standingsRows} competition={simulation.competition} layout="full" />
        </div> : <p>This campaign began in the knockouts.</p>}
      </section>}
      <section className="surface-card panel-card">
        <h2 className="font-display">Top scorers</h2>
        {scorers.length ? <div className="table-scroll"><table className="standings-table">
          <thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Goals</th><th scope="col">Assists</th></tr></thead>
          <tbody>{scorers.slice(0, filter === 'summary' ? 5 : undefined).map((player, index) =>
            <tr key={player.slotIndex} className={index === 0 ? 'is-user-row' : undefined}>
              <td>{index + 1}</td><th scope="row">{player.card.player_name}</th><td>{player.tournamentGoals}</td><td>{player.tournamentAssists}</td>
            </tr>)}</tbody>
        </table></div> : <p>No goals or assists recorded for your XI.</p>}
      </section>
    </div>}
    {(filter === 'summary' || filter === 'knockouts') && <KnockoutBoard ties={simulation.knockoutBracket}
      selectableTies={new Set(tieMatches.keys())} selectedTieId={selectedTieId} onSelectTie={tie => {
        const match = tieMatches.get(tie.tieId);
        if (!match) return;
        setMatchId(match.matchId);
        requestAnimationFrame(() => {
          sheet.current?.focus({ preventScroll: true });
          sheet.current?.scrollIntoView({ block: 'nearest' });
        });
      }} />}
    {(filter === 'summary' || filter === 'matches' || (filter === 'knockouts' && matchId)) && <div ref={sheet} className="scores-match-detail"
      role="region" aria-label="Selected match details" tabIndex={-1}>
      {filter === 'matches' && matches?.length ? <section className="surface-card panel-card scores-match-picker">
        <div className="sheet-heading">
          <h2 className="font-display">All matches</h2>
          <label className="scores-fixture"><span className="visually-hidden">Match</span>
            <select aria-label="Campaign match" value={selected?.matchId} onChange={event => setMatchId(event.target.value)}>
              {matches.map(match => <option key={match.matchId} value={match.matchId}>{match.roundLabel} · {match.homeTeamName} vs {match.awayTeamName}</option>)}
            </select>
          </label>
        </div>
        {userMatches.length > 0 && <div className="scores-fixture-list" aria-label="Your campaign matches">
          {userMatches.map(match => <button key={match.matchId} type="button" className="scores-fixture-row"
            aria-pressed={selected?.matchId === match.matchId} onClick={() => setMatchId(match.matchId)}>
            <small>{roundLabel(match.stageId, match.roundLabel)}</small>
            <span>{match.homeTeamName} vs {match.awayTeamName}</span>
            <strong>{match.homeGoals}–{match.awayGoals}</strong>
          </button>)}
        </div>}
      </section> : null}
      {selected ? <MatchSheet match={selected} sessionId={simulation.sessionId} /> : error ? <div role="alert">{error} <button type="button" className="btn btn-sm"
        onClick={() => { setError(''); setRetry(value => value + 1); }}>Retry</button></div>
        : <p role="status">{matches ? 'No match sheets available.' : 'Loading match sheet…'}</p>}
    </div>}
    <div className="hero-cta-row">
      <button type="button" className="btn btn-sm" onClick={() => setView('sticker')}>Your sticker</button>
      <button type="button" className="btn btn-sm" onClick={() => setView('simulation')}>Watch replays</button>
    </div>
  </div>;
}
