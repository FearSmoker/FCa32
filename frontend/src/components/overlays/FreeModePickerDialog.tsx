import { FreeSquadBrowser } from '../FreeSquadBrowser';
import { useGame } from '../../state/GameContext';
import { AppDialog } from './AppDialog';

export function FreeModePickerDialog() {
  const { freeModePickerOpen, setFreeModePickerOpen, busyAction, session, rollSquad, errorMessage } = useGame();
  if (session?.mode !== 'free') return null;

  return <AppDialog open={freeModePickerOpen} onClose={() => setFreeModePickerOpen(false)} dismissible={!busyAction}
    title="Choose a squad" titleId="free-mode-title" maxWidth="780px">
    {errorMessage && <p role="alert">{errorMessage}</p>}
    {freeModePickerOpen && <FreeSquadBrowser key={session.sessionId} competition={session.competition} catalogId={session.season?.id}
      editionYear={session.season?.editionYear} disabled={busyAction} renderAction={squad =>
      <button type="button" className="btn btn-sm" disabled={busyAction} aria-label={`Open ${squad.team_name} ${squad.edition}`}
        onClick={async () => {
          if (await rollSquad('initial', squad.squad_id)) setFreeModePickerOpen(false);
        }}>Open roster</button>
    } />}
  </AppDialog>;
}
