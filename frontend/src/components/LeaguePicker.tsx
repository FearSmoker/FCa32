import type { LeagueChoice, LeagueFormat } from '../types/game';

export function resolveLeague(catalogs: LeagueFormat[] | undefined, choice: LeagueChoice) {
  const league = catalogs?.find(item => item.id === choice.id) ?? catalogs?.[0];
  const edition = league?.editions?.find(item => item.editionYear === choice.editionYear) ?? league;
  return { league, edition };
}

export function LeaguePicker({ catalogs, choice, onChange, disabled }: {
  catalogs: LeagueFormat[] | undefined;
  choice: LeagueChoice;
  onChange: (choice: LeagueChoice) => void;
  disabled?: boolean;
}) {
  const { league, edition } = resolveLeague(catalogs, choice);
  if (!league) return <span>League seasons are unavailable.</span>;
  return <>
    <label>League<select aria-label="League" value={league.id} disabled={disabled}
      onChange={event => onChange({ id: event.target.value })}>
      {catalogs?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    {league.editions && <label>Season<select aria-label="Season" value={edition?.editionYear} disabled={disabled}
      onChange={event => onChange({ id: league.id, editionYear: Number(event.target.value) })}>
      {league.editions.map(item => <option key={item.editionYear} value={item.editionYear}>
        {item.edition}{item.inProgress ? ' · In progress' : item.competitionName === 'Football League First Division' ? ' · First Division' : ''}
      </option>)}
    </select></label>}
  </>;
}
