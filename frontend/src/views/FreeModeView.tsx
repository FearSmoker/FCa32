import { useState } from 'react';
import { ArrowRight, Check, Plus, X } from 'lucide-react';
import { FreeSquadBrowser } from '../components/FreeSquadBrowser';
import { LeaguePicker, resolveLeague } from '../components/LeaguePicker';
import { COMPETITIONS_META } from '../config/brand';
import { useGame } from '../state/GameContext';
import type { DraftSquad } from '../types/game';

export function FreeModeView() {
  const { competition, competitionTab, setCompetitionTab, leagueChoice, setLeagueChoice, bootstrap, startNewGame, busyAction } = useGame();
  const inLeague = competitionTab === 'leagues';
  const { league, edition } = resolveLeague(bootstrap?.leagues, leagueChoice);
  const canDraft = !inLeague || Boolean(league && edition?.draftAvailable !== false);
  const shortlistKey = inLeague ? `${league?.id}:${edition?.editionYear ?? ''}` : competition;
  const [shortlists, setShortlists] = useState<Record<string, DraftSquad[]>>({});
  const chosen = shortlists[shortlistKey] ?? [];
  function toggleSquad(squad: DraftSquad) {
    setShortlists(previous => {
      const list = previous[shortlistKey] ?? [];
      const isChosen = list.some(item => item.squad_id === squad.squad_id);
      if (!isChosen && list.length >= 11) return previous;
      return { ...previous, [shortlistKey]: isChosen
        ? list.filter(item => item.squad_id !== squad.squad_id)
        : [...list, squad] };
    });
  }

  return <div className="free-mode-page">
    <header>
      <h1 className="workspace-title">Free mode</h1>
      <p>Choose historical squads, then build your XI by picking directly from their rosters.</p>
    </header>
    <div className="comp-switcher" role="group" aria-label="Free mode competition">
      {(['worldcup', 'ucl', 'leagues'] as const).map(code => <button type="button" key={code} className="comp-pill"
        data-comp={code} aria-pressed={competitionTab === code} disabled={busyAction}
        onClick={() => setCompetitionTab(code)}>{code === 'leagues' ? 'Leagues' : COMPETITIONS_META[code].shortName}</button>)}
    </div>
    {inLeague && <div className="surface-card panel-card room-input-row">
      <LeaguePicker catalogs={bootstrap?.leagues} choice={leagueChoice} onChange={setLeagueChoice} disabled={busyAction} />
    </div>}
    {!canDraft ? <p role="status">{league ? 'This season has too few recorded players for a draft. Choose another season.' : 'League seasons are unavailable.'}</p> :
    <div className="free-layout">
      <div className="surface-card panel-card">
        <FreeSquadBrowser key={shortlistKey} competition={competition} catalogId={inLeague ? league?.id : undefined}
          editionYear={inLeague ? edition?.editionYear : undefined} disabled={busyAction} renderAction={squad => {
          const selected = chosen.some(item => item.squad_id === squad.squad_id);
          return <button type="button" className={`btn btn-sm ${selected ? 'btn-primary' : ''}`}
            aria-label={`Add ${squad.team_name} ${squad.edition} to shortlist`} aria-pressed={selected}
            disabled={busyAction || (!selected && chosen.length >= 11)} onClick={() => toggleSquad(squad)}>
            {selected ? <Check size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
            {selected ? 'Added' : 'Add'}
          </button>;
        }} />
      </div>
      <aside className="surface-card panel-card free-shortlist" aria-labelledby="free-shortlist-heading">
        <h2 id="free-shortlist-heading">Squad shortlist <span>{chosen.length}/11</span></h2>
        {chosen.length === 0 ? <p>Add at least one squad to start.</p> : <ul>
          {chosen.map(squad => <li key={squad.squad_id}>
            <span>{squad.team_name} <small>{squad.edition}</small></span>
            <button type="button" className="icon-pill-btn" aria-label={`Remove ${squad.team_name} ${squad.edition}`}
              disabled={busyAction} onClick={() => toggleSquad(squad)}><X size={14} /></button>
          </li>)}
        </ul>}
        <button type="button" className="btn btn-primary" disabled={busyAction || chosen.length === 0}
          onClick={() => void startNewGame({ competition, mode: 'free', freeSquadIds: chosen.map(squad => squad.squad_id),
            leagueId: inLeague ? league?.id : undefined, leagueEditionYear: inLeague ? edition?.editionYear : undefined })}>
          {busyAction ? 'Opening lineup…' : 'Build your XI'} <ArrowRight size={17} aria-hidden="true" />
        </button>
      </aside>
    </div>}
  </div>;
}
