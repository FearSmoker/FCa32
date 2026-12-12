import { useState } from 'react';
import { MINDSET_LABELS, PLAYSTYLES } from '../config/tactics';
import { useGame } from '../state/GameContext';
import type { DraftSession, SimulationSnapshot, TacticalStyle } from '../types/game';
import { TeamBadge } from './icons/TeamBadge';
import { TacticsBoard } from './TacticsBoard';

const countries: Record<string, string> = {
  AGO:'AO', ALB:'AL', AND:'AD', ARE:'AE', ARG:'AR', ARM:'AM', AUS:'AU', AUT:'AT', AZE:'AZ', BEL:'BE', BGR:'BG',
  BIH:'BA', BLR:'BY', BOL:'BO', BRA:'BR', CAN:'CA', CHE:'CH', CHL:'CL', CHN:'CN', CIV:'CI', CMR:'CM', COD:'CD',
  COL:'CO', CPV:'CV', CRI:'CR', CRO:'HR', CUB:'CU', CUW:'CW', CYP:'CY', CZE:'CZ', DEU:'DE', DEN:'DK', DNK:'DK',
  DZA:'DZ', ECU:'EC', EGY:'EG', ESP:'ES', EST:'EE', FIN:'FI', FRA:'FR', FRO:'FO', GEO:'GE', GER:'DE', GHA:'GH',
  GIB:'GI', GRC:'GR', GRE:'GR', HND:'HN', HRV:'HR', HTI:'HT', HUN:'HU', IDN:'ID', IRL:'IE', IRN:'IR', IRQ:'IQ',
  ISL:'IS', ISR:'IL', ITA:'IT', JAM:'JM', JOR:'JO', JPN:'JP', KAZ:'KZ', KOR:'KR', KOS:'XK', KWT:'KW', LIE:'LI',
  LTU:'LT', LUX:'LU', LVA:'LV', MAR:'MA', MDA:'MD', MEX:'MX', MKD:'MK', MLT:'MT', MNE:'ME', NED:'NL', NGA:'NG',
  NLD:'NL', NOR:'NO', NZL:'NZ', PAN:'PA', PER:'PE', POL:'PL', PRK:'KP', PRT:'PT', PRY:'PY', POR:'PT', QAT:'QA',
  ROU:'RO', RUS:'RU', SAU:'SA', SEN:'SN', SLV:'SV', SMR:'SM', SRB:'RS', SUI:'CH', SVK:'SK', SVN:'SI', SWE:'SE',
  SLO:'SI', TGO:'TG', TTO:'TT', TUN:'TN', TUR:'TR', UKR:'UA', URY:'UY', USA:'US', UZB:'UZ', ZAF:'ZA',
};
const homeNations: Record<string, string> = { ENG:'gbeng', SCO:'gbsct', WAL:'gbwls' };
function flagFor(code: string) {
  const tag = homeNations[code];
  if (tag) return '🏴' + String.fromCodePoint(...Array.from(tag, letter => 0xE0000 + letter.charCodeAt(0)), 0xE007F);
  const country = countries[code];
  return country ? String.fromCodePoint(...Array.from(country, letter => 0x1F1A5 + letter.charCodeAt(0))) : undefined;
}

export function PreMatchTacticsPanel({ draft, prep, canControl }: {
  draft: DraftSession;
  prep: NonNullable<SimulationSnapshot['preMatch']>;
  canControl: boolean;
}) {
  const { playbackMode, setPlaybackMode, busyAction, advanceSimulation, submitPreMatchTactics } = useGame();
  const [editing, setEditing] = useState(false);
  const [style, setStyle] = useState(prep.style);
  const [playstyle, setPlaystyle] = useState(prep.playstyle ?? PLAYSTYLES[prep.style][0][0]);
  const { opponent } = prep;
  const flag = opponent && flagFor(opponent.countryCode || opponent.teamCode);
  const mayEdit = Boolean(opponent) && playbackMode === 'manual';
  const waitingForOthers = prep.readyCount + (canControl && opponent && !prep.ready ? 1 : 0) < prep.totalCount;

  return <section className="surface-card panel-card room-inputs pre-match-panel">
    <div>
      <p className="section-kicker">{prep.roundLabel}</p>
      <h1>Next match</h1>
    </div>
    {opponent ? <div className="pre-match-teams">
      <span><span className="draft-xi-flag" aria-hidden="true">XI</span><strong>{draft.teamName}</strong></span>
      <small>vs</small>
      <span>{flag ? <span className="opponent-flag" aria-hidden="true">{flag}</span> :
        <TeamBadge teamCode={opponent.teamCode} countryCode={opponent.countryCode} competition={draft.competition} size={32} />}
        <strong>{opponent.name}</strong></span>
    </div> : <p>You have no fixture in this round.</p>}
    {mayEdit && <>
      {editing ? <form className="room-inputs" onSubmit={async event => {
        event.preventDefault();
        await submitPreMatchTactics({ revision: prep.revision, style, playstyle });
        setEditing(false);
      }}>
        <div className="room-input-row">
          <label>Mindset<select value={style} disabled={busyAction} onChange={event => {
            const next = event.target.value as TacticalStyle;
            setStyle(next);
            setPlaystyle(PLAYSTYLES[next][0][0]);
          }}>
            {Object.entries(MINDSET_LABELS).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
          </select></label>
          <label>Playstyle<select value={playstyle} disabled={busyAction} onChange={event => setPlaystyle(event.target.value)}>
            {PLAYSTYLES[style].map(([id, label]) => <option value={id} key={id}>{label}</option>)}
          </select></label>
        </div>
        <TacticsBoard formation={draft.formation} style={style} playstyle={playstyle} />
        <div className="room-input-row">
          <button type="submit" className="btn btn-secondary" disabled={busyAction}>Save tactics</button>
          <button type="button" className="btn" disabled={busyAction} onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </form> : <div className="room-input-row">
        <span>{MINDSET_LABELS[prep.style]} · {PLAYSTYLES[prep.style].find(([id]) => id === prep.playstyle)?.[1]}</span>
        <button type="button" className="btn btn-sm" disabled={busyAction} onClick={() => {
          setStyle(prep.style);
          setPlaystyle(prep.playstyle ?? PLAYSTYLES[prep.style][0][0]);
          setEditing(true);
        }}>Edit tactics</button>
        {!prep.ready && !canControl && <button type="button" className="btn btn-sm" disabled={busyAction}
          onClick={() => void submitPreMatchTactics({ revision: prep.revision })}>Keep tactics</button>}
      </div>}
    </>}
    <p role="status">{prep.readyCount}/{prep.totalCount} managers ready</p>
    <div className="room-input-row">
      {canControl ? <button type="button" className="btn btn-primary"
        disabled={busyAction || editing || waitingForOthers}
        onClick={() => void advanceSimulation('kickoff_prepared')}>Start next match</button> : <span>Waiting for the host</span>}
      {canControl && <button type="button" className="btn btn-sm" disabled={busyAction}
        onClick={() => setPlaybackMode('automatic')}>Switch to Automatic</button>}
    </div>
  </section>;
}
