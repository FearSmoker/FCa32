import { COMPETITION_TABS, supportsCupStart } from '../../config/brand';
import { userFacingError } from '../../api/userFacingError';
import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, DoorOpen, Plus } from 'lucide-react';
import { gameApi } from '../../api';
import { ApiClientError } from '../../api/httpClient';
import { SIMULATION_PRESETS, START_LABELS } from '../../config/tactics';
import { campaignTacticsSettings, type CampaignTacticsChoice, type DraftEditionRange } from '../../config/draftOptions';
import { useGame } from '../../state/GameContext';
import type { RoomPickSeconds } from '../../types/api';
import type { CompetitionTab, DifficultyMode, SimulationPreset, TournamentStart } from '../../types/game';
import { AppDialog } from './AppDialog';
import { LeaguePicker, resolveLeague } from '../LeaguePicker';
import { AiOpponentPicker, CampaignTacticsPicker, DraftEditionPicker, leagueOpponentEditions } from '../DraftOptions';

export function FriendsLobbyDialog() {
  const { friendsLobbyMode, setFriendsLobbyMode, competitionTab, leagueChoice, bootstrap, enterRoom } = useGame();
  const isFreeRoom = friendsLobbyMode === 'free';
  const [step, setStep] = useState<'choose' | 'create' | 'join' | 'password'>('choose');
  const [comp, setComp] = useState<CompetitionTab>(competitionTab);
  const [roomLeagueChoice, setRoomLeagueChoice] = useState(leagueChoice);
  const [start, setStart] = useState<TournamentStart>('full');
  const [roomName, setRoomName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pickSeconds, setPickSeconds] = useState<RoomPickSeconds>(30);
  const [difficulty, setDifficulty] = useState<DifficultyMode>('classic');
  const [tactics, setTactics] = useState<CampaignTacticsChoice>('locked');
  const [draftRange, setDraftRange] = useState<DraftEditionRange | null>(null);
  const [aiOpponentRange, setAiOpponentRange] = useState<DraftEditionRange | null>(null);
  const [simulationPreset, setSimulationPreset] = useState<SimulationPreset>('realistic');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    if (!friendsLobbyMode) return;
    const invite = new URLSearchParams(location.search).get('room') ?? '';
    setStep(invite ? 'join' : 'choose');
    setCode(invite.toUpperCase());
    setComp(competitionTab);
    setRoomLeagueChoice(leagueChoice);
    setStart('full');
    setDifficulty('classic');
    setTactics('locked');
    setDraftRange(null);
    setAiOpponentRange(null);
    setSimulationPreset('realistic');
    setPickSeconds(isFreeRoom ? 0 : 30);
    setRoomName('');
    setPassword('');
    setFailure('');
  }, [friendsLobbyMode, isFreeRoom, competitionTab, leagueChoice]);

  const { league, edition } = resolveLeague(bootstrap?.leagues, roomLeagueChoice);
  const isLeague = comp === 'leagues';
  const editions = bootstrap?.competitions.find(item => item.competition === (isLeague ? 'ucl' : comp))?.draftEditions;
  const opponentEditions = isLeague ? leagueOpponentEditions(league, editions) : editions;
  const canCreate = !isLeague || Boolean(league && edition?.draftAvailable !== false);

  function back() {
    setFailure('');
    setPassword('');
    setStep(step === 'password' ? 'join' : 'choose');
  }

  async function create() {
    if (busy || !canCreate || !roomName.trim()) return;
    setBusy(true);
    setFailure('');
    try {
      await enterRoom(await gameApi.createFriendRoom({ roomName, competition: comp === 'leagues' ? 'ucl' : comp,
        mode: friendsLobbyMode ?? undefined, start: isLeague ? 'full' : start,
        pickSeconds, difficulty, password, simulationPreset, ...campaignTacticsSettings(tactics),
        draftRange: isLeague ? undefined : draftRange,
        aiOpponentRange,
        leagueId: isLeague ? league?.id : undefined, leagueEditionYear: isLeague ? edition?.editionYear : undefined }));
    } catch (error) {
      setFailure(userFacingError(error, 'Could not create the room.'));
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    if (busy || !gameApi.joinRoom || !gameApi.previewRoom) return;
    const roomCode = code.trim().toUpperCase();
    if (!/^[A-Z2-9]{7}$/.test(roomCode)) return;
    setBusy(true);
    setFailure('');
    try {
      if (step === 'join') {
        const preview = await gameApi.previewRoom(roomCode);
        if (isFreeRoom && preview.mode !== 'free') {
          setFailure('This code belongs to a standard draft room. Enter a Free Mode room code.');
          return;
        }
        if (preview.requiresPassword) {
          setStep('password');
          return;
        }
      }
      await enterRoom(await gameApi.joinRoom(roomCode, step === 'password' ? { password } : {}));
    } catch (error) {
      if (step === 'join' && error instanceof ApiClientError && error.payload.code === 'ROOM_PASSWORD') {
        setStep('password');
      } else {
        setFailure(userFacingError(error, 'Could not join the room.'));
      }
    } finally {
      setBusy(false);
    }
  }

  const starts = (Object.keys(START_LABELS) as TournamentStart[]).filter(round => supportsCupStart(comp, round));
  return (
    <AppDialog open={Boolean(friendsLobbyMode)} dismissible={!busy} onClose={() => setFriendsLobbyMode(null)}
      title={isFreeRoom ? 'Free Mode with friends' : 'Play with friends'} titleId="friends-lobby-title">
      <div className="room-inputs">
        {!gameApi.joinRoom ? <p>Online rooms are currently unavailable.</p> : step === 'choose' ? (
          <div className="room-choice-grid">
            <button className="btn btn-primary" onClick={() => setStep('create')}><Plus size={17} /> Create a room</button>
            <button className="btn btn-secondary" onClick={() => setStep('join')}><DoorOpen size={17} /> Join a room</button>
          </div>
        ) : (
          <>
            <button type="button" className="btn btn-sm room-back" onClick={back} disabled={busy}><ArrowLeft size={15} /> Back</button>
            {step === 'create' ? (
              <form className="room-inputs" onSubmit={event => { event.preventDefault(); void create(); }}>
                <label>Room name<input autoFocus maxLength={60} required value={roomName} onChange={e => setRoomName(e.target.value)} /></label>
                <label>Room password (optional)<input type="password" minLength={4} maxLength={72} value={password}
                  autoComplete="new-password" onChange={e => setPassword(e.target.value)} /></label>
                <div className="room-input-row">
                  <label>Tournament<select value={comp} onChange={e => {
                    const next = e.target.value as CompetitionTab;
                    setComp(next);
                    setDraftRange(null);
                    setAiOpponentRange(null);
                    if (!supportsCupStart(next, start)) setStart('full');
                  }}>
                    {COMPETITION_TABS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select></label>
                  {isLeague ? <LeaguePicker catalogs={bootstrap?.leagues} choice={roomLeagueChoice} onChange={choice => {
                    if (choice.id !== roomLeagueChoice.id) setAiOpponentRange(null);
                    setRoomLeagueChoice(choice);
                  }} disabled={busy} />
                    : <label>Start at<select value={start} onChange={e => setStart(e.target.value as TournamentStart)}>
                    {starts.map(round => <option key={round} value={round}>{START_LABELS[round]}</option>)}
                  </select></label>}
                  <label>Time per pick
                    <span className="room-select">
                      <select value={pickSeconds} onChange={e => setPickSeconds(Number(e.target.value) as RoomPickSeconds)}>
                        <option value={0}>No timer</option>
                        {[20, 30, 45].map(seconds => <option key={seconds} value={seconds}>{seconds} seconds</option>)}
                      </select>
                      <ChevronDown size={14} aria-hidden="true" />
                    </span>
                  </label>
                </div>
                <label>Draft mode<select value={difficulty} onChange={e => setDifficulty(e.target.value as DifficultyMode)}>
                  <option value="classic">Classic · Ratings visible</option>
                  <option value="from_memory">From Memory · Ratings hidden</option>
                </select></label>
                <label>Simulation preset<select value={simulationPreset} onChange={e => setSimulationPreset(e.target.value as SimulationPreset)}>
                  {Object.entries(SIMULATION_PRESETS).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
                </select></label>
                {!isLeague && <DraftEditionPicker
                  editions={editions}
                  range={draftRange} onChange={setDraftRange} disabled={busy} />}
                <AiOpponentPicker editions={opponentEditions} range={aiOpponentRange} onChange={setAiOpponentRange} disabled={busy} league={isLeague} />
                <CampaignTacticsPicker value={tactics} onChange={setTactics} showAiOptions disabled={busy} />
                {isLeague && league && !canCreate && <p role="status">This season has too few recorded players for a draft. Choose another season.</p>}
                <button className="btn btn-primary" disabled={busy || !roomName.trim() || !canCreate}>Create room</button>
              </form>
            ) : (
              <form key={step} className="room-inputs" onSubmit={event => { event.preventDefault(); void join(); }}>
                {step === 'password' ? <>
                  <label>Room password<input autoFocus required type="password" autoComplete="current-password"
                    maxLength={72} value={password} disabled={busy} onChange={e => { setPassword(e.target.value); setFailure(''); }} /></label>
                  <button className="btn btn-primary" disabled={busy || !password}>Submit</button>
                </> : <>
                  <label>Room code<input autoFocus autoCapitalize="characters" spellCheck={false} required maxLength={7}
                    value={code} disabled={busy} onChange={e => { setCode(e.target.value.toUpperCase()); setFailure(''); }} /></label>
                  <button className="btn btn-primary" disabled={busy || !/^[A-Z2-9]{7}$/.test(code.trim())}>Join room</button>
                </>}
              </form>
            )}
          </>
        )}
        {failure && <p role="alert">{failure}</p>}
      </div>
    </AppDialog>
  );
}
