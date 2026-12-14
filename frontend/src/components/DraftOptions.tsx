import { useId, useState } from 'react';
import type { CampaignTacticsChoice, DraftEditionRange } from '../config/draftOptions';
import type { CompetitionOverview } from '../types/game';

export function DraftEditionPicker({ editions, range, onChange, disabled }: {
  editions: CompetitionOverview['draftEditions'];
  range: DraftEditionRange | null;
  onChange: (range: DraftEditionRange | null) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const ordered = [...(editions ?? [])].sort((a, b) => a.edition_year - b.edition_year);
  const first = ordered[0]?.edition_year;
  const last = ordered.at(-1)?.edition_year;
  return <div className="draft-edition-picker">
    <label><span id={id + '-pool'}>Draft squad pool</span><select aria-labelledby={id + '-pool'}
      value={range ? 'custom' : 'all'} disabled={disabled}
      onChange={event => onChange(event.target.value === 'custom' && first !== undefined && last !== undefined
        ? { from: first, to: last } : null)}>
      <option value="all">All squads</option>
      <option value="custom" disabled={first === undefined}>Custom season range</option>
    </select></label>
    {range && <div className="room-input-row">
      <label><span id={id + '-from'}>From</span><select aria-labelledby={id + '-from'}
        value={range.from} disabled={disabled} onChange={event => {
        const from = Number(event.target.value);
        onChange({ from, to: Math.max(from, range.to) });
      }}>
        {ordered.map(({ edition_year, edition }) => <option key={edition_year} value={edition_year}>{edition}</option>)}
      </select></label>
      <label><span id={id + '-to'}>To</span><select aria-labelledby={id + '-to'} value={range.to} disabled={disabled}
        onChange={event => onChange({ ...range, to: Number(event.target.value) })}>
        {ordered.filter(edition => edition.edition_year >= range.from).map(({ edition_year, edition }) =>
          <option key={edition_year} value={edition_year}>{edition_year === last
            ? (edition_year === 2026 || edition_year === 2027 ? '2026-27 (present)' : `${edition} (present)`)
            : edition}</option>)}
      </select></label>
    </div>}
  </div>;
}

export function CampaignTacticsPicker({ value, onChange, showAiLegs, disabled }: {
  value: CampaignTacticsChoice;
  onChange: (choice: CampaignTacticsChoice) => void;
  showAiLegs: boolean;
  disabled?: boolean;
}) {
  const labelId = useId();
  return <label><span id={labelId}>Campaign tactics</span><select aria-labelledby={labelId} value={value} disabled={disabled}
    onChange={event => onChange(event.target.value as CampaignTacticsChoice)}>
    <option value="locked">Locked tactics</option>
    {showAiLegs ? <>
      <option value="editable-ai-locked">Editable tactics · AI tactics locked</option>
      <option value="editable-ai-editable">Editable tactics · AI tactics editable</option>
    </> : <option value="editable">Editable between matches in Manual mode</option>}
  </select></label>;
}

export function SoloCampaignOptions({ editions, chooseRange, showAiLegs, disabled, onContinue }: {
  editions: CompetitionOverview['draftEditions'];
  chooseRange: boolean;
  showAiLegs: boolean;
  disabled: boolean;
  onContinue: (choice: CampaignTacticsChoice, range?: DraftEditionRange | null) => void;
}) {
  const [range, setRange] = useState<DraftEditionRange | null>(null);
  const [tactics, setTactics] = useState<CampaignTacticsChoice>('locked');
  return <form className="room-inputs" onSubmit={event => {
    event.preventDefault();
    onContinue(tactics, chooseRange ? range : undefined);
  }}>
    {chooseRange && <DraftEditionPicker editions={editions} range={range} onChange={setRange} disabled={disabled} />}
    <CampaignTacticsPicker value={tactics} onChange={setTactics} showAiLegs={showAiLegs} disabled={disabled} />
    <button className="btn btn-primary" type="submit" disabled={disabled}>Continue</button>
  </form>;
}
