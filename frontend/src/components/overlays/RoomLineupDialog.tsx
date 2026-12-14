import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { gameApi } from '../../api';
import { userFacingError } from '../../api/userFacingError';
import type { FriendRoomResponse, RoomLineupResponse } from '../../types/api';
import { TacticalPitch } from '../pitch/TacticalPitch';
import { AppDialog } from './AppDialog';

function RoomLineupPreview({ roomCode, memberId, teamName, draftRevision }: {
  roomCode: string;
  memberId: string;
  teamName: string;
  draftRevision?: number;
}) {
  const [lineup, setLineup] = useState<RoomLineupResponse | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void gameApi.getRoomLineup?.(roomCode, memberId, controller.signal).then(result => {
      if (!controller.signal.aborted) setLineup(result);
    }).catch(problem => {
      if (controller.signal.aborted) return;
      setLineup(null);
      setError(userFacingError(problem, 'Could not load this lineup.'));
    });
    return () => controller.abort();
  }, [roomCode, memberId, draftRevision, retry]);

  if (error) return <div className="room-lineup-message">
    <p role="alert">{error}</p>
    <button type="button" className="btn btn-sm" onClick={() => setRetry(value => value + 1)}>Retry</button>
  </div>;

  if (!lineup) return <p className="room-lineup-message" role="status">Loading lineup…</p>;

  const filled = lineup.slots.filter(slot => slot.card).length;
  return <section className="room-lineup-preview" aria-label={`${teamName} lineup`}>
    <div className="room-lineup-heading">
      <h2>{teamName}</h2>
      <span className="tabular-nums">{lineup.formation} · {filled}/11 drafted</span>
    </div>
    <TacticalPitch competition={lineup.competition} formation={lineup.formation} slots={lineup.slots}
      difficulty={lineup.ratingsHidden ? 'from_memory' : 'classic'} activeEdges={lineup.activeEdges}
      pitchLabel={`${teamName} pitch`} />
  </section>;
}

export function RoomLineupDialog({ room, initialMemberId, onClose }: {
  room: FriendRoomResponse;
  initialMemberId: string;
  onClose: () => void;
}) {
  const [memberId, setMemberId] = useState(initialMemberId);
  const member = room.members?.find(item => item.memberId === memberId) ?? room.members?.[0];

  return <AppDialog open title="Room lineups" titleId="room-lineups-title" maxWidth="550px" onClose={onClose}>
    {member ? <div className="room-lineup-dialog room-inputs">
      <label>Manager
        <span className="room-select">
          <select aria-label="Manager" value={member.memberId} onChange={event => setMemberId(event.target.value)}>
            {room.members?.map(item => <option key={item.memberId} value={item.memberId}>
              {item.teamName}{item.memberId === room.sessionId ? ' (You)' : ''}
            </option>)}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </span>
      </label>
      <RoomLineupPreview key={`${room.roomCode}:${member.memberId}`} roomCode={room.roomCode}
        memberId={member.memberId} teamName={member.teamName} draftRevision={member.draftRevision} />
    </div> : <p role="status">There are no lineups left in this room.</p>}
  </AppDialog>;
}
