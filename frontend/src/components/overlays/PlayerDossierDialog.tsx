import { isCupCompetition } from '../../config/brand';
import { Award, Flag } from 'lucide-react';
import { useGame } from '../../state/GameContext';
import { usePlayerBadge } from '../../data/usePlayerBadge';
import { PlayerPositions } from '../PlayerPositions';
import { TeamBadge } from '../icons/TeamBadge';
import { AppDialog } from './AppDialog';
import type { DraftCard } from '../../types/game';

const catalogLabels: Record<DraftCard['competition'], string> = {
  worldcup: 'World Cup', ucl: 'Champions League', euro: 'EURO', copa: 'Copa América', 'premier-league': 'Premier League',
  'la-liga': 'La Liga', 'ligue-1': 'Ligue 1', bundesliga: 'Bundesliga', 'serie-a': 'Serie A',
};

export function PlayerDossierDialog() {
  const { inspectedCard, setInspectedCard, setDisputeTargetCard, draftForCompetition, view } = useGame();
  const card = view === 'draft' && draftForCompetition?.difficulty === 'from_memory' ? null : inspectedCard;
  const badge = usePlayerBadge(card);
  const close = () => setInspectedCard(null);

  return (
    <AppDialog open={Boolean(card)} onClose={close} title={card?.player_name ?? 'Player Dossier'}
      titleId="player-dossier-title" maxWidth="560px" footer={card && <>
        <button type="button" className="btn btn-sm" onClick={() => {
          close();
          setDisputeTargetCard(card);
        }}>
          <Flag size={14} aria-hidden="true" />
          <span>Dispute Card Strength</span>
        </button>
        <button type="button" className="btn btn-dark btn-sm" onClick={close}>Close</button>
      </>}>
      {card && <div className="dossier-content">
        <div className={`dossier-summary${card.legend ? ' legend-card' : ''}`}>
          <div className="dossier-identity">
            <TeamBadge teamCode={card.team_code} countryCode={card.nationality_code}
              competition={isCupCompetition(card.competition) ? card.competition : 'ucl'} size={32} />
            <div className="dossier-team">
              <strong>{card.team_name} · {card.edition}</strong>
              <div className="dossier-meta">
                <PlayerPositions card={card} />
                {card.competition === 'copa' && card.position_is_estimated && <span>Estimated position</span>}
                {!!card.shirt_numbers.length && <span>Shirt #{card.shirt_numbers.join(', #')}</span>}
                {!!card.club_at_tournament && card.club_at_tournament !== 'unknown' &&
                  card.club_at_tournament !== card.team_name && <span>{card.club_at_tournament}</span>}
              </div>
            </div>
          </div>
          <div className="dossier-rating">
            <div className="ovr-badge">{card.ovr}</div>
            <span className="section-kicker">OVR</span>
          </div>
        </div>

        {!!card.awards.length && <div className="dossier-awards">
          {card.awards.map(award => <span key={award}>
            <Award size={13} aria-hidden="true" />{award}
          </span>)}
        </div>}

        <div className="dossier-stats">
          {[
            ['Apps', card.historical_stat_coverage?.appearances === 0 ? '—' : card.appearances],
            ['Starts', card.historical_stat_coverage?.starts === 0 ? '—' : card.starts],
            ['Minutes', card.historical_stat_coverage?.minutes === 0 ? '—' : card.minutes_played],
            ['Goals', card.historical_stat_coverage?.goals === 0 ? '—' : card.goals],
          ].map(([label, value]) => <div key={label}>
            <strong className="font-mono tabular-nums">{value}</strong>
            <span className="section-kicker">{label}</span>
          </div>)}
        </div>

        <section aria-labelledby="player-attributes-title">
          <h2 className="section-kicker" id="player-attributes-title">Attributes</h2>
          <div className="dossier-attributes">
            {[
              ['PAC', card.pace], ['SHO', card.shooting], ['PAS', card.passing], ['DRI', card.dribbling],
              ['DEF', card.defending], ['PHY', card.physicality],
              ...(card.position === 'GK' ? [['GKP', card.goalkeeping]] : []),
            ].map(([label, value]) => <div key={label} className="dossier-attribute">
              <strong>{label}</strong>
              <div className="stat-meter-track" aria-hidden="true">
                <div className="stat-meter-fill" style={{
                  inlineSize: `${value}%`,
                  background: Number(value) >= 85 ? 'var(--wc-accent)' : Number(value) >= 70 ? 'var(--success)' : 'var(--ucl-accent)',
                }} />
              </div>
              <strong className="font-mono tabular-nums">{value}</strong>
            </div>)}
          </div>
        </section>
        {!!badge && <div className="dossier-badge font-mono">Badge #{badge} · {catalogLabels[card.competition]}</div>}
      </div>}
    </AppDialog>
  );
}
