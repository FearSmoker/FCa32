import { userFacingError } from '../api/userFacingError';
import { useEffect, useState } from 'react';
import { gameApi } from '../api';
import { useGame } from '../state/GameContext';
import { useCatalogChoices, useCatalogFilter } from '../state/useCatalogChoices';
import type { ScorersResponse } from '../types/api';

export function ScorersView() {
  const { setView } = useGame();
  const catalogs = useCatalogChoices();
  const { filter, setFilter } = useCatalogFilter();
  const [results, setResults] = useState<{ filter: typeof filter; data: ScorersResponse }>();
  const [failure, setFailure] = useState<{ filter: typeof filter; message: string }>();
  const error = failure?.filter === filter ? failure.message : '';
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void gameApi.getScorers(filter, controller.signal).then(result => {
      if (!controller.signal.aborted) setResults({ filter, data: result });
    }).catch(err => {
      if (!controller.signal.aborted) setFailure({ filter, message: userFacingError(err, 'Could not load scorers.') });
    });
    return () => controller.abort();
  }, [filter, attempt]);

  return <div className="scorers-page">
    <header>
      <h1 className="workspace-title">Top scorers</h1>
      <p>Goals and assists from your completed tournament campaigns.</p>
    </header>
    <div className="community-actions" role="group" aria-label="Scorers competition">
      {([{id: 'all' as const, name: 'All competitions'}, ...catalogs]).map(({id: code, name}) => <button type="button" key={code}
        className="option-chip" aria-pressed={filter === code} onClick={() => {
          if (filter !== code) setFilter(code);
        }}>{name}</button>)}
    </div>
    <section className="surface-card panel-card" aria-label="Scorers table">
      {error ? <div role="alert">
        <p>{error}</p>
        <button type="button" className="btn btn-sm" onClick={() => { setFailure(undefined); setAttempt(value => value + 1); }}>Retry</button>
      </div> : results?.filter !== filter ? <p role="status">Loading scorers…</p>
      : results.data.items.length === 0 ? <>
        <p>No goals recorded in completed campaigns for this filter.</p>
        <button type="button" className="btn btn-primary" onClick={() => setView('home')}>Choose a game</button>
      </> : <div className="table-scroll"><table className="scorers-table">
        <thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Goals</th>
          <th scope="col">Assists</th><th scope="col">Campaigns</th></tr></thead>
        <tbody>{results.data.items.map((player, index) => <tr key={player.id}>
          <td>{index + 1}</td><th scope="row">{player.playerName}</th>
          <td><strong>{player.goals}</strong></td><td>{player.assists}</td><td>{player.campaigns}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </div>;
}
