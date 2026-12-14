import { useEffect, useState } from 'react';
import { Check, Clock3, Link2, Play, Users } from 'lucide-react';
import { gameApi } from '../api';
import { useGame } from '../state/GameContext';
import { FORMATION_LIST } from '../config/brand';
import { MINDSET_LABELS, PLAYSTYLES, SIMULATION_PRESETS, START_LABELS } from '../config/tactics';
import type { FriendRoomResponse } from '../types/api';
import type { DraftSession, FormationId, TacticalStyle } from '../types/game';
import { AppDialog } from './overlays/AppDialog';

export function useTurnSeconds(room: FriendRoomResponse | null) {
  const [, refreshClock] = useState(0);
  const { turnDeadline, serverTime, clockReference } = room ?? {};
  useEffect(() => {
    if (!turnDeadline) return;
    const timer = window.setInterval(() => refreshClock(tick => tick + 1), 150);
    return () => window.clearInterval(timer);
  }, [turnDeadline]);
  if (!turnDeadline) return 0;
  const estimate = clockReference !== undefined && serverTime !== undefined
    ? serverTime + performance.now() - clockReference : Date.now();
  return Math.max(0, Math.ceil((turnDeadline - estimate) / 1000));
}

export function RoomRoster({ room }: { room: FriendRoomResponse }) {
  const { setRoomLineupMemberId } = useGame();
  return <ul className="room-roster">
    {room.members?.map(member => (
      <li key={member.memberId} className={member.memberId === room.turnSessionId ? 'room-active-manager' : undefined}>
        <div className="room-roster-manager">
          <span>{member.teamName}{member.host && <small> Host</small>}
            {member.memberId === room.sessionId && <small> You</small>}</span>
          <strong>{room.status === 'lobby' ? member.ready ? 'Ready' : 'Setting up'
            : member.squadsSelected === false ? 'Choosing squads' : `${member.filledCount ?? 0}/11`}</strong>
        </div>
        {gameApi.getRoomLineup && <button type="button" className="btn btn-sm room-view-xi"
          aria-label={`View XI for ${member.teamName}`} onClick={() => setRoomLineupMemberId(member.memberId)}>View XI</button>}
      </li>
    ))}
  </ul>;
}

export function RoomLineupsButton({ room }: { room: FriendRoomResponse }) {
  const { setRoomLineupMemberId } = useGame();
  if (!gameApi.getRoomLineup || !room.members?.length) return null;
  const manager = room.members.find(member => member.memberId !== room.sessionId) ?? room.members[0];
  return <button type="button" className="btn btn-sm" onClick={() => setRoomLineupMemberId(manager.memberId)}>View room lineups</button>;
}

export function RoomActions({ room }: { room: FriendRoomResponse }) {
  const { busyAction, leaveRoom } = useGame();
  const [confirmDissolve, setConfirmDissolve] = useState(false);
  return <div className="room-input-row">
    <button type="button" className="btn btn-sm" disabled={busyAction} onClick={() => void leaveRoom()}>Leave room</button>
    {room.host && <button type="button" className="btn btn-sm" disabled={busyAction}
      onClick={() => setConfirmDissolve(true)}>Dissolve room</button>}
    <AppDialog title="Dissolve room?" titleId="dissolve-room-title" open={confirmDissolve}
      dismissible={!busyAction} onClose={() => setConfirmDissolve(false)}>
      <p className="room-dissolve-message">Everyone will leave this room. Any draft or tournament still in progress will end.</p>
      <div className="room-input-row">
        <button type="button" className="btn btn-sm" disabled={busyAction} onClick={() => setConfirmDissolve(false)}>Cancel</button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busyAction} onClick={async () => {
          await leaveRoom(true);
          setConfirmDissolve(false);
        }}>Dissolve room for everyone</button>
      </div>
    </AppDialog>
  </div>;
}

