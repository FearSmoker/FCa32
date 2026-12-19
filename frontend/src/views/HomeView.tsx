import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LockKeyhole, Shuffle, Swords } from 'lucide-react';
import { gameApi } from '../api';
import { communityApi } from '../api/community';
import { ApiClientError } from '../api/httpClient';
import { userFacingError } from '../api/userFacingError';
import { COMPETITIONS_META, FORMATIONS } from '../config/brand';
import { buildShowcaseLineup } from '../config/showcaseLineup';
import { useGame } from '../state/GameContext';
import { useAccount } from '../state/AccountContext';
import type { ArchiveSquadDetailResponse } from '../types/api';
import type { ActiveSlotChemistryEdge, CompetitionTab, DraftSlotAssignment, DraftSquad, FormationId, TournamentSticker } from '../types/game';
import { ShowcasePitch } from '../components/pitch/ShowcasePitch';
import { StadiumFloodlights } from '../components/StadiumFloodlights';
import { RunFlow } from '../components/RunFlow';
import { CompetitionTickets, FreeModeIcon, RollControl, SquadProgress } from '../components/MatchdayControls';
import { ChampionshipSticker } from '../components/ChampionshipSticker';
import { AppDialog } from '../components/overlays/AppDialog';
const CompetitionTrophy = lazy(() => import('../components/icons/CompetitionTrophy'));


function reelNeighbor<T>(items: readonly T[], index: number, offset: number): T | undefined {
  if (!items.length || (items.length === 1 && index === 0)) return;
  const next = index < 0 ? (offset < 0 ? items.length - 1 : 0) : (index + offset + items.length) % items.length;
  return items[next];
}

