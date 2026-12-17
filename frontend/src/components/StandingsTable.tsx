import { TeamBadge } from './icons/TeamBadge';
import type { CompetitionCode, StandingRow } from '../types/game';

export function StandingsTable({ title, rows, competition, layout }: {
  title: string;
  rows: StandingRow[];
  competition: CompetitionCode;
  layout: 'compact' | 'league' | 'full';
}) {
  const detailed = layout !== 'compact';
  const showGroup = new Set(rows.map(row => row.group)).size > 1;
  const goals = layout === 'full' && rows.every(row => row.gf !== undefined);
  return (
    <table className="standings-table" data-layout={layout}>
      <caption className="visually-hidden">{title}</caption>
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Team</th>
          <th scope="col">P</th>
          {detailed && ['W', 'D', 'L'].map(column => (
            <th key={column} scope="col" className="standings-record-column">{column}</th>
          ))}
          {goals && <><th scope="col">GF</th><th scope="col">GA</th></>}
          <th scope="col">GD</th>
          <th scope="col">PTS</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.squadId} className={row.isUserTeam ? 'is-user-row' : undefined}>
            <td className="font-mono tabular-nums">{showGroup ? row.group : null}{row.rank}</td>
            <td>
              {detailed ? (row.isUserTeam || !row.edition ? row.teamName : `${row.teamName} ${row.edition}`) : (
                <div className="standings-team">
                  <TeamBadge teamCode={row.teamCode} countryCode={row.countryCode} competition={competition} size={18} />
                  <span>{row.isUserTeam ? row.teamName : `${row.teamCode} ${row.edition}`}</span>
                </div>
              )}
            </td>
            <td className="font-mono tabular-nums">{row.played}</td>
            {detailed && <>
              <td className="font-mono tabular-nums standings-record-column">{row.won}</td>
              <td className="font-mono tabular-nums standings-record-column">{row.drawn}</td>
              <td className="font-mono tabular-nums standings-record-column">{row.lost}</td>
            </>}
            {goals && <><td>{row.gf}</td><td>{row.gf! - row.goalDifference}</td></>}
            <td className="font-mono tabular-nums">
              {row.goalDifference >= 0 ? `+${row.goalDifference}` : row.goalDifference}
            </td>
            <td className="font-mono tabular-nums standings-points">{row.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