export function RoomSetup({ room, draft }: { room: FriendRoomResponse; draft: DraftSession }) {
  const { busyAction, markRoomReady, startRoomDraft } = useGame();
  const [name, setName] = useState(draft.teamName ?? '');
  const [formation, setFormation] = useState<FormationId | ''>(draft.teamName ? draft.formation : '');
  const [mindset, setMindset] = useState<TacticalStyle | ''>(draft.teamName ? draft.style : '');
  const [playstyle, setPlaystyle] = useState(draft.teamName ? draft.playstyle ?? '' : '');
  const [showInvite, setShowInvite] = useState(false);
  const ownReady = room.members?.find(m => m.memberId === draft.sessionId)?.ready;
  const allReady = !!room.members?.length && room.members.every(member => member.ready);
  const invite = new URL(room.shareUrl, location.href).href;
  const timerLabel = room.pickSeconds ? `${room.pickSeconds}s per pick` : 'No timer';

  async function copyInvite() {
    setShowInvite(true);
    try { await navigator.clipboard?.writeText(invite); } catch { /* invite is selectable on HTTP */ }
  }

  return <div className="room-setup-grid">
    <section className="surface-card panel-card room-inputs" aria-label="Team setup">
      <h1>Set up your XI</h1>
      <form className="room-inputs" onSubmit={e => {
        e.preventDefault();
        if (formation && mindset && playstyle) void markRoomReady({ ready: true, teamName: name, formation, style: mindset, playstyle });
      }}>
        <label>Team name<input maxLength={40} required value={name} disabled={!!ownReady || busyAction} onChange={e => setName(e.target.value)} /></label>
        <label>Formation<select required value={formation} disabled={!name.trim() || !!ownReady || busyAction}
          onChange={e => setFormation(e.target.value as FormationId)}>
          <option value="">Select formation</option>
          {FORMATION_LIST.map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label>Mindset<select required value={mindset} disabled={!name.trim() || !formation || !!ownReady || busyAction}
          onChange={e => { setMindset(e.target.value as TacticalStyle); setPlaystyle(''); }}>
          <option value="">Select mindset</option>
          {Object.entries(MINDSET_LABELS).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        {mindset && <label>Playstyle<select required value={playstyle} disabled={!name.trim() || !formation || !!ownReady || busyAction}
          onChange={e => setPlaystyle(e.target.value)}>
          <option value="">Select playstyle</option>
          {PLAYSTYLES[mindset].map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>}
        {ownReady ? <button type="button" className="btn btn-secondary" disabled={busyAction} onClick={() => void markRoomReady({ ready: false })}>Edit setup</button>
          : <button className="btn btn-primary" disabled={busyAction || !name.trim() || !formation || !mindset || !playstyle}><Check size={17} /> I’m ready</button>}
      </form>
    </section>
    <section className="surface-card panel-card room-inputs" aria-label="Room roster">
      <div className="room-heading"><div><h2>{room.roomName}</h2>
        <p>{room.season ? [room.season.competitionName ?? room.season.name, room.season.edition].filter(Boolean).join(' · ')
          : START_LABELS[room.start ?? 'full']} · {room.mode === 'free' && 'Free Mode · '}{timerLabel} · {room.difficulty === 'from_memory' ? 'From Memory' : 'Classic'} · {SIMULATION_PRESETS[room.simulationPreset ?? 'realistic']}</p></div>
        <div className="room-code"><small>Room code</small><strong>{room.roomCode}</strong></div></div>
      <span className="room-manager-count">
        <Users size={15} aria-hidden="true" />
        <span>{room.members?.length}/{room.capacity} managers</span>
      </span>
      <RoomRoster room={room} />
      {room.host ? <button type="button" className={`btn ${allReady ? 'btn-primary' : 'btn-secondary'}`}
        disabled={!allReady || busyAction} onClick={() => void startRoomDraft()}>
        {allReady ? <><Play size={16} /> Start drafting</> : <><Clock3 size={16} /> Waiting for managers</>}
      </button> : <p className="room-status" role="status"><Clock3 size={16} />
        {allReady ? 'Waiting for the host to start drafting' : 'Waiting for managers'}
      </p>}
      {room.host && allReady && room.members?.length === 1 && <p>You can invite a friend or start with AI opponents.</p>}
      <div className="room-input-row">
        <button className="btn btn-sm" onClick={() => void copyInvite()}><Link2 size={14} /> Copy invite</button>
        <RoomActions room={room} />
      </div>
      {showInvite && <label>Invite link<input value={invite} readOnly onFocus={e => e.target.select()} /></label>}
    </section>
  </div>;
}

export function RoomTurn({ room, seconds }: { room: FriendRoomResponse; seconds: number }) {
  const { session } = useGame();
  const active = room.members?.find(member => member.memberId === room.turnSessionId);
  const own = room.members?.find(member => member.memberId === session?.sessionId);
  let message = active?.memberId === session?.sessionId ? 'Your pick' : `${active?.teamName ?? 'Next manager'} is picking`;
  if (room.status === 'draft_complete') message = 'All starting XIs are ready';
  else if (room.mode === 'free') {
    if (!own?.squadsSelected) message = 'Choose squads for your XI';
    else if (!room.pickSeconds) message = 'Managers draft at their own pace';
    else if (!active) message = 'Waiting for every manager to choose squads';
  }
  return <section className="surface-card panel-card room-inputs" aria-label="Shared draft turns">
    <div className="room-heading"><strong>{room.roomName}</strong>
      {room.status === 'drafting' && room.turnDeadline !== undefined && <span className="room-turn-clock"><Clock3 size={16} /> {seconds}s</span>}</div>
    <p role="status">{message}</p>
    <RoomRoster room={room} />
    {room.lastPick && <small>Last pick · {room.lastPick.playerName} · {room.lastPick.role}{room.lastPick.isAuto ? ' (auto-pick)' : ''}</small>}
    <RoomActions room={room} />
  </section>;
}
