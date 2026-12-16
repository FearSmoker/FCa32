import { useId, useState } from 'react';
import type { CampaignTacticsChoice, DraftEditionRange } from '../config/draftOptions';
import type { CompetitionOverview, LeagueFormat } from '../types/game';

export function leagueOpponentEditions(league: LeagueFormat | undefined, clubEditions: CompetitionOverview['draftEditions']) {
  if (league?.id === 'archive') return clubEditions;
  return league?.editions?.flatMap(({ editionYear, edition }) => editionYear && edition
    ? [{ edition_year: editionYear, edition }] : []);
}

export function DraftEditionPicker({ editions, range, onChange, disabled, label = 'Draft squad pool' }: {
  editions: CompetitionOverview['draftEditions'];
  range: DraftEditionRange | null;
  onChange: (range: DraftEditionRange | null) => void;
  disabled?: boolean;
  label?: string;
}) {
  const id = useId();
  const ordered = [...(editions ?? [])].sort((a, b) => a.edition_year - b.edition_year);
  const first = ordered[0]?.edition_year;
  const last = ordered.at(-1)?.edition_year;
  const present = (year: number, edition: string) => year === 2026 || year === 2027 ? '2026-27 (present)' : edition;
  return <div className="draft-edition-picker" role="group" aria-label={label}>
    <label><span id={id + '-pool'}>{label}</span><select aria-labelledby={id + '-pool'}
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
        {ordered.map(({ edition_year, edition }) => <option key={edition_year} value={edition_year}>
          {edition_year === last && label === 'AI opponent pool' ? present(edition_year, edition) : edition}
        </option>)}
      </select></label>
      <label><span id={id + '-to'}>To</span><select aria-labelledby={id + '-to'} value={range.to} disabled={disabled}
        onChange={event => onChange({ ...range, to: Number(event.target.value) })}>
        {ordered.filter(edition => edition.edition_year >= range.from).map(({ edition_year, edition }) =>
          <option key={edition_year} value={edition_year}>{edition_year === last ? present(edition_year, edition) : edition}</option>)}
      </select></label>
    </div>}
  </div>;
}

export function CampaignTacticsPicker({ value, onChange, showAiOptions, disabled }: {
  value: CampaignTacticsChoice;
  onChange: (choice: CampaignTacticsChoice) => void;
  showAiOptions: boolean;
  disabled?: boolean;
}) {
  const labelId = useId();
  return <label><span id={labelId}>Campaign tactics</span><select aria-labelledby={labelId} value={value} disabled={disabled}
    onChange={event => onChange(event.target.value as CampaignTacticsChoice)}>
    <option value="locked">Locked tactics</option>
    {showAiOptions ? <>
      <option value="editable-ai-locked">Editable tactics · AI tactics locked</option>
      <option value="editable-ai-editable">Editable tactics · AI tactics editable</option>
      <option value="locked-historical">Locked tactics · AI original tactics</option>
      <option value="editable-historical-locked">Editable tactics · AI original tactics locked</option>
      <option value="editable-historical-editable">Editable tactics · AI original tactics editable</option>
    </> : <option value="editable">Editable between matches in Manual mode</option>}
  </select></label>;
}

export function AiOpponentPicker({ league, ...props }: Parameters<typeof DraftEditionPicker>[0] & { league?: boolean }) {
  return <>
    <DraftEditionPicker {...props} label="AI opponent pool" />
    {props.range && <p className="league-setup-meta">{league
      ? 'A custom range builds a new league schedule with clubs from those seasons.'
      : 'If the range has too few teams for the selected format, the cup starts at a smaller knockout round.'}</p>}
  </>;
}

export function SoloCampaignOptions({ editions, opponentEditions, league, chooseRange, showAiOptions, disabled, onContinue }: {
  editions: CompetitionOverview['draftEditions'];
  opponentEditions?: CompetitionOverview['draftEditions'];
  league?: boolean;
  chooseRange: boolean;
  showAiOptions: boolean;
  disabled: boolean;
  onContinue: (choice: CampaignTacticsChoice, range?: DraftEditionRange | null, opponents?: DraftEditionRange | null) => void;
}) {
  const [range, setRange] = useState<DraftEditionRange | null>(null);
  const [opponents, setOpponents] = useState<DraftEditionRange | null>(null);
  const [tactics, setTactics] = useState<CampaignTacticsChoice>('locked');
  return <form className="room-inputs" onSubmit={event => {
    event.preventDefault();
    onContinue(tactics, chooseRange ? range : undefined, opponentEditions ? opponents : undefined);
  }}>
    {chooseRange && <DraftEditionPicker editions={editions} range={range} onChange={setRange} disabled={disabled} />}
    {opponentEditions && <AiOpponentPicker editions={opponentEditions} range={opponents} onChange={setOpponents} disabled={disabled} league={league} />}
    <CampaignTacticsPicker value={tactics} onChange={setTactics} showAiOptions={showAiOptions} disabled={disabled} />
    <button className="btn btn-primary" type="submit" disabled={disabled}>Continue</button>
  </form>;
}
