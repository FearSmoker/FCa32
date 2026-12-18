import { Dice3 } from 'lucide-react';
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
    disabled={disabled || rolling} aria-busy={rolling || undefined} onClick={onClick}>
    <Dice3 size={20} aria-hidden="true" />
    <strong>{rolling ? 'Rolling' : 'Roll'}</strong>
    <small>{rolling ? 'drawing a squad' : subtitle}</small>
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

export function FreeModeIcon({ size = 24 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="3" width="19" height="18" rx="3" />
    <path d="m7 7 3.2 3.2m0-3.2L7 10.2m1.8 5.1c3 .8 5.2-1.3 6.4-5" />
    <circle cx="16.2" cy="15.7" r="1.85" />
  </svg>;
}
