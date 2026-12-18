import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { gameApi } from '../api';
import { roundLabel } from '../config/roundPresentation';
import type { AlbumResponse } from '../types/api';
import type { AlbumCatalogId, KnockoutTie, MatchReplay } from '../types/game';

export function KnockoutBoard({ ties, selectableTies, selectedTieId, onSelectTie }: {
  ties: KnockoutTie[]; selectableTies?: ReadonlySet<string>; selectedTieId?: string;
  onSelectTie?: (tie: KnockoutTie) => void;
}) {
  const rounds = useMemo(() => {
    const groups = new Map<KnockoutTie['roundCode'], KnockoutTie[]>();
    for (const tie of ties) {
      const round = groups.get(tie.roundCode) ?? [];
      round.push(tie);
      groups.set(tie.roundCode, round);
    }
    // Third place is a separate match and does not lead to the final.
    const thirdPlace = groups.get('THIRD');
    groups.delete('THIRD');
    if (thirdPlace) groups.set('THIRD', thirdPlace);
    return groups;
  }, [ties]);
  const bracket = useRef<HTMLDivElement>(null);
  const [connectors, setConnectors] = useState<string[]>([]);
  useLayoutEffect(() => {
    const board = bracket.current;
    if (!board) return;
    const stages = [...rounds].filter(([code]) => code !== 'THIRD');
    const nodes = new Map([...board.querySelectorAll<HTMLElement>('[data-tie-id]')]
      .map(node => [node.dataset.tieId, node]));
    const measure = () => {
      const origin = board.getBoundingClientRect();
      const paths: string[] = [];
      for (const [index, [, stage]] of stages.entries()) {
        const next = stages[index + 1]?.[1] ?? [];
        for (const tie of stage) {
          const id = tie.winnerSide === 'home' ? tie.homeId : tie.winnerSide === 'away' ? tie.awayId : undefined;
          if (!id) continue;
          const nextTie = next.find(item => item.homeId === id || item.awayId === id);
          const from = nodes.get(tie.tieId)?.getBoundingClientRect();
          const to = nodes.get(nextTie?.tieId)?.getBoundingClientRect();
          if (!from || !to) continue;
          const x1 = from.right - origin.left;
          const y1 = from.top + from.height / 2 - origin.top;
          const x2 = to.left - origin.left;
          const y2 = to.top + to.height / 2 - origin.top;
          const middle = (x1 + x2) / 2;
          paths.push(`M${x1} ${y1} H${middle} V${y2} H${x2}`);
        }
      }
      setConnectors(paths);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => observer.disconnect();
  }, [rounds]);
  if (!rounds.size) return null;
  return <section className="surface-card panel-card campaign-sheet" aria-labelledby="knockout-board-heading">
    <h2 id="knockout-board-heading" className="font-display">Knockout bracket</h2>
    <p className="bracket-hint">Swipe to see later rounds.</p>
    <div className="bracket-scroll" tabIndex={0} role="region" aria-label="Knockout rounds">
      <div className="bracket-grid" ref={bracket} style={{ inlineSize: `calc(${rounds.size} * 8.7rem + ${Math.max(0, rounds.size - 1)} * var(--bracket-gap))` }}>
      <svg className="bracket-connectors" aria-hidden="true">
        {connectors.map(path => <path key={path} d={path} />)}
      </svg>
      {[...rounds].map(([code, round]) => <section key={code} className="bracket-column">
        <h3>{roundLabel(code, round[0].roundLabel)}</h3>
        <div>{round.map(tie => {
          const score = tie.status === 'completed' ? /^(\d+)\D+(\d+)/.exec(tie.scoreDisplay) : null;
          const matchLabel = `${tie.homeTeamName} ${tie.homeEdition} vs ${tie.awayTeamName} ${tie.awayEdition}`;
          const selectable = onSelectTie && selectableTies?.has(tie.tieId) && tie.status === 'completed';
          return <article key={tie.tieId} data-tie-id={tie.tieId} data-user={tie.isUserTie}
            data-selected={selectedTieId === tie.tieId} aria-label={tie.status === 'completed' ? tie.scoreDisplay : 'Upcoming'}>
            <span className={tie.winnerSide === 'home' ? 'bracket-winner' : undefined}>{tie.homeTeamName} {tie.homeEdition}</span>
            <strong>{score?.[1] ?? '—'}</strong>
            <span className={tie.winnerSide === 'away' ? 'bracket-winner' : undefined}>{tie.awayTeamName} {tie.awayEdition}</span>
            <strong>{score?.[2] ?? '—'}{tie.scoreDisplay.endsWith('(pens)') && <small> pens</small>}</strong>
            {selectable && <button className="bracket-match-trigger" type="button" aria-label={`View match sheet: ${matchLabel}`}
              aria-pressed={selectedTieId === tie.tieId} onClick={() => onSelectTie(tie)} />}
          </article>;
        })}</div>
      </section>)}
      </div>
    </div>
  </section>;
}

export function StickerCampaignPanels({ catalog, stickerId, sessionId, champion, onOpenAlbum }: {
  catalog: AlbumCatalogId; stickerId: string; sessionId?: string; champion?: boolean; onOpenAlbum?: () => void;
}) {
  const [album, setAlbum] = useState<AlbumResponse>();
  const [journey, setJourney] = useState<MatchReplay[]>();
  const [albumError, setAlbumError] = useState(false);
  const [journeyError, setJourneyError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setAlbum(undefined);
    setJourney(undefined);
    setAlbumError(false);
    setJourneyError(false);
    void gameApi.getAlbum(catalog, signal).then(value => {
      if (!signal.aborted) setAlbum(value);
    }).catch(() => { if (!signal.aborted) setAlbumError(true); });
    if (sessionId && gameApi.getReplays) void gameApi.getReplays(sessionId, signal).then(value => {
      if (!signal.aborted) setJourney(value.rounds.flatMap(round => round.matches.filter(match =>
        match.homeId === sessionId || match.awayId === sessionId || match.isUserHome || match.isUserAway)));
    }).catch(() => { if (!signal.aborted) setJourneyError(true); });
    return () => controller.abort();
  }, [catalog, sessionId, stickerId]);

  const albumIndex = album?.entries.findIndex(entry => entry.stickerId === stickerId) ?? -1;
  const albumStart = Math.floor(Math.max(0, albumIndex) / 18) * 18;
  return <>
    <section className="surface-card panel-card campaign-sheet">
      <div className="sheet-heading"><h2 className="font-display">Sticker album</h2>
        {album && <span>{album.collectedCount} of {album.totalCount} collected</span>}</div>
      {album?.entries.length ? <ol className="sticker-mini-album">
        {album.entries.slice(albumStart, albumStart + 18).map((entry, index) => <li key={entry.teamId} data-collected={entry.collected}
          data-current={entry.stickerId === stickerId} aria-label={`${entry.teamName} · ${entry.collected ? 'collected' : 'uncollected'}`}
          title={entry.teamName}>{albumStart + index + 1}</li>)}
      </ol> : <p>{albumError ? 'Album preview unavailable' : album ? 'No stickers in this album yet' : 'Loading album…'}</p>}
      {onOpenAlbum && <button className="btn btn-sm campaign-album-link" type="button" onClick={onOpenAlbum}>Open sticker album</button>}
    </section>
    {sessionId && gameApi.getReplays && <section className="surface-card panel-card campaign-sheet">
      <h2 className="font-display">{champion ? 'Road to the title' : 'Your campaign'}</h2>
      {!journey?.length ? <p>{journeyError ? 'Match history unavailable' : journey ? 'No recorded matches' : 'Loading match history…'}</p> :
        <div className="table-scroll"><table className="campaign-journey">
          <thead><tr><th scope="col">Round</th><th scope="col">Opponent</th><th scope="col">Score</th></tr></thead>
          <tbody>{journey.map(match => {
            const home = match.homeId === sessionId || match.isUserHome;
            const p = match.penalties;
            return <tr key={match.matchId}><td>{roundLabel(match.stageId, match.roundLabel)}</td>
              <td>{home ? match.awayTeamName : match.homeTeamName} {home ? match.awayEdition : match.homeEdition}</td>
              <td>{home ? match.homeGoals : match.awayGoals}–{home ? match.awayGoals : match.homeGoals}
                {p && <small> ({home ? p.home : p.away}–{home ? p.away : p.home})</small>}</td>
            </tr>;
          })}</tbody>
        </table></div>}
    </section>}
  </>;
}