export function HomeView() {
  const { competition, competitionTab, setCompetitionTab, catalogId, leagueChoice, bootstrap, bootstrapLoading,
    startNewGame, busyAction, setFriendsLobbyMode, setFreeModeOpen, inspectedCard, setInspectedCard, setView, session, refreshBootstrap, t } = useGame();
  const { state: account, setProfileOpen } = useAccount();
  const accountId = account?.user?.id;
  const inLeague = competitionTab === 'leagues';
  const daily = inLeague ? undefined : bootstrap?.dailyChallenges[competition];
  const league = inLeague ? bootstrap?.leagues?.find(item => item.id === catalogId) : undefined;
  const domesticLeagueCount = bootstrap?.leagues?.filter(item => item.id !== 'archive').length ?? 0;
  const domesticLeague = inLeague && catalogId !== 'archive';
  const showcase = domesticLeague ? undefined : bootstrap?.showcaseLineups[competitionTab];
  const activeMeta = COMPETITIONS_META[competition];
  const [preview, setPreview] = useState<ArchiveSquadDetailResponse>();
  const [defaultRoster, setDefaultRoster] = useState<ArchiveSquadDetailResponse>();
  const [shape, setShape] = useState<FormationId>();
  const [reelSquads, setReelSquads] = useState<DraftSquad[]>([]);
  const initialEdition = leagueChoice.editionYear ?? league?.editionYear;
  const catalogKey = `${catalogId}:${leagueChoice.editionYear ?? ''}`;
  const [previewCatalog, setPreviewCatalog] = useState(catalogKey);
  const [lookup, setLookup] = useState<{ edition?: number; squad?: DraftSquad } | undefined>(() => domesticLeague
    ? { edition: initialEdition } : undefined);
  const [notice, setNotice] = useState('');
  if (previewCatalog !== catalogKey) {
    setPreviewCatalog(catalogKey);
    setPreview(undefined);
    setDefaultRoster(undefined);
    setShape(undefined);
    setReelSquads([]);
    setLookup(domesticLeague ? { edition: initialEdition } : undefined);
    setNotice('');
  }
  const start = () => inLeague ? setView('league-setup') : void startNewGame({ competition });
  const showcaseId = showcase?.squadId;
  const activeDailyResult = daily && session?.dailyChallengeId === daily.challengeId && session.status === 'completed'
    ? session.sessionId : undefined;
  const dailyResultId = daily?.completedSessionId ?? activeDailyResult;
  const [openDailyResultId, setOpenDailyResultId] = useState<string>();
  const [dailyResult, setDailyResult] = useState<TournamentSticker>();
  const [dailyResultError, setDailyResultError] = useState('');

  useEffect(() => {
    const refresh = () => { if (!document.hidden) void refreshBootstrap(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refreshBootstrap]);

  useEffect(() => {
    if (!daily?.dateUtc) return;
    const nextDay = Date.parse(daily.dateUtc + 'T00:00:00Z') + 86_400_000;
    const timer = window.setTimeout(() => void refreshBootstrap(), Math.max(1000, nextDay - Date.now()));
    return () => window.clearTimeout(timer);
  }, [daily?.dateUtc, refreshBootstrap]);

  useEffect(() => {
    if (!openDailyResultId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void gameApi.getTournamentSticker(openDailyResultId, signal).catch(error => {
      if (accountId && error instanceof ApiClientError && error.status === 404) {
        return communityApi.sticker(openDailyResultId, signal);
      }
      throw error;
    }).then(result => {
      if (!signal.aborted) setDailyResult(result);
    }).catch(error => {
      if (!signal.aborted) setDailyResultError(userFacingError(error, 'Could not load the daily challenge result.'));
    });
    return () => controller.abort();
  }, [openDailyResultId, accountId]);

  useEffect(() => {
    if (!showcaseId) return;
    const controller = new AbortController();
    void gameApi.getArchiveSquadDetail(showcaseId, controller.signal).then(result => {
      if (!controller.signal.aborted) setDefaultRoster(result);
    }).catch(() => { /* The starting XI stays available if the full roster fails to load. */ });
    return () => controller.abort();
  }, [showcaseId]);

  useEffect(() => {
    if (!lookup) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const filters = { competition, catalogId: inLeague ? catalogId : undefined, editionYear: lookup?.edition, playable: true, pageSize: 12 };
        const items = lookup?.squad ? [lookup.squad] : await (async () => {
          const first = await gameApi.queryArchiveSquads(filters, signal);
          const pages = Math.max(1, Math.ceil(first.total / first.pageSize));
          const page = 1 + Math.floor(Math.random() * pages);
          return page === 1 ? first.items : (await gameApi.queryArchiveSquads({ ...filters, page }, signal)).items;
        })();
        const offset = Math.floor(Math.random() * items.length);
        for (const choice of [...items.slice(offset), ...items.slice(0, offset)]) {
          const next = await gameApi.getArchiveSquadDetail(choice.squad_id, signal);
          if (signal.aborted) return;
          if (!next.compatibleFormations.some(item => buildShowcaseLineup(next.cards, item))) continue;
          setPreview(next);
          if (!lookup?.squad) setReelSquads(items);
          setShape(undefined);
          return;
        }
        setNotice('No complete XI was available for this roll. Try another squad or edition.');
      } catch {
        if (!signal.aborted) setNotice('Could not load a squad preview. Try another roll or edition.');
      } finally {
        if (!signal.aborted) setLookup(undefined);
      }
    }
    void load();
    return () => controller.abort();
  }, [lookup, competition, inLeague, catalogId]);

  const roster = preview ?? defaultRoster;
  const lineups = useMemo(() => {
    const full = new Map<FormationId, DraftSlotAssignment[]>();
    if (roster) {
      for (const item of roster.compatibleFormations) {
        const lineup = buildShowcaseLineup(roster.cards, item);
        if (lineup) full.set(item, lineup);
      }
    }
    if (!preview && showcase?.cards.length === 11) {
      const slots = FORMATIONS[showcase.formation].slots;
      full.set(showcase.formation, showcase.cards.map(({ slotIndex, card }, index) => ({
        ...slots[slotIndex], card, pickOrder: index + 1,
      })));
    }
    return full;
  }, [preview, roster, showcase]);
  const fallback = showcase?.formation ?? '4-3-3';
  const formation = shape && lineups.has(shape) ? shape : lineups.has(fallback) ? fallback : lineups.keys().next().value ?? fallback;
  const slots = lineups.get(formation) ?? [];

  // The preview comes from a single roster. Draw its closest teammate links.
  const edges = useMemo(() => {
    const positions = FORMATIONS[formation].slots;
    const occupied = slots.filter(slot => slot.card);
    const links: ActiveSlotChemistryEdge[] = [];
    function link(from: DraftSlotAssignment | undefined, to: DraftSlotAssignment | undefined) {
      if (!from?.card || !to?.card) return;
      if (links.some(edge => (edge.fromSlotIndex === from.slotIndex && edge.toSlotIndex === to.slotIndex) ||
        (edge.fromSlotIndex === to.slotIndex && edge.toSlotIndex === from.slotIndex))) return;
      links.push({ fromSlotIndex: from.slotIndex, toSlotIndex: to.slotIndex, fromPlayerId: from.card.player_id,
        toPlayerId: to.card.player_id, sharedMatches: 0, tier: 'edition' });
    }
    for (const from of occupied) {
      const origin = positions[from.slotIndex];
      const neighbors = occupied.filter(to => to.slotIndex !== from.slotIndex).sort((a, b) => {
        const distance = ({ slotIndex }: DraftSlotAssignment) => Math.hypot(positions[slotIndex].x - origin.x, positions[slotIndex].y - origin.y);
        return distance(a) - distance(b);
      });
      neighbors.slice(0, 2).forEach(to => link(from, to));
    }
    if (formation === '3-2-5') {
      const pivots = occupied.filter(slot => slot.role === 'DM');
      const insideForwards = occupied.filter(slot => slot.role === 'CF');
      // Connect each pivot to its inside forward in the same squad preview.
      pivots.forEach((pivot, i) => link(pivot, insideForwards[i]));
    }
    return links;
  }, [slots, formation]);

  const firstCard = showcase?.cards[0]?.card;
  const name = preview?.squad.team_name ?? firstCard?.team_name;
  const edition = preview?.squad.edition ?? firstCard?.edition;
  const editions = inLeague && league?.editions
    ? league.editions.map(item => ({ edition_year: item.editionYear!, edition: item.edition! }))
    : bootstrap?.competitions.find(item => item.competition === competition)?.draftEditions ?? [];
  const currentSession = session && (inLeague ? Boolean(session.season) : !session.season && session.competition === competition) ? session : null;
  const filled = currentSession?.telemetry.filledCount ?? 0;
  const resume = () => {
    if (!currentSession) start();
    else setView(currentSession.status === 'completed' ? 'sticker' : currentSession.status === 'simulating' ? 'simulation' : 'draft');
  };
  const resumeLabel = currentSession?.status === 'completed' ? 'View results' : currentSession?.status === 'simulating' ? 'Resume campaign'
    : filled === 11 ? 'XI complete' : currentSession ? 'Resume your XI' : 'Start your XI';
  const readyForKickoff = currentSession?.status === 'ready_to_simulate' && !currentSession.friendRoomCode;
  const selectPreview = (edition?: number) => { setNotice(''); setLookup({ edition }); };
  const formationOptions = lineups.size ? [...lineups.keys()] : [formation];
  const editionOptions = [...editions].reverse();
  const currentYear = preview?.squad.edition_year ?? firstCard?.edition_year;
  useEffect(() => {
    if (currentYear === undefined) return;
    const controller = new AbortController();
    void gameApi.queryArchiveSquads({
      competition, catalogId: inLeague ? catalogId : undefined, editionYear: currentYear, playable: true, pageSize: 18,
    }, controller.signal).then(({ items }) => {
      if (!controller.signal.aborted) setReelSquads(items);
    }).catch(() => { /* The random squad control remains available. */ });
    return () => controller.abort();
  }, [competition, inLeague, catalogId, currentYear]);
  const editionIndex = editionOptions.findIndex(item => item.edition_year === currentYear);
  const formationIndex = formationOptions.indexOf(formation);
  const competitionName = inLeague ? league?.name ?? 'Leagues' : activeMeta.shortName;
  const competitionOptions = (bootstrap?.competitions ?? []).map(item => [item.competition, COMPETITIONS_META[item.competition].shortName] as const);
  const competingPacks = bootstrap?.leagues?.length ? [...competitionOptions, ['leagues', 'Leagues'] as const] : competitionOptions;
  const currentSquadId = preview?.squad.squad_id ?? showcaseId;
  const nearbySquads = reelSquads.filter(squad => squad.edition_year === currentYear);
  const squadIndex = nearbySquads.findIndex(squad => squad.squad_id === currentSquadId);
  const competitionIndex = competingPacks.findIndex(([id]) => id === competitionTab);
  function squadStep(offset: number) {
    const squad = reelNeighbor(nearbySquads, squadIndex, offset);
    if (!squad) return;
    setNotice('');
    setLookup({ squad });
  }

  return <div className="home-stack matchday-home">
    <section className="matchday-stage" aria-labelledby="hero-heading">
      <h1 id="hero-heading" className="hero-headline">
        {t('hero.title.1')}<br />{t('hero.title.2')}<br />{inLeague ? 'Play the season.' : t('hero.title.3')}
      </h1>
      <p className="hero-lead">{inLeague
        ? 'Build an XI from historical club squads and take it through a full domestic league season.'
        : 'Roll historic squads, connect players who were teammates, and take your XI through the knockouts.'}</p>
      <div className="matchday-competitions"><CompetitionTickets /></div>
      <div className="hero-showcase">
        <div className="hero-showcase-caption">
          <div><h2 className="font-display">{[name, edition].filter(Boolean).join(', ') || showcase?.teamLabel || 'Historical XI'}</h2>
            <p className="hero-showcase-hint">Tap a sticker to see the player</p></div>
          {!!edges.length && <span className="showcase-legend">Played together</span>}
        </div>
        {slots.length ? <div className="showcase-field"><StadiumFloodlights /><ShowcasePitch key={currentSquadId} competition={competition} formation={formation} slots={slots}
          edges={edges} team={name ?? 'Historical XI'} selectedCard={inspectedCard} onPlayerClick={setInspectedCard} /></div>
          : <div className="surface-card hero-showcase-placeholder" role="status">
            {bootstrapLoading ? 'Loading archive showcase…' : 'Showcase unavailable'}
          </div>}
      </div>
      <div className="showcase-console">
        <div className="showcase-reels" data-spinning={Boolean(lookup || busyAction)}>
          <PreviewReel label="Competition reel" value={competitionName}
            before={reelNeighbor(competingPacks, competitionIndex, -1)?.[1]} after={reelNeighbor(competingPacks, competitionIndex, 1)?.[1]}
            onStep={offset => {
              const next = reelNeighbor(competingPacks, competitionIndex, offset);
              if (next) setCompetitionTab(next[0]);
            }}>
            <select aria-label="Preview competition" value={competitionTab}
              onChange={event => setCompetitionTab(event.target.value as CompetitionTab)}>
              {competingPacks.length ? competingPacks.map(([id, label]) =>
                <option value={id} key={id}>{id === competitionTab ? competitionName : label}</option>) :
                <option value={competitionTab}>{competitionName}</option>}
            </select>
          </PreviewReel>
          <PreviewReel label="Squad reel" value={currentSquadId}
            before={reelNeighbor(nearbySquads, squadIndex, -1)?.team_name}
            after={reelNeighbor(nearbySquads, squadIndex, 1)?.team_name} onStep={squadStep} disabled={Boolean(lookup) || !bootstrap}>
            <button type="button" disabled={Boolean(lookup) || !bootstrap} aria-label="Change squad" onClick={() => selectPreview()}>
              <Shuffle size={11} aria-hidden="true" />{name ?? 'Any squad'}
            </button>
          </PreviewReel>
          <PreviewReel label="Edition reel" value={edition}
            before={reelNeighbor(editionOptions, editionIndex, -1)?.edition}
            after={reelNeighbor(editionOptions, editionIndex, 1)?.edition} disabled={Boolean(lookup)}
            onStep={offset => {
              const next = reelNeighbor(editionOptions, editionIndex, offset);
              if (next) selectPreview(next.edition_year);
            }}>
            {!editions.length ? <strong>{edition ?? '—'}</strong> :
              <select aria-label="Preview edition" disabled={Boolean(lookup)} value={currentYear ?? ''}
                onChange={event => selectPreview(Number(event.target.value) || undefined)}>
                <option value="">Any year</option>
                {editionOptions.map(item => <option key={item.edition_year} value={item.edition_year}>{item.edition}</option>)}
              </select>}
          </PreviewReel>
          <PreviewReel label="Formation reel" value={formation}
            before={reelNeighbor(formationOptions, formationIndex, -1)} after={reelNeighbor(formationOptions, formationIndex, 1)}
            disabled={Boolean(lookup)} onStep={offset => {
              const next = reelNeighbor(formationOptions, formationIndex, offset);
              if (next) setShape(next);
            }}>
            <select aria-label="Preview formation" value={formation} disabled={Boolean(lookup) || !lineups.size}
              onChange={event => setShape(event.target.value as FormationId)}>
              {formationOptions.map(item => <option key={item}>{item}</option>)}
            </select>
          </PreviewReel>
          <p className="reel-hint">Spin a reel to explore the archive.</p>
          {(lookup || notice) && <p className="showcase-feedback" role="status">{lookup ? 'Loading squad preview…' : notice}</p>}
        </div>
        <RollControl className="showcase-roll" onClick={start} disabled={busyAction} rolling={busyAction} />
      </div>
      {daily && <section className="matchday-ticket" aria-label="Daily challenge" data-played={Boolean(dailyResultId)}>
        <div className="matchday-ticket-copy"><h2 className="font-display">{daily.title}</h2>
          <p>{dailyResultId ? daily.bonusAchieved === true ? 'Bonus mission achieved. Come back tomorrow for a new draw.'
            : daily.bonusAchieved === false ? 'Run completed. Bonus mission missed.' : 'Come back tomorrow for a new draw.' :
            `Today’s challenge: ${daily.bonusMission.charAt(0).toLowerCase() + daily.bonusMission.slice(1)}. ${daily.formation}, closes at ${daily.closesAtUtc.match(/T(\d{2}:\d{2})/)?.[1] ?? '23:59'} UTC.`}</p>
          {daily.playedCount > 0 && <small>{daily.playedCount.toLocaleString()} played</small>}
        </div>
        <div className="matchday-ticket-stub">
          {dailyResultId ? <button type="button" className="daily-played-stamp" aria-label="View daily challenge results"
            onClick={() => {
              if (dailyResultId === activeDailyResult) setView('sticker');
              else {
                setDailyResult(undefined);
                setDailyResultError('');
                setOpenDailyResultId(dailyResultId);
              }
            }}>Completed</button> : <>
          <time dateTime={daily.dateUtc}>{new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(daily.dateUtc))}</time>
          <button type="button" className="btn btn-dark btn-sm" disabled={busyAction} onClick={() => void startNewGame({
            competition: daily.competition, mode: 'daily', formation: daily.formation, style: daily.style, difficulty: daily.difficulty,
            seed: daily.seed, dailyChallengeId: daily.challengeId,
          })}>Play daily</button></>}
        </div>
      </section>}
      <AppDialog open={Boolean(openDailyResultId)} onClose={() => setOpenDailyResultId(undefined)}
        title="Daily challenge result" titleId="daily-result-title" maxWidth="700px">
        {dailyResult ? <ChampionshipSticker sticker={dailyResult} /> :
          dailyResultError ? <p role="alert">{dailyResultError}</p> : <p role="status">Loading your result…</p>}
      </AppDialog>
      <div className="matchday-actions">
        <button type="button" className="matchday-friends" onClick={() => setFriendsLobbyMode('standard')}>
          <span className="friend-discs" aria-hidden="true"><b>You</b><b>+1</b></span>
          <span><strong>{t('hero.withFriends')}</strong><small>Make a room and draft with friends</small></span>
        </button>
        <button type="button" className="matchday-free" onClick={() => setFreeModeOpen(true)}>
          <FreeModeIcon />
          <span><strong>{t('hero.freeMode')}</strong><small>Pick your squads from the archive</small></span>
        </button>
        <button type="button" className="squad-progress" disabled={busyAction} onClick={resume}
          aria-label={readyForKickoff ? 'XI complete. Continue to kickoff' : undefined}>
          <SquadProgress filled={filled} label={resumeLabel} />
          {readyForKickoff && <span className="squad-progress-kickoff" aria-hidden="true">Kick off</span>}
        </button>
      </div>
      <div className="hub-battle">
        <button type="button" className="hub-battle-button" disabled={!accountId} onClick={() => setView('battle')}>
          {accountId ? <Swords size={24} aria-hidden="true" /> : <LockKeyhole size={24} aria-hidden="true" />}
          <span><strong>VS Battle</strong><small>{accountId ? 'Draft and play one-on-one' : 'Sign in to play'}</small></span>
        </button>
        {!accountId && <button type="button" className="btn btn-sm" onClick={() => setProfileOpen(true)}>Sign in</button>}
      </div>
    </section>
    <section className="matchday-packs" aria-labelledby="packs-heading">
      <div className="matchday-section-heading">
        <h2 id="packs-heading" className="font-display">Pick your pack</h2>
        <p>Choosing a pack changes the pitch and the reels above.</p>
      </div>
      <div className="pack-scroll">
        {bootstrap?.competitions.map(comp => <CompetitionPack key={comp.competition} id={comp.competition}
          name={COMPETITIONS_META[comp.competition].shortName} selected={competitionTab === comp.competition}
          span={`${comp.yearRange[0]} to ${comp.yearRange[1]}`} target={`${comp.perfectScoreTarget}–0`}
          note="for a perfect run" onChoose={setCompetitionTab} />)}
        {!!bootstrap?.leagues?.length && <CompetitionPack id="leagues" name="Domestic leagues" selected={inLeague}
          span="Full club seasons" target={String(domesticLeagueCount)} note="leagues to choose from" onChoose={setCompetitionTab} />}
      </div>
    </section>
    <RunFlow />
    <div className="matchday-today">
      <strong className="tabular-nums" aria-label={bootstrap?.squadsBuiltToday.toLocaleString()}>
        {(String(bootstrap?.squadsBuiltToday ?? '—')).split('').map((digit, i) => <span key={i} aria-hidden="true">{digit}</span>)}
      </strong> {t('hero.squadsToday')}
    </div>
  </div>;
}

