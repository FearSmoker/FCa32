import { Dices } from 'lucide-react';
import { isBackendConfigured } from '../api';
import { COMPETITION_TABS } from '../config/brand';
import { useGame } from '../state/GameContext';

export function CompetitionTickets() {
  const { competitionTab, setCompetitionTab, view, setView } = useGame();
  return <div className="competition-tickets" role="group" aria-label="Competition">
    {COMPETITION_TABS.filter(([id]) => isBackendConfigured || (id !== 'euro' && id !== 'copa')).map(([id, label]) =>
      <button key={id} type="button" className="competition-ticket" aria-label={label} data-comp={id} aria-pressed={competitionTab === id}
        onClick={() => {
          setCompetitionTab(id);
          if (view === 'league-setup' && id !== 'leagues') setView('home');
        }}><span>{label}</span><span className="ticket-short" aria-hidden="true">
          {({ worldcup: 'World Cup', ucl: 'UCL', euro: 'EURO', copa: 'Copa', leagues: 'Leagues' })[id]}
        </span></button>)}
  </div>;
}

export function RollControl({ onClick, label = 'Roll and play', subtitle = 'and play', rolling = false, disabled = false, className = '' }: {
  onClick: () => void;
  label?: string;
  subtitle?: string;
  rolling?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return <button type="button" className={`roll-control ${className}`} aria-label={label}
    disabled={disabled} aria-busy={rolling || undefined} onClick={onClick}>
    <Dices size={17} aria-hidden="true" />
    <strong>{rolling ? 'Rolling' : 'Roll'}</strong>
    <small>{rolling ? 'draw a squad' : subtitle}</small>
  </button>;
}

export function SquadProgress({ filled, label }: { filled: number; label: string }) {
  return <>
    <span className="squad-progress-count">{filled}<small>/11</small></span>
    <span className="squad-progress-content">
      <strong>{label}</strong>
      <span className="squad-progress-blocks" aria-hidden="true">
        {Array.from({ length: 11 }, (_, index) => <i key={index} data-filled={index < filled} />)}
      </span>
    </span>
  </>;
}
