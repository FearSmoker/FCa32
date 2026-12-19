import { Fragment, useEffect, useMemo, useState } from 'react';
import { CircleHelp, Gem, LockKeyhole, Shield, Swords, Trophy, WifiOff } from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import { allBattleCatalogs, battleTiers, canChooseBattleCatalog } from '../config/battle';
import { MatchClock } from '../components/MatchPlayback';
import { TacticalPitch } from '../components/pitch/TacticalPitch';
import { useAccount } from '../state/AccountContext';
import type { CompetitionCode, FormationId, MatchReplay, PitchSlotRole } from '../types/game';

type Mode = 'normal' | 'fantasy';
type Difficulty = 'classic' | 'from_memory';
type Tier = { id: string; name: string; normal: number; fantasy: number; budget: number | null };
type BattleCard = {
  id: string; person: string; catalog: string; player_name: string; team_name: string; team_code: string;
  edition: string; shirt_numbers: number[]; ovr?: number; roles: PitchSlotRole[];
};
type Offer = BattleCard & { slots: number[]; taken?: boolean; cost?: number };
type Room = {
  id: string; phase: 'draft' | 'preparing' | 'match' | 'complete'; mode: Mode; difficulty: Difficulty;
  budget: number | null; fee: number; tier: string; catalog: string; normal: string; competition: CompetitionCode;
  matchEndsAt?: number; matchDurationMs: number; pausedAt?: number; winnerId?: string | null; reason?: string;
  hasReplay?: boolean; offers?: Offer[];
  you: { id: string; name: string; formation: FormationId; turn: number; rollIndex: number; pickDeadline: number; reconnectUntil?: number;
    formations?: FormationId[]; picked?: (BattleCard | null)[]; roles?: PitchSlotRole[]; balance?: number | null };
  opponent: { id: string; name: string; bot: boolean; turn: number; reconnectUntil?: number };
};
type Snapshot = {
  serverTime: number; balance: number; normal: string; catalogs: {id: string; name: string}[];
  tiers: Tier[]; queue: {endsAt: number; mode: Mode; tier: string} | null; room: Room | null;
};
type Reply = { ok: boolean; message?: string; replay?: MatchReplay };
type Command = { action: string; [key: string]: string | number | undefined };

function CoinMark() {
  return <span className="battle-coin-mark" aria-hidden="true">Đ</span>;
}

function Coin({ amount }: { amount: number }) {
  return <span className="battle-coin"><CoinMark />{amount.toLocaleString()} <span>Dcoins</span></span>;
}

function Token({ amount }: { amount: number }) {
  return <span className="battle-token"><span className="battle-token-mark" aria-hidden="true"><Gem /></span>
    {amount.toLocaleString()} <span>tokens</span></span>;
}

function Countdown({ endsAt, now }: { endsAt: number; now: number }) {
  const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000));
  return <time dateTime={new Date(endsAt).toISOString()}>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>;
}