function PreviewReel({ label, value, before, after, children, onStep, disabled }: {
  label: string; value?: string; before?: string; after?: string; children: React.ReactNode;
  onStep: (offset: number) => void; disabled?: boolean;
}) {
  const reel = useRef<HTMLDivElement>(null);
  const center = useRef<HTMLDivElement>(null);
  const previousValue = useRef(value);
  const direction = useRef(1);
  const lastWheel = useRef(-Infinity);

  useLayoutEffect(() => {
    if (previousValue.current === value) return;
    previousValue.current = value;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = center.current?.animate([
      { transform: `translateY(${direction.current * 60}%)`, opacity: .5 },
      { transform: 'translateY(0)', opacity: 1 },
    ], { duration: 180, easing: 'ease-out' });
    direction.current = 1;
    return () => animation?.cancel();
  }, [value]);

  useEffect(() => {
    const node = reel.current;
    if (!node || disabled || (!before && !after)) return;
    function spin(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      const now = performance.now();
      const sinceLastEvent = now - lastWheel.current;
      lastWheel.current = now;
      if (sinceLastEvent < 150) return;
      direction.current = Math.sign(event.deltaY);
      onStep(direction.current);
    }
    node.addEventListener('wheel', spin, { passive: false });
    return () => node.removeEventListener('wheel', spin);
  }, [after, before, disabled, onStep]);

  return <div className="showcase-reel" role="group" aria-label={label} ref={reel}>
    {before ? <button type="button" className="reel-step" disabled={disabled}
      onClick={() => { direction.current = -1; onStep(-1); }}>{before}</button> : <span className="reel-step" />}
    <div className="reel-window"><div className="reel-current" ref={center}>{children}</div></div>
    {after ? <button type="button" className="reel-step" disabled={disabled}
      onClick={() => { direction.current = 1; onStep(1); }}>{after}</button> : <span className="reel-step" />}
  </div>;
}

function CompetitionPack({ id, name, span, target, note, selected, onChoose }: {
  id: CompetitionTab; name: string; span: string; target: string; note: string; selected: boolean; onChoose: (id: CompetitionTab) => void;
}) {
  return <button type="button" className="matchday-pack" data-comp={id} aria-pressed={selected}
    onClick={() => { onChoose(id); document.getElementById('hero-heading')?.scrollIntoView({ block: 'start' }); }}>
    {selected && <span className="pack-status" aria-hidden="true">On the pitch</span>}
    <strong className="font-display">{name}</strong><span>{span}</span>
    <span className="pack-trophy" aria-hidden="true">
      <Suspense fallback={null}><CompetitionTrophy competition={id} strokeWidth={3.2} focusable="false" /></Suspense>
    </span>
    <span className="pack-target"><b>{target}</b><span>{note}</span></span>
  </button>;
}
