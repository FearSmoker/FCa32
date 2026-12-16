import { isNationalCup } from '../config/brand';
import { MINDSET_LABELS, PLAYSTYLES } from '../config/tactics';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUpDown,
  Check,
  Dices,
  Info,
  Link2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  COMPETITIONS_META,
  FORMATIONS,
} from '../config/brand';
import { useGame } from '../state/GameContext';
import type { DraftCard, DrawnRollState, PositionLine } from '../types/game';
import { ChemistryBreakdownDialog } from '../components/overlays/ChemistryBreakdownDialog';
import { TacticsLabDialog } from '../components/overlays/TacticsLabDialog';
import { TeamBadge } from '../components/icons/TeamBadge';
import { PlayerPositions } from '../components/PlayerPositions';
import { DraftSetupPanel } from '../components/DraftSetupPanel';
import { SquadDrawReel } from '../components/SquadDrawReel';
import { TacticalPitch } from '../components/pitch/TacticalPitch';
import { RoomActions, RoomRoster, RoomSetup, RoomTurn, useTurnSeconds } from '../components/RoomDraftPanel';
import { canMovePlayer } from '../config/positionRules';
import { FreeModeView } from './FreeModeView';
import { LeagueSetupView } from './LeagueSetupView';

type SortKey = 'ovr' | 'name' | 'goals' | 'appearances';
type RollKind = 'initial' | 'another_team' | 'another_edition';
type SquadRoll = { sessionId: string; kind: RollKind; animate: boolean; durationMs: number; draw?: DrawnRollState };