export function BattleView() {
  const { state: account, setProfileOpen } = useAccount();
  const userId = account?.user?.id;
  const [connection, setConnection] = useState<Socket>();
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<Snapshot>();
  const [serverOffset, setServerOffset] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [mode, setMode] = useState<Mode>('normal');
  const [difficulty, setDifficulty] = useState<Difficulty>('classic');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const [replay, setReplay] = useState<MatchReplay>();
  const [replayAttempt, setReplayAttempt] = useState(0);
  const [replayError, setReplayError] = useState('');
  const [selected, setSelected] = useState('');
  const [graphics, setGraphics] = useState(true);

  useEffect(() => {
    if (!userId) return;
    const endpoint = import.meta.env.VITE_API_BASE_URL?.trim() || undefined;
    const socket = io(endpoint, {path:'/api/v1/battle/socket',withCredentials:true,
      transports:['websocket','polling'],tryAllTransports:true,reconnectionDelay:300,reconnectionDelayMax:2200});
    setConnection(socket);
    socket.on('connect', () => { setConnected(true); setError(''); });
    socket.on('disconnect', () => { setConnected(false); setBusy(false); });
    socket.on('connect_error', error => {
      setConnected(false);
      if (!socket.active) setError(error.message);
    });
    socket.on('battle:state', (snapshot: Snapshot) => {
      const local = Date.now();
      setNow(local);
      setServerOffset(snapshot.serverTime - local);
      setState(snapshot);
    });
    const focus = () => { if (socket.connected) socket.emit('battle:command',{action:'sync'},()=>{}); };
    window.addEventListener('focus',focus);
    return () => {
      window.removeEventListener('focus',focus);
      socket.removeAllListeners();
      socket.disconnect();
      setConnection(undefined);
      setConnected(false);
      setState(undefined);
      setReplay(undefined);
      setReplayError('');
    };
  }, [userId]);

  const room = state?.room?.id === dismissed ? undefined : state?.room;
  const queue = state?.queue;
  const runningClock = Boolean(queue || (room && room.phase !== 'complete'));
  useEffect(() => {
    if (!runningClock) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [runningClock]);

  useEffect(() => {
    if (!connected || !connection || !room?.hasReplay || replay?.matchId === room.id) return;
    let active = true;
    setReplayError('');
    connection.timeout(8000).emit('battle:command', {action:'replay',roomId:room.id}, (err: Error | null, response?: Reply) => {
      if (!active) return;
      if (err || !response?.replay) setReplayError(response?.message ?? 'The replay could not load.');
      else setReplay(response.replay);
    });
    return () => { active = false; };
  }, [connection, connected, room?.id, room?.hasReplay, replay?.matchId, replayAttempt]);

  const command = (body: Command) => {
    if (!connection?.connected || busy) return;
    setBusy(true);
    setError('');
    connection.timeout(8000).emit('battle:command', body, (err: Error | null, response?: Reply) => {
      setBusy(false);
      if (err) {
        setError('The connection was interrupted. Checking the current battle state.');
        if (connection.connected) connection.emit('battle:command',{action:'sync'},()=>{});
      }
      else if (!response?.ok) setError(response?.message ?? 'This action is unavailable.');
    });
  };

  const liveClock = useMemo(() => room?.matchEndsAt ? {
    durationMs:room.matchDurationMs,
    origin:performance.now() + room.matchEndsAt - room.matchDurationMs - (Date.now() + serverOffset),
  } : null, [room?.matchEndsAt, room?.matchDurationMs, serverOffset]);

  const localTime = now + serverOffset;
  const catalogName = (id: string) => state?.catalogs.find(item => item.id === id)?.name ?? id;
  const activeReplay = replay?.matchId === room?.id ? replay : undefined;
  const chosenOffer = room?.offers?.find(offer => offer.id === selected && offer.slots.length);
  const offeredSquad = room?.offers?.find(offer => offer.slots.length > 0);
  const mixedOffer = room?.mode === 'fantasy' && room.catalog === allBattleCatalogs;
  const chooseCompetition = room && canChooseBattleCatalog(room.mode,room.tier);
  const won = room?.winnerId === userId;
  const disabled = busy || !connected;
  const reconnectDeadline = room?.you.reconnectUntil ?? room?.opponent.reconnectUntil;
  function pickSlot(offer: Offer, slot: number) {
    if (!room || disabled || room.pausedAt || !offer.slots.includes(slot)) return;
    command({action:'pick',roomId:room.id,turn:room.you.turn,catalog:room.catalog,
      rollIndex:room.you.rollIndex,cardId:offer.id,slot});
  }
  function chooseCatalog(catalog: string) {
    if (!room) return;
    setSelected('');
    command({action:'catalog',roomId:room.id,turn:room.you.turn,catalog});
  }

  return <section className="battle-page" data-active={Boolean(queue || (room && room.phase !== 'complete'))}>
    <header className="battle-hero">
      <div className="battle-hero-copy">
        <div className="battle-hero-mark"><Swords size={23} aria-hidden="true" /><span>One on one</span></div>
        <h1 className="font-display">VS Battle</h1>
        <p>Draft your XI, then play one match for the pot.</p>
      </div>
      <div className="battle-wallet">
        <CoinMark />
        <div><span>Battle wallet</span><strong>{state?.balance.toLocaleString() ?? '—'} <small>Dcoins</small></strong>
          <small>+100 every day at 00:00 UTC</small></div>
      </div>
    </header>

    {!userId && <section className="surface-card battle-locked">
      <LockKeyhole size={25} aria-hidden="true" />
      <div><h2 className="font-display">VS Battle is locked</h2><p>Sign in to play and collect your daily Dcoins.</p></div>
      <button className="btn btn-primary" type="button" onClick={() => setProfileOpen(true)}>Sign in to play</button>
    </section>}

    {error && userId && <p className="community-error battle-feedback" role="alert">{error}</p>}
    {userId && !connected && <p className="battle-feedback" role="status"><WifiOff size={17} aria-hidden="true" />
      {state ? 'Reconnecting to VS Battle…' : 'Connecting to VS Battle…'}</p>}

    {userId && queue && <section className="surface-card battle-queue">
      <Swords className="battle-queue-mark" size={28} aria-hidden="true" />
      <div className="battle-countdown"><Countdown endsAt={queue.endsAt} now={localTime} /></div>
      <h2 className="font-display">Finding an opponent</h2>
      <p>{queue.mode === 'normal' ? 'Normal' : 'Fantasy'} · {state?.tiers.find(tier=>tier.id===queue.tier)?.name}</p>
      <div className="battle-search-track" aria-hidden="true"><span /><span /><span /><span /><span /></div>
      <p>An AI opponent is available if the search reaches one minute.</p>
      <button className="btn" type="button" disabled={disabled} onClick={() => command({action:'cancel'})}>Cancel search</button>
    </section>}

    {userId && room && <section className="battle-room">
      <header className="surface-card battle-versus">
        <div><small>You</small><strong>{room.you.name}</strong><span>{room.you.turn}/11 · {room.you.formation}</span></div>
        <Swords size={25} aria-label="Versus" />
        <div><small>{room.phase === 'complete' && room.opponent.bot ? 'AI opponent' : 'Opponent'}</small><strong>{room.opponent.name}</strong>
          <span>{room.opponent.turn}/11 drafted</span></div>
      </header>

      {room.pausedAt && room.phase !== 'complete' && <p className="battle-feedback" role="status">
        <WifiOff size={17} aria-hidden="true" />
        {room.you.reconnectUntil ? 'Reconnecting' : 'Waiting for opponent to reconnect'}
        {reconnectDeadline && <Countdown endsAt={reconnectDeadline} now={localTime} />}
      </p>}

      {room.phase === 'draft' && <div className="battle-draft">
        <section className="surface-card battle-pitch" aria-labelledby="battle-formation-heading">
          <header className="battle-pitch-heading">
            <div className="battle-formation-title">
              <div>
                <h2 id="battle-formation-heading" className="font-display">Your formation</h2>
                <p>{room.you.turn === 0 ? 'Preview the positions before your first pick.' : `${room.you.formation} · Locked for this draft`}</p>
              </div>
              {room.you.turn === 0 && <div className="battle-countdown battle-formation-countdown" aria-hidden="true">
                <Countdown endsAt={room.you.pickDeadline} now={room.pausedAt ?? localTime} />
              </div>}
            </div>
            {room.you.turn === 0 && <div className="battle-formations" role="group" aria-label="Formation">
              {room.you.formations?.map(formation => <button key={formation} type="button" className="option-chip"
                aria-pressed={room.you.formation===formation} disabled={disabled || Boolean(room.pausedAt)}
                onClick={() => {
                  setSelected('');
                  command({action:'formation',roomId:room.id,turn:room.you.turn,formation});
                }}>{formation}</button>)}
            </div>}
          </header>
          <div className="battle-pitch-board"><TacticalPitch competition={room.competition} formation={room.you.formation} difficulty={room.difficulty}
            slots={room.you.picked?.map((card,slotIndex)=>({slotIndex,card:card?{...card,card_id:card.id}:null}))??[]}
            eligibleSlotIndices={chosenOffer?.slots} pitchLabel="Your VS Battle XI"
            controlsDisabled={disabled || Boolean(room.pausedAt)}
            onSlotClick={chosenOffer ? (slot) => pickSlot(chosenOffer,slot) : undefined} /></div>
        </section>
        <section className="surface-card battle-picks">
          <header><div><small>{room.difficulty === 'classic' ? 'Classic' : 'From Memory'}</small>
            <h2 className="font-display">{room.you.turn < 11 ? `Pick ${room.you.turn + 1} of 11` : 'Your XI is ready'}</h2></div>
            {room.you.turn < 11 && <div className="battle-countdown">
              <Countdown endsAt={room.you.pickDeadline} now={room.pausedAt ?? localTime} />
            </div>}
          </header>
          {room.you.balance == null ? <p>Unlimited draft budget</p> : <p><Token amount={room.you.balance} /> left</p>}
          {room.you.turn < 11 && <>
            {room.mode === 'normal' && <p>Draft archive <strong>{catalogName(room.normal)}</strong></p>}
            {chooseCompetition && <label className="battle-select">Draft catalog
              <select value={room.catalog} disabled={disabled || Boolean(room.pausedAt)} onChange={event => chooseCatalog(event.target.value)}>
                <option value={allBattleCatalogs}>All competitions</option>
                {state?.catalogs.map(catalog => <option key={catalog.id} value={catalog.id}>{catalog.name}</option>)}
              </select>
            </label>}
            <div className="battle-squad-offer">
              <span>{mixedOffer ? chooseCompetition ? 'Mixed competition picks' : 'Random mixed picks' : offeredSquad && `${offeredSquad.team_name} · ${offeredSquad.edition}`}</span>
              <button className="btn btn-sm" type="button" disabled={disabled || Boolean(room.pausedAt) || !offeredSquad} onClick={() => {
                setSelected('');
                command({action:'roll',roomId:room.id,turn:room.you.turn,catalog:room.catalog,rollIndex:room.you.rollIndex});
              }}>{mixedOffer ? 'Roll mixed picks' : 'Roll another squad'}</button>
            </div>
            {chooseCompetition && !mixedOffer && !offeredSquad && <div className="battle-feedback">
              <span>No eligible picks from this competition for your remaining slots and budget.</span>
              <button type="button" className="btn btn-sm" disabled={disabled || Boolean(room.pausedAt)}
                onClick={() => chooseCatalog(allBattleCatalogs)}>Show all competitions</button>
            </div>}
            <div className="battle-offers">
              {room.offers?.map(offer => <Fragment key={offer.id}>
                <button type="button" className="battle-player"
                  disabled={disabled || Boolean(room.pausedAt) || !offer.slots.length}
                  aria-pressed={offer.id === chosenOffer?.id} onClick={() => setSelected(offer.id)}>
                  <span className="battle-shirt" aria-hidden="true">{offer.shirt_numbers[0] ?? offer.roles[0]}</span>
                  <span className="battle-player-info"><strong>{offer.player_name}</strong>
                    {room.mode === 'fantasy' && <small className="battle-offer-source">
                      {catalogName(offer.catalog)} · {offer.team_name} · {offer.edition}
                    </small>}
                    <small>{offer.taken ? 'Already in your XI' : offer.roles.join(' · ')}</small></span>
                  <span className="battle-player-value">{offer.ovr != null && <strong>{offer.ovr} OVR</strong>}
                    {offer.cost != null && <Token amount={offer.cost} />}</span>
                </button>
                {offer.id === chosenOffer?.id && <div className="battle-slot-choices" aria-label="Available positions">
                  {offer.slots.map(slot => <button type="button" className="btn btn-primary btn-sm" key={slot}
                    disabled={disabled || Boolean(room.pausedAt)} onClick={() => pickSlot(offer,slot)}>
                    Pick at {room.you.roles?.[slot]} {slot + 1}
                  </button>)}
                </div>}
              </Fragment>)}
            </div>
          </>}
        </section>
      </div>}

      {room.phase === 'preparing' && <p role="status" className="battle-feedback">Both lineups are locked. Preparing kick-off…</p>}
      {room.phase === 'match' && !room.pausedAt && activeReplay && liveClock && <MatchClock
        match={activeReplay} liveClock={liveClock} playbackMs={room.matchDurationMs} viewerTeamId={room.you.id}
        hideRatings={room.difficulty==='from_memory'} graphicsOpen={graphics} setGraphicsOpen={setGraphics} />}
      {room.hasReplay && !activeReplay && (replayError
        ? <div className="battle-feedback" role="alert">{replayError}
          <button className="btn btn-sm" type="button" disabled={disabled} onClick={() => setReplayAttempt(value=>value+1)}>Retry playback</button>
        </div>
        : <p role="status" className="battle-feedback">Loading match playback…</p>)}

      {room.phase === 'complete' && <>
        <section className="surface-card battle-result">
          <Trophy size={29} aria-hidden="true" />
          <h2 className="font-display">{room.winnerId ? won ? 'You won' : 'You lost' : 'Entry refunded'}</h2>
          <p>{room.reason === 'disconnect' ? 'Decided after the reconnect window.' :
            room.reason === 'full-time' ? 'Full time' : 'The battle could not be completed.'}</p>
          {won && <Coin amount={room.fee * 2} />}
          <button type="button" className="btn btn-primary" onClick={() => {setDismissed(room.id);setSelected('');setError('');}}>
            Back to tiers
          </button>
        </section>
        {activeReplay && <MatchClock match={activeReplay} skipPlayback playbackMs={room.matchDurationMs} viewerTeamId={room.you.id}
          graphicsOpen={graphics} setGraphicsOpen={setGraphics} />}
      </>}
    </section>}

    {!queue && !room && <div className="battle-lobby" data-locked={!userId}>
      <div className="surface-card battle-options">
        <fieldset disabled={!userId || disabled}><legend>Battle mode</legend>
          {(['normal','fantasy'] as const).map(item => <button className="option-chip" type="button" aria-pressed={mode===item}
            key={item} onClick={()=>setMode(item)}>{item==='normal'?'Normal':'Fantasy'}</button>)}
        </fieldset>
        <fieldset disabled={!userId || disabled}><legend>Draft style</legend>
          {(['classic','from_memory'] as const).map(item => <button className="option-chip" type="button" aria-pressed={difficulty===item}
            aria-label={item==='classic'?'Classic':'From Memory'} aria-describedby={`battle-ratings-${item}`}
            key={item} onClick={()=>setDifficulty(item)}>{item==='classic'?'Classic':'From Memory'}
            <small id={`battle-ratings-${item}`}>{item==='classic'?'Ratings on':'Ratings off'}</small></button>)}
        </fieldset>
      </div>
      <p className="battle-rules">
        <CircleHelp size={16} aria-hidden="true" />
        {mode==='normal' ? state ? `Today’s archive is ${catalogName(state.normal)}. It rotates at midnight UTC.` : 'The Normal archive rotates daily.'
          : 'Mix players from cups and domestic leagues in one XI. Each player can appear once.'}
      </p>
      {mode==='normal' && <ul className="battle-rotation" aria-label="Normal mode weekly schedule">
        <li><strong>Mon</strong> World Cup</li>
        <li><strong>Tue</strong> UCL</li>
        <li><strong>Wed</strong> Euros</li>
        <li><strong>Thu</strong> Copa América</li>
        <li><strong>Fri–Sun</strong> Domestic leagues</li>
      </ul>}
      <h2 className="battle-tier-heading font-display">Choose your tier</h2>
      <div className="battle-tiers">
        {(state?.tiers ?? battleTiers).map(tier=><article className="surface-card battle-tier" data-tier={tier.id} key={tier.id}>
          <div className="battle-tier-identity">
            <div className="battle-tier-icon" aria-hidden="true">{tier.budget ? <Trophy size={20} /> : <Shield size={20} />}</div>
            <div>
              <h3 className="font-display">{tier.name}</h3>
              <p>{tier.budget ? <Token amount={tier.budget} /> : 'Unlimited draft budget'}</p>
              {mode==='fantasy' && <p>{canChooseBattleCatalog(mode,tier.id) ? 'Choose your competition' : 'Random mixed offers'}</p>}
            </div>
          </div>
          <div className="battle-tier-stakes">
            <div><small>Entry</small><Coin amount={tier[mode]} /></div>
            <div><small>Winner takes</small><Coin amount={tier[mode] * 2} /></div>
          </div>
          <button type="button" className="btn btn-primary" disabled={!userId || disabled || (state?.balance??0)<tier[mode]}
            onClick={()=>command({action:'join',mode,difficulty,tier:tier.id})}>
            {!userId ? 'Sign in to play' : (state?.balance??0)<tier[mode] ? 'More Dcoins needed' : 'Find opponent'}
          </button>
        </article>)}

      </div>
    </div>}
  </section>;
}
