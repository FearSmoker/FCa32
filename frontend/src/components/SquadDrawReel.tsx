import type { CSSProperties } from 'react';
import { Dices, Shield } from 'lucide-react';
import type { CompetitionCode, DrawnRollState } from '../types/game';
import { TeamBadge } from './icons/TeamBadge';

export function SquadDrawReel({ competition, draw, durationMs, onSettled }: {
  competition: CompetitionCode;
  draw?: DrawnRollState;
  durationMs: number;
  onSettled: () => void;
}) {
  const previews = draw?.previewSquads ?? [];
  const cards = draw ? [null, ...(previews.length ? previews : [null, null, null]), draw.squad, null]
    : [null, null, null, null];
  const animation = {
    '--reel-distance': cards.length - 3,
    '--reel-duration': `${durationMs}ms`,
  } as CSSProperties;

  return <div className="surface-card panel-card squad-reel" data-phase={draw ? 'reveal' : 'pending'} aria-hidden="true">
    <div className="squad-reel-heading">
      <Dices size={17} />
      <span className="section-kicker">Drawing squad</span>
    </div>
    <div className="squad-reel-window">
      <div className="squad-reel-strip" key={draw?.rollNumber ?? 'pending'} style={animation} onAnimationEnd={event => {
        if (draw && event.target === event.currentTarget) onSettled();
      }}>
        {cards.map((squad, index) => <div key={squad?.squad_id ?? index} className="squad-reel-ticket"
          data-result={squad !== null && squad.squad_id === draw?.squad.squad_id}>
          {squad ? <>
            <TeamBadge teamCode={squad.team_code} countryCode={squad.country_code} competition={competition} size={32} />
            <div className="squad-reel-identity">
              <strong className="font-display">{squad.team_name}</strong>
              <span className="font-mono">{squad.edition}</span>
            </div>
          </> : <><Shield size={23} /><span className="squad-reel-seal" /></>}
        </div>)}
      </div>
      <div className="squad-reel-target" />
    </div>
  </div>;
}
