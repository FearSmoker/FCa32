import { PARTIAL_LINKS, type PartialChemistryKind } from '../../config/chemistry';
import { CHEMISTRY_LINE_STYLES } from '../../config/chemistryDisplay';
import type { SquadTelemetry } from '../../types/game';
import { AppDialog } from './AppDialog';

const partialLinkWeights: Record<PartialChemistryKind, number> = {
  nationAndClub: PARTIAL_LINKS.NATION_AND_CLUB,
  nation: PARTIAL_LINKS.NATION,
  club: PARTIAL_LINKS.CLUB,
};

export function ChemistryBreakdownDialog({ telemetry, onClose }: {
  telemetry: SquadTelemetry;
  onClose: () => void;
}) {
  const { chemistryBreakdown: breakdown, chemistryScore } = telemetry;
  const partialCounts = breakdown?.scenario === 'FULL_SQUAD' || breakdown?.scenario === 'CHAMPIONS'
    ? undefined : breakdown?.partialPairs;
  const rows = breakdown ? [
    ['Base score', breakdown.base.toFixed(1)],
    ['Historical squad bonus', `+${breakdown.squadBonus.toFixed(1)}`],
    ['Nationality and club bonus', `+${breakdown.partialBonus.toFixed(1)}`],
  ] : [];
  return <AppDialog open title="Draft chemistry" titleId="draft-chemistry-title" maxWidth="34rem" onClose={onClose}>
    <div className="chemistry-breakdown">
      <dl className="chemistry-calculation" aria-label="Chemistry calculation">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        <div className="chemistry-total"><dt>Total chemistry</dt><dd>{chemistryScore.toFixed(1)} / 100</dd></div>
      </dl>
      {breakdown && <p>
        Largest shared squad: {breakdown.largestCore} of 11. Historical teammates: {breakdown.linkedPairs} of {breakdown.totalPairs} possible pairs.
      </p>}
      <p>The base depends on how many of your players were in one historical squad. Squad bonuses account for shared seasons and how those squads performed.</p>
      <section aria-labelledby="chemistry-legend-title">
        <h2 id="chemistry-legend-title" className="section-kicker">Pitch lines</h2>
        <ul className="chemistry-legend">
          {Object.entries(CHEMISTRY_LINE_STYLES).map(([kind, style]) => {
            const partial = kind === 'nationAndClub' || kind === 'nation' || kind === 'club';
            return <li key={kind}>
              <svg width="34" height="12" viewBox="0 0 34 12" aria-hidden="true">
                <line x1="1" y1="6" x2="33" y2="6" stroke={style.color} strokeWidth={style.width} strokeDasharray={style.dash} />
              </svg>
              <span><strong>{style.label}</strong>
                {kind === 'edition' && <small>Played together in the selected squad edition.</small>}
                {kind === 'career' && <small>Shared another squad in their career.</small>}
                {partial && <small>Partial link weight {partialLinkWeights[kind].toFixed(1)}
                  {partialCounts && ` · ${partialCounts[kind]} ${partialCounts[kind] === 1 ? 'pair' : 'pairs'}`}</small>}
              </span>
            </li>;
          })}
        </ul>
        <p>Partial link weights are scaled across all 55 possible pairs. Each pair has one line, with teammate lines taking priority when more than one link applies.</p>
      </section>
    </div>
  </AppDialog>;
}
