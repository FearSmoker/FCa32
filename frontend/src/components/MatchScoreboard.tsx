import { Crown } from 'lucide-react';
import { matchResult, type MatchResult, type MatchScore } from '../config/matchResult';

type Team = { name: string; edition?: string };

function TeamResult({ value }: { value: MatchResult }) {
  return <span className="match-team-result" data-result={value}>
    {value === 'win' && <Crown size={14} aria-hidden="true" />}
    {{ win: 'Win', loss: 'Loss', draw: 'Draw' }[value]}
  </span>;
}

export function MatchScoreboard({ home, away, score, shootout, completed = false, scoreChanged = false, compact = false, split = false }: {
  home: Team;
  away: Team;
  score: MatchScore;
  shootout?: MatchScore;
  completed?: boolean;
  scoreChanged?: boolean;
  compact?: boolean;
  split?: boolean;
}) {
  const result = completed ? matchResult(score, shootout) : undefined;
  return <div className="match-scoreboard" data-compact={compact} data-split={split} data-shootout={Boolean(shootout)}>
    <div className="match-scoreboard-team">
      <strong>{home.name}</strong>{home.edition && <small>{home.edition}</small>}
      {result && <TeamResult value={result.home} />}
    </div>
    <div className="match-scoreboard-total">
      <b className="font-mono tabular-nums">
        <span key={`${score.home}-${score.away}`} className={scoreChanged ? 'match-score-change' : undefined}>
          {split ? <><i>{score.home}</i><span className="visually-hidden">–</span><i>{score.away}</i></> : `${score.home}–${score.away}`}
        </span>
      </b>
      {shootout && <span className="match-scoreboard-penalties font-mono tabular-nums"
        aria-label={`Shootout ${shootout.home} to ${shootout.away}`}>({shootout.home}–{shootout.away})</span>}
    </div>
    <div className="match-scoreboard-team">
      <strong>{away.name}</strong>{away.edition && <small>{away.edition}</small>}
      {result && <TeamResult value={result.away} />}
    </div>
  </div>;
}