export const DraftArenaView: React.FC = () => {
  const {
    competition,
    competitionTab,
    draftForCompetition: session,
    startNewGame,
    restartDraft,
    setView,
    rollSquad,
    placeCardInSlot,
    swapPitchSlots,
    launchSimulation,
    room,
    selectedPoolCardId,
    setSelectedPoolCardId,
    selectedPitchSlot,
    setSelectedPitchSlot,
    setInspectedCard,
    busyAction,
    t,
  } = useGame();

  const [posFilter, setPosFilter] = useState<'ALL' | 'ELIGIBLE' | PositionLine>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('ovr');
  const [sortAsc, setSortAsc] = useState(false);
  const [poolSearch, setPoolSearch] = useState('');
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [chemistryOpen, setChemistryOpen] = useState(false);
  const [leagueSetupOpen, setLeagueSetupOpen] = useState(false);
  const [queuedSquad, setQueuedSquad] = useState<{ pick: number; value: string }>();
  const [pendingRoll, setPendingRoll] = useState<SquadRoll | null>(null);
  const [revealedRoll, setRevealedRoll] = useState<{ sessionId: string; rollNumber: number }>();
  const [draftMotion, setDraftMotion] = useState<{ sessionId: string; slots: number[]; completed: boolean }>();
  const previousDraft = useRef<typeof session>(null);
  useLayoutEffect(() => {
    const previous = previousDraft.current;
    previousDraft.current = session;
    if (!session || previous?.sessionId !== session.sessionId) return;
    const slots = session.slots.filter(slot => slot.card && slot.card.card_id !==
      previous.slots.find(old => old.slotIndex === slot.slotIndex)?.card?.card_id).map(slot => slot.slotIndex);
    if (slots.length) setDraftMotion({ sessionId: session.sessionId, slots,
      completed: previous.telemetry.filledCount < 11 && session.telemetry.filledCount === 11 });
  }, [session]);
  const seconds = useTurnSeconds(room);
  const timed = !!room?.pickSeconds;
  const freeRoom = room?.mode === 'free';
  const alternating = freeRoom ? timed : room?.pickSeconds != null;
  const managedRoom = alternating || freeRoom;
  const isTurn = !alternating || (room?.status === 'drafting' && room.turnSessionId === session?.sessionId && (!timed || seconds > 0));
  const roll = pendingRoll?.sessionId === session?.sessionId ? pendingRoll : null;
  const rolling = roll?.kind ?? null;
  const freeChoice = queuedSquad?.pick === session?.telemetry.filledCount ? queuedSquad?.value ?? '' : '';
  const switchingSquad = Boolean(freeChoice && freeChoice !== session?.currentDraw?.squad.squad_id);
  const showReel = Boolean(roll?.animate && (!timed || (isTurn && seconds > 2)));
  const canArrange = !busyAction && !rolling && session?.status !== 'simulating' && session?.status !== 'completed'
    && (!managedRoom || room?.status === 'drafting' || room?.status === 'draft_complete');

  const finishRoll = useCallback((finished: SquadRoll) => {
    if (finished.draw) setRevealedRoll({ sessionId: finished.sessionId, rollNumber: finished.draw.rollNumber });
    setPendingRoll(current => current === finished ? null : current);
  }, []);

  useEffect(() => {
    if (!roll?.draw) return;
    if (!showReel) {
      finishRoll(roll);
      return;
    }
    const timer = window.setTimeout(() => finishRoll(roll), roll.durationMs + 60);
    return () => window.clearTimeout(timer);
  }, [roll, showReel, finishRoll]);

  const activeComp = session?.competition ?? competition;
  const compMeta = COMPETITIONS_META[activeComp];
  const currentFormation = session?.formation ?? '4-3-3';
  const formationCfg = FORMATIONS[currentFormation];
  const styleLabel = session
    ? MINDSET_LABELS[session.style]
    : 'Balanced';

  const selectedCard: DraftCard | null = useMemo(() => {
    if (!session?.currentDraw || !selectedPoolCardId) return null;
    return session.currentDraw.cards.find((c) => c.card_id === selectedPoolCardId) ?? null;
  }, [session, selectedPoolCardId]);
  const selectedSlot = session?.slots.find(slot => slot.slotIndex === selectedPitchSlot);
  const selectedLineupCard = selectedSlot?.card;

  const eligibleSlotIndices = useMemo(() => {
    if (!session?.currentDraw || !selectedCard || !isTurn || rolling) return [];
    return session.currentDraw.eligibleSlotIndicesByCard[selectedCard.card_id] ?? [];
  }, [session, selectedCard, isTurn, rolling]);
  const moveTargets = selectedSlot && canArrange && session
    ? session.slots.filter(slot => canMovePlayer(selectedSlot, slot)).map(slot => slot.slotIndex)
    : [];

  async function requestRoll(kind: RollKind) {
    if (!session || rolling || busyAction || !isTurn || (session.mode === 'free' && !freeChoice)) return;
    const animate = (!timed || seconds > 2) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pending: SquadRoll = { sessionId: session.sessionId, kind, animate, durationMs: 0 };
    const started = performance.now();
    setPendingRoll(pending);
    const updated = await rollSquad({
      rerollKind: kind,
      manualSquadId: freeChoice && freeChoice !== 'random' ? freeChoice : undefined,
      randomShortlistedSquad: freeChoice === 'random' ? true : undefined,
      includePreview: animate,
    });
    if (updated && freeChoice) setQueuedSquad(current => current === queuedSquad ? undefined : current);
    const draw = updated?.currentDraw;
    const next = animate && draw && draw.rollNumber !== session.currentDraw?.rollNumber
      ? { ...pending, draw, durationMs: Math.max(timed ? 240 : 430, (timed ? 470 : 740) - (performance.now() - started)) }
      : null;
    setPendingRoll(current => current === pending ? next : current);
  }

  const filteredPoolCards = useMemo(() => {
    if (!session?.currentDraw) return [];
    const draw = session.currentDraw;
    const activeSlot =
      selectedPitchSlot !== null
        ? session.slots.find((s) => s.slotIndex === selectedPitchSlot)
        : null;

    let cards = [...draw.cards];

    // If an empty pitch slot is selected, filter pool to that slot's line
    if (activeSlot && activeSlot.card === null) {
      cards = cards.filter((c) => draw.eligibleSlotIndicesByCard[c.card_id]?.includes(activeSlot.slotIndex));
    } else if (posFilter === 'ELIGIBLE') {
      cards = cards.filter((c) => (draw.eligibleSlotIndicesByCard[c.card_id]?.length ?? 0) > 0);
    } else if (posFilter !== 'ALL') {
      cards = cards.filter((c) => c.position === posFilter);
    }

    if (poolSearch.trim()) {
      const q = poolSearch.trim().toLowerCase();
      cards = cards.filter((c) => c.player_name.toLowerCase().includes(q));
    }

    const dir = sortAsc ? 1 : -1;
    const hideOvr = session.difficulty === 'from_memory';
    cards.sort((a, b) => {
      if (sortKey === 'name' || (sortKey === 'ovr' && hideOvr)) {
        return dir * a.player_name.localeCompare(b.player_name);
      }
      if (sortKey === 'goals') return dir * (a.goals - b.goals);
      if (sortKey === 'appearances') return dir * (a.appearances - b.appearances);
      return dir * (a.ovr - b.ovr);
    });

    return cards;
  }, [session, posFilter, poolSearch, sortKey, sortAsc, selectedPitchSlot]);

  const handlePitchSlotClick = (slotIndex: number, currentCard: DraftCard | null) => {
    if (!session || busyAction || rolling) return;

    // Case 1: Placing a selected pool player into an eligible empty slot
    if (selectedCard && !currentCard && eligibleSlotIndices.includes(slotIndex)) {
      void placeCardInSlot(selectedCard.card_id, slotIndex);
      return;
    }

    if (selectedSlot && moveTargets.includes(slotIndex)) {
      void swapPitchSlots(selectedSlot.slotIndex, slotIndex);
      return;
    }

    // Case 3: Toggle slot selection or inspect card
    if (selectedPitchSlot === slotIndex) {
      if (currentCard && session.difficulty !== 'from_memory') setInspectedCard(currentCard);
      setSelectedPitchSlot(null);
    } else {
      setSelectedPitchSlot(slotIndex);
      setSelectedPoolCardId(null);
    }
  };

  const handlePoolRowSelect = (card: DraftCard) => {
    if (!isTurn || busyAction || rolling || !session?.currentDraw) return;
    const slots = session.currentDraw.eligibleSlotIndicesByCard[card.card_id] ?? [];
    if (slots.length === 0) return;

    // If user already tapped an eligible empty slot on the pitch, place immediately
    if (selectedPitchSlot !== null && slots.includes(selectedPitchSlot)) {
      void placeCardInSlot(card.card_id, selectedPitchSlot);
      return;
    }

    // Otherwise toggle selection (or auto-place if only 1 empty slot exists for that role, wait—letting user tap slot or click again is super tactile!)
    if (selectedPoolCardId === card.card_id) {
      setSelectedPoolCardId(null);
    } else {
      setSelectedPoolCardId(card.card_id);
      setSelectedPitchSlot(null);
    }
  };

  if (!session) {
    if (competitionTab === 'leagues' && leagueSetupOpen) {
      return <LeagueSetupView onBackToArena={() => setLeagueSetupOpen(false)} />;
    }
    return (
      <div className="surface-card panel-card" style={{ textAlign: 'center', padding: '3rem' }}>
        <button type="button" className="btn btn-primary" disabled={busyAction}
          onClick={() => {
            if (competitionTab === 'leagues') setLeagueSetupOpen(true);
            else void startNewGame({ competition });
          }}>Start a draft</button>
      </div>
    );
  }
  if (session.friendRoomCode && !room) return <p role="status">Reconnecting to your room…</p>;
  if (room?.status === 'lobby' && managedRoom) return <RoomSetup key={session.sessionId} room={room} draft={session} />;
  if (room && freeRoom && !session.freeSquads?.length) return <FreeModeView key={session.sessionId} room={room} />;

  const setupLocked = session.setupLocked ?? Boolean(session.currentDraw || session.draftedPlayerIds.length);
  if (!managedRoom && !setupLocked) return <DraftSetupPanel key={session.sessionId} draft={session} />;

  if (session.historicalClub) return (
    <section className="surface-card panel-card">
      <h1 className="font-display">{session.teamName}</h1>
      <p>{session.season?.competitionName ?? session.season?.name} · {session.season?.edition}</p>
      <p>{session.season?.inProgress
        ? 'Simulate a full season using the current fixture list and available player records.'
        : 'Simulate the season using its fixture list, available player records and club results.'}</p>
      {session.season?.rosterEvidence === 'results' && <p>Match events show the club when a player lineup is unavailable.</p>}
      <button type="button" className="btn btn-primary" disabled={busyAction}
        onClick={() => void launchSimulation()}>Simulate season</button>
      <button type="button" className="btn btn-secondary" onClick={() => setPracticeOpen(true)}>Tactics lab</button>
      {practiceOpen && <TacticsLabDialog session={session} onClose={() => setPracticeOpen(false)} />}
    </section>
  );

  const hideOvr = session.difficulty === 'from_memory';
  const LineupPlayerName = hideOvr ? 'span' : 'button';
  const freeMode = session.mode === 'free';
  const filledCount = session.telemetry.filledCount;
  const readyToSim = filledCount >= 11;
  const motion = draftMotion?.sessionId === session.sessionId ? draftMotion : undefined;
  const canHostKickoff = !session.friendRoomCode || (room?.roomCode === session.friendRoomCode && room.host);
  const canKickoff = !session.friendRoomCode || Boolean(canHostKickoff && room &&
    (managedRoom ? room.status === 'draft_complete' : room.members?.every(member => member.ready)));
  const fixedEdition = Boolean(session.season?.editionYear ||
    (session.draftRange && session.draftRange.from === session.draftRange.to));

  return (
    <div>
      {/* Competition Banner Strip */}
      <div className="comp-ribbon" data-comp={activeComp}>
        <div className="comp-ribbon-left">
          <span>{[session.season?.name, session.season?.edition].filter(Boolean).join(' · ') || compMeta.name}</span>
          {!!session.seedNumber && session.seedNumber > 0 && <span className="draft-seed font-mono">
            Seed #{session.seedNumber}
          </span>}
        </div>
        <div className="comp-ribbon-right">
          <span className="tabular-nums">
            {filledCount}/11 DRAFTED
          </span>
          <span>·</span>
          <span>{session.season ? `${session.season.teamCount} TEAMS` : `TARGET ${compMeta.perfectLabel}`}</span>
        </div>
      </div>

      <div className="draft-studio" data-comp={activeComp} data-celebrating={readyToSim && motion?.completed}>
        {/* LEFT COLUMN: Tactical Setup OR Drawn Squad Pool */}
        <aside className="draft-controls" aria-label="Squad controls and draft pool">
          {/* Pre-Roll Box */}
          {room && managedRoom && <RoomTurn room={room} seconds={seconds} />}
          {room && !managedRoom && <section className="surface-card panel-card room-inputs" aria-label="Room">
            <strong>{room.roomName} · <span className="font-mono">{room.roomCode}</span></strong>
            <span>{room.members?.length}/{room.capacity} managers · open slots filled by AI at kickoff</span>
            <RoomRoster room={room} />
            <div className="room-input-row">
              <button className="btn btn-sm" onClick={() => {
                void navigator.clipboard?.writeText(new URL(room.shareUrl, location.href).href).catch(() => undefined);
              }}>Copy invite</button>
              <RoomActions room={room} />
            </div>
          </section>}
          <p className="visually-hidden" role="status">
            {rolling ? 'Drawing a squad' : session.currentDraw && `${session.currentDraw.squad.team_name}, ${session.currentDraw.squad.edition} drawn`}
          </p>
          {showReel && roll && !readyToSim && <SquadDrawReel competition={activeComp} draw={roll.draw}
            durationMs={roll.durationMs} onSettled={() => finishRoll(roll)} />}
          {freeMode && !showReel && !readyToSim && isTurn && (
            <section className="surface-card panel-card free-draft-sources" aria-label="Free mode squads">
              <label>
                Shortlisted squads
                <select value={freeChoice} disabled={busyAction || rolling !== null || !session.freeSquads?.length}
                  onChange={event => {
                    setQueuedSquad({ pick: filledCount, value: event.target.value });
                    setSelectedPoolCardId(null);
                  }}>
                  <option value="" disabled>Choose a squad</option>
                  {!!session.freeSquads?.length && <option value="random">Random</option>}
                  {session.freeSquads?.map(squad => <option key={squad.squad_id} value={squad.squad_id}>
                    {squad.team_name} · {squad.edition}
                  </option>)}
                </select>
              </label>
              <button type="button" className="btn btn-primary squad-roll-btn" disabled={!freeChoice || busyAction || rolling !== null}
                data-rolling={rolling === 'initial'} onClick={() => void requestRoll('initial')}>
                <span>{rolling === 'initial' ? 'Rolling squad…' : t('draft.rollButton')}</span>
                <Dices size={20} aria-hidden="true" />
              </button>
              {!session.freeSquads?.length && <button type="button" className="btn btn-sm" onClick={() => setView('free')}>
                Choose a shortlist
              </button>}
            </section>
          )}
          {!showReel && !freeMode && !session.currentDraw && !readyToSim && isTurn && (
            <section className="surface-card panel-card draft-roll-card" aria-label="Squad draw">
              <button
                type="button"
                className="btn btn-primary btn-lg squad-roll-btn"
                disabled={busyAction || rolling !== null}
                data-rolling={rolling === 'initial'}
                onClick={() => void requestRoll('initial')}
              >
                <span>{rolling === 'initial' ? 'Rolling squad…' : t('draft.rollButton')}</span>
                <Dices size={20} aria-hidden="true" />
              </button>
            </section>
          )}

          {/* Active Drawn Squad + Re-roll + Player Pool */}
          {!showReel && session.currentDraw && !switchingSquad && !readyToSim && (
            <>
              <div className="surface-card panel-card squad-draw-card" key={session.currentDraw.rollNumber}
                data-revealed={revealedRoll?.sessionId === session.sessionId && revealedRoll.rollNumber === session.currentDraw.rollNumber}>
                <div className="drawn-squad-heading reveal-squad" key={session.currentDraw.squad.squad_id}>
                  <div>
                    <div className="section-kicker">{freeMode ? 'Squad roster' : 'Drawn'} · Pick {filledCount + 1} of 11</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', marginTop: '0.35rem' }}>
                      <TeamBadge
                        teamCode={session.currentDraw.squad.team_code}
                        countryCode={session.currentDraw.squad.country_code}
                        competition={activeComp}
                        size={30}
                      />
                      <div>
                        <h2
                          className="font-display drawn-squad-name"
                        >
                          {session.currentDraw.squad.team_name}
                        </h2>
                        <div
                          className="font-mono drawn-squad-edition"
                        >
                          {isNationalCup(activeComp) ? 'Cup' : 'Season'} {session.currentDraw.squad.edition}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {!freeMode && <div
                  style={{
                    marginTop: '0.85rem',
                    paddingTop: '0.75rem',
                    borderTop: '1px solid var(--border-subtle)',
                  }}
                >
                  <div
                    className="section-kicker"
                    style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.45rem' }}
                  >
                    <span>Reroll squad</span>
                    <span className="tabular-nums">
                      {session.currentDraw.rerollsRemaining} Left
                    </span>
                  </div>
                  <div className="reroll-grid">
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary squad-roll-btn"
                      disabled={session.currentDraw.rerollsRemaining <= 0 || busyAction || rolling !== null || !isTurn}
                      data-rolling={rolling === 'another_team'}
                      onClick={() => void requestRoll('another_team')}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>{t('draft.anotherTeam')}</span>
                    </button>
                    {!fixedEdition && <button
                      type="button"
                      className="btn btn-sm btn-secondary squad-roll-btn"
                      disabled={session.currentDraw.rerollsRemaining <= 0 || busyAction || rolling !== null || !isTurn}
                      data-rolling={rolling === 'another_edition'}
                      onClick={() => void requestRoll('another_edition')}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>{t('draft.anotherEdition')}</span>
                    </button>}
                  </div>
                </div>}
              </div>

              {/* Player Pool */}
              <div className="surface-card panel-card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    marginBottom: '0.55rem',
                  }}
                >
                  <span className="section-kicker">{t('draft.pickPlayer')}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ minBlockSize: '1.65rem', padding: '0.15rem 0.45rem', fontSize: '0.72rem' }}
                    onClick={() => {
                      if (sortKey === 'ovr') {
                        setSortAsc((prev) => !prev);
                      } else {
                        setSortKey('ovr');
                        setSortAsc(false);
                      }
                    }}
                  >
                    <ArrowUpDown size={12} aria-hidden="true" />
                    <span>{hideOvr ? 'Name' : sortKey.toUpperCase()}</span>
                  </button>
                </div>

                {/* Filter bar */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginBottom: '0.5rem' }}>
                  {(['ALL', 'ELIGIBLE', 'GK', 'DF', 'MF', 'FW'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className="option-chip"
                      style={{
                        minBlockSize: '1.75rem',
                        padding: '0.15rem 0.45rem',
                        fontSize: '0.7rem',
                      }}
                      aria-pressed={posFilter === f && selectedPitchSlot === null}
                      onClick={() => {
                        setSelectedPitchSlot(null);
                        setPosFilter(f);
                      }}
                    >
                      {f === 'ELIGIBLE' ? 'Open Slots' : f}
                    </button>
                  ))}
                </div>

                <search style={{ display: 'block', marginBottom: '0.55rem' }}>
                  <label htmlFor="pool-search-input" className="visually-hidden">
                    Filter drawn players by name
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Search
                      size={14}
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        insetInlineStart: '0.6rem',
                        insetBlockStart: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--ink-muted)',
                      }}
                    />
                    <input
                      id="pool-search-input"
                      type="search"
                      placeholder="Filter player..."
                      value={poolSearch}
                      onChange={(e) => setPoolSearch(e.target.value)}
                      style={{
                        inlineSize: '100%',
                        padding: '0.38rem 0.6rem 0.38rem 1.95rem',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-surface)',
                        fontSize: 'var(--form-control-font-size, 0.82rem)',
                      }}
                    />
                  </div>
                </search>

                <div className="pool-scroll reveal-squad" key={session.currentDraw.squad.squad_id} role="list" aria-label="Rolled squad players">
                  {filteredPoolCards.map((card) => {
                    const eligible =
                      session.currentDraw?.eligibleSlotIndicesByCard[card.card_id] ?? [];
                    const alreadyDrafted = session.draftedPlayerIds.includes(card.player_id);
                    const isEligible = eligible.length > 0 && !alreadyDrafted;
                    const chemPreview =
                      session.currentDraw?.previewChemistryByCard[card.card_id] ?? 0;
                    const isSelected = selectedPoolCardId === card.card_id;
                    const shirt = card.shirt_numbers[0];

                    return (
                      <div
                        key={card.card_id}
                        role="listitem"
                        data-inspectable={!hideOvr}
                        className={[
                          'pool-row',
                          'draft-player-card',
                          !hideOvr && card.legend ? 'legend-card' : '',
                          isSelected ? 'is-selected' : '',
                          !isEligible ? 'is-disabled' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        <button
                          type="button"
                          className="pool-select-btn"
                          disabled={!isEligible || busyAction || rolling !== null || !isTurn}
                          aria-pressed={isSelected}
                          onClick={() => handlePoolRowSelect(card)}
                        >
                          <span className="pool-shirt font-mono tabular-nums">{shirt ? `#${shirt}` : ''}</span>
                          <span className="pool-player">
                            <strong>{card.player_name}</strong>
                            <span className="pool-player-meta">
                              <PlayerPositions card={card} />
                              {chemPreview > 0 && <span className="pool-chemistry">
                                <Link2 size={11} aria-hidden="true" />+{chemPreview}
                              </span>}
                            </span>
                            {!isEligible && <small>{alreadyDrafted ? 'Already in XI' : 'No open slot'}</small>}
                          </span>
                          {!hideOvr && <span className="ovr-badge" aria-label={`OVR ${card.ovr}`}>{card.ovr}</span>}
                        </button>

                        {!hideOvr && <button
                          type="button"
                          className="icon-pill-btn"
                          style={{
                            minInlineSize: '1.85rem',
                            minBlockSize: '1.85rem',
                            padding: 0,
                          }}
                          aria-label={`Inspect scouting dossier for ${card.player_name}`}
                          onClick={() => setInspectedCard(card)}
                        >
                          <Info size={13} aria-hidden="true" />
                        </button>}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* XI Complete State in Left Column */}
          {readyToSim && (
            <div className="surface-card panel-card xi-complete-card">
              <header className="xi-complete-header" role="status">
                <div className="xi-complete-tally font-display tabular-nums">
                  {filledCount}<span>/11</span>
                </div>
                <span className="xi-complete-check"><Check size={23} strokeWidth={2.6} aria-hidden="true" /></span>
                <h2 className="font-display">Ready for Kickoff</h2>
              </header>
              {session.friendRoomCode && !canKickoff && <p className="xi-complete-wait">
                {room?.host ? 'Waiting for every manager to finish drafting.' : 'Waiting for the host to start.'}
              </p>}
              {!!session.startingFamiliarity && <p>{session.startingFamiliarity} matches together carried over.</p>}
              {canHostKickoff && <button
                type="button"
                className="btn btn-primary btn-lg xi-kickoff-btn"
                disabled={busyAction || !canKickoff}
                onClick={() => void launchSimulation()}
              >
                <Play size={18} aria-hidden="true" />
                <span>{session.season ? 'Lock XI & Simulate Season' : t('draft.lockAndSimulate')}</span>
              </button>}
              <button type="button" className="btn btn-secondary" disabled={busyAction}
                onClick={() => setPracticeOpen(true)}>Tactics lab</button>
              {session.status === 'ready_to_simulate' && <button
                type="button"
                className="btn btn-sm"
                disabled={busyAction}
                onClick={() => void restartDraft()}
              >
                Restart Fresh Draft
              </button>}
            </div>
          )}
        </aside>
        {practiceOpen && <TacticsLabDialog key={session.sessionId} session={session}
          onClose={() => setPracticeOpen(false)} />}

        {/* CENTER COLUMN: Interactive Tactical Pitch */}
        <section className="pitch-column" aria-label="Tactical Pitch Builder">
          <div className="pitch-telemetry-ribbon">
            <div className="draft-tactics-summary">
              <span className="pos-pill" style={{ background: 'var(--ink-primary)', color: 'var(--bg-surface)' }}>
                {session.formation}
              </span>
              <span>{styleLabel}</span>
              <span className="draft-playstyle-summary">{PLAYSTYLES[session.style].find(([id]) => id === session.playstyle)?.[1]}</span>
              <span style={{ color: 'var(--ink-muted)' }}>·</span>
              <span>{session.difficulty === 'classic' ? 'Classic' : 'From Memory'}</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Sparkles size={14} color="var(--wc-accent)" aria-hidden="true" />
              <span className="tabular-nums">
                {session.telemetry.activeEdges.length} Chemistry{' '}
                {session.telemetry.activeEdges.length === 1 ? 'Link' : 'Links'}
              </span>
            </div>
          </div>

          <TacticalPitch
            key={session.sessionId}
            competition={activeComp}
            formation={session.formation}
            slots={session.slots}
            difficulty={session.difficulty}
            activeEdges={session.telemetry.activeEdges}
            eligibleSlotIndices={eligibleSlotIndices}
            moveTargetIndices={moveTargets}
            selectedSlotIndex={selectedPitchSlot}
            onSlotClick={handlePitchSlotClick}
            animatedSlotIndices={motion?.slots}
          />

          {/* Bottom Pitch Instruction / Action Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              padding: '0.55rem 0.85rem',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              fontSize: '0.82rem',
            }}
          >
            <span style={{ color: 'var(--ink-secondary)' }}>
              {selectedCard
                ? `Tap a highlighted slot to place ${selectedCard.player_name}`
                : selectedPitchSlot !== null
                  ? selectedLineupCard
                    ? moveTargets.length
                      ? `Move ${selectedLineupCard.player_name} to a highlighted position, or tap again to ${hideOvr ? 'deselect' : 'inspect'}`
                      : `Tap ${selectedLineupCard.player_name} again to ${hideOvr ? 'deselect' : 'inspect'}`
                    : `Filtering pool for ${formationCfg.slots[selectedPitchSlot]?.role} — pick a player on the left`
                  : t('draft.tapGuidance')}
            </span>

            {readyToSim && canHostKickoff && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyAction || !canKickoff}
                onClick={() => void launchSimulation()}
              >
                Simulate →
              </button>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Live Box Score & Lineup Telemetry */}
        <aside className="surface-card panel-card draft-boxscore-col" aria-label="Live squad box score">
          <div className="draft-boxscore-heading">
            <div>
              <div className="section-kicker">
                {t('draft.boxScore')} · {filledCount}/11
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)' }}>
                {session.telemetry.chemistryBonus !== 0
                  ? `${session.telemetry.chemistryBonus > 0 ? '+' : ''}${session.telemetry.chemistryBonus} Chemistry effect`
                  : 'Link teammates for bonus'}
              </div>
            </div>
            {!hideOvr && <div className="draft-summary-ovr font-display tabular-nums">
              {session.telemetry.overallRating ?? '—'} <small>OVR</small>
            </div>}
          </div>

          {/* Tactical Strength Meters */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBlock: '0.9rem' }}>
            {[
              {
                label: t('draft.attack'),
                val: session.telemetry.attackRating,
                color: 'var(--cta-primary)',
              },
              {
                label: t('draft.midfield'),
                val: session.telemetry.midfieldRating,
                color: 'var(--wc-accent)',
              },
              {
                label: t('draft.defense'),
                val: session.telemetry.defenseRating,
                color: 'var(--ink-primary)',
              },
              {
                label: t('draft.chemistry'),
                val: session.telemetry.chemistryScore,
                color: 'var(--success)',
                alwaysShow: true,
                scale: '/100',
              },
            ].filter(bar => !hideOvr || bar.alwaysShow).map((bar) => {
              const displayVal = bar.val;
              return (
                <div key={bar.label} className="stat-meter">
                  <div className="draft-meter-heading">
                    <span className="draft-meter-label">
                      <span className="section-kicker">{bar.label}</span>
                      {bar.alwaysShow && <button type="button" className="chemistry-info-button" aria-label="How draft chemistry is calculated"
                        aria-haspopup="dialog" onClick={() => setChemistryOpen(true)}><Info size={16} aria-hidden="true" /></button>}
                    </span>
                    <span className="font-mono tabular-nums">{displayVal ?? '—'}{displayVal !== null && bar.scale}</span>
                  </div>
                  <div className="stat-meter-track">
                    <div
                      className="stat-meter-fill"
                      style={{
                        inlineSize: `${displayVal ?? 0}%`,
                        background: bar.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* 11-Row Slot List */}
          <div>
            <p className="section-kicker" style={{ marginBottom: '0.35rem' }}>
              Matchday Lineup
            </p>
            <div>
              {session.slots.map((slot) => (
                <div key={`${slot.slotIndex}:${slot.card?.card_id ?? 'empty'}`} className="lineup-row"
                  data-arriving={motion?.slots.includes(slot.slotIndex)} data-rating-visible={!hideOvr}>
                  <span className="font-mono" style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--ink-muted)' }}>
                    {slot.role}
                  </span>
                  {slot.card ? (
                    <>
                      <LineupPlayerName
                        type={hideOvr ? undefined : 'button'}
                        className="lineup-player-name"
                        onClick={hideOvr ? undefined : () => setInspectedCard(slot.card)}
                      >
                        {slot.card.player_name}{' '}
                        <span style={{ fontSize: '0.7rem', color: 'var(--ink-muted)', fontWeight: 500 }}>
                          {session.season ? slot.card.team_name : slot.card.team_code}
                        </span>
                      </LineupPlayerName>
                      {!hideOvr && <span className="font-mono tabular-nums" style={{ fontWeight: 800, color: 'var(--cta-primary)' }}>
                        {slot.card.ovr}
                      </span>}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        style={{
                          background: 'transparent',
                          border: 0,
                          padding: 0,
                          textAlign: 'start',
                          color: 'var(--ink-muted)',
                        }}
                        onClick={() => handlePitchSlotClick(slot.slotIndex, null)}
                      >
                        —
                      </button>
                      {!hideOvr && <span style={{ color: 'var(--ink-muted)' }}>
                        <ArrowLeftRight size={12} aria-hidden="true" style={{ opacity: 0.35 }} />
                      </span>}
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
      {chemistryOpen && <ChemistryBreakdownDialog telemetry={session.telemetry} onClose={() => setChemistryOpen(false)} />}
    </div>
  );
};
