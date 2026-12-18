import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Users } from 'lucide-react';
import { gameApi } from '../api';
import { userFacingError } from '../api/userFacingError';
import { LeaguePicker, resolveLeague } from '../components/LeaguePicker';
import { FreeModeIcon } from '../components/MatchdayControls';
import { useGame } from '../state/GameContext';
import type { DraftSquad } from '../types/game';

export function LeagueSetupView({ onBackToArena }: { onBackToArena?: () => void }) {
  const { bootstrap, bootstrapLoading, leagueChoice, setLeagueChoice, busyAction, startNewGame,
    setFriendsLobbyMode, setFreeModeOpen, setView, t } = useGame();
  const leagues = bootstrap?.leagues;
  const { league, edition } = resolveLeague(leagues, leagueChoice);
  const clubLeagueId = league?.id;
  const clubYear = edition?.editionYear;
  const canDraft = edition?.draftAvailable !== false;
  const [clubResult, setClubResult] = useState<{ leagueId: string; year: number; clubs: DraftSquad[]; error?: string } | null>(null);
  const [clubChoice, setClubChoice] = useState('');
  const seasonClubs = clubResult?.leagueId === clubLeagueId && clubResult?.year === clubYear ? clubResult : null;
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    if (!clubLeagueId || !clubYear) return;
    const controller = new AbortController();
    void gameApi.queryArchiveSquads({ competition: 'ucl', catalogId: clubLeagueId, editionYear: clubYear,
      pageSize: 40 }, controller.signal).then(result => {
      if (!controller.signal.aborted) setClubResult({ leagueId: clubLeagueId, year: clubYear, clubs: result.items });
    }).catch(error => {
      if (!controller.signal.aborted) setClubResult({ leagueId: clubLeagueId, year: clubYear, clubs: [],
        error: userFacingError(error, 'Clubs could not be loaded.') });
    });
    return () => controller.abort();
  }, [clubLeagueId, clubYear]);

  const matchCount = edition?.matches ?? (edition ? edition.teamCount * (edition.teamCount - 1) * edition.legs / 2 : 0);

  return (
    <div className="league-setup-page">
      <button type="button" className="btn btn-sm league-setup-back" onClick={onBackToArena ?? (() => setView('home'))}>
        <ArrowLeft size={15} aria-hidden="true" /> {onBackToArena ? 'Back to Draft Arena' : 'Back to Leagues'}
      </button>
      <section className="surface-card panel-card league-entry" aria-labelledby="league-heading">
        <div>
          <h1 id="league-heading" className="workspace-title" tabIndex={-1} ref={heading}>League season</h1>
          <p>Choose a league and season, then draft your XI or manage one of its clubs.</p>
        </div>
        {league && edition ? <>
          <div className="league-setup-form">
            <div className="league-setup-fields">
              <LeaguePicker catalogs={leagues} choice={leagueChoice} disabled={busyAction} onChange={choice => {
                if (choice.id === league.id && choice.editionYear === edition.editionYear) return;
                setClubChoice('');
                setLeagueChoice(choice);
              }} />
              {clubYear !== undefined && <label>Club
                <select value={clubChoice} disabled={busyAction || !seasonClubs?.clubs.length}
                  onChange={event => setClubChoice(event.target.value)}>
                  <option value="">{canDraft ? 'Draft your XI' : seasonClubs ? 'Choose a club' : 'Loading clubs…'}</option>
                  {seasonClubs?.clubs.map(club => <option key={club.squad_id} value={club.squad_id}>{club.team_name}</option>)}
                </select>
              </label>}
            </div>
            <button type="button" className="btn btn-primary" disabled={busyAction || (!canDraft && !clubChoice)}
              onClick={() => void startNewGame({ competition: 'ucl', leagueId: league.id, leagueEditionYear: edition.editionYear,
                leagueClubId: clubChoice || undefined })}>
              Play {league.name} <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
          <p className="league-setup-meta">
            {edition.teamCount} clubs · {edition.inProgress
              ? `${matchCount} of ${edition.scheduledMatches} fixtures recorded` : `${matchCount} fixtures`}
            {edition.pointsForWin === 2 ? ' · Two points per win' : ''}
          </p>
          {!canDraft && <p>Choose a club to play this season. The archive has too few complete squads for a draft.</p>}
          {seasonClubs?.error && <p role="alert">{seasonClubs.error}</p>}
        </> : <p role="status">{bootstrapLoading ? 'Loading leagues…' : 'League seasons are unavailable.'}</p>}
      </section>
      {league && <div className="hero-cta-row">
        <button type="button" className="btn btn-secondary" onClick={() => setFriendsLobbyMode('standard')}>
          <Users size={17} aria-hidden="true" /> {t('hero.withFriends')}
        </button>
        <button type="button" className="btn" onClick={() => setFreeModeOpen(true)}>
          <FreeModeIcon size={17} /> {t('hero.freeMode')}
        </button>
      </div>}
    </div>
  );
}
