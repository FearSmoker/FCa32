import { isCupCompetition } from '../config/brand';
import { useEffect, useState, type FormEvent } from 'react';
import { ClipboardCheck, Search, ThumbsUp, Users } from 'lucide-react';
import { gameApi, isBackendConfigured } from '../api';
import { communityApi, type RatingSuggestion, type ReviewStatus, type SquadSuggestionPlayer,
  type SquadSuggestionPosition } from '../api/community';
import { userFacingError } from '../api/userFacingError';
import { useAccount } from '../state/AccountContext';
import { useGame } from '../state/GameContext';
import type { AlbumCatalogId, DraftCard, DraftSquad } from '../types/game';
import type { SubmitDisputeRequest } from '../types/api';

const CUPS: {id: AlbumCatalogId; name: string}[] = [
  {id: 'worldcup', name: 'World Cup'}, {id: 'ucl', name: 'Champions League'},
  {id: 'euro', name: 'EURO'}, {id: 'copa', name: 'Copa América'},
];

export function useCatalogChoices() {
  const {bootstrap} = useGame();
  const cups = isBackendConfigured ? CUPS : CUPS.filter(({id}) => id === 'worldcup' || id === 'ucl');
  return [...cups, ...(bootstrap?.leagues ?? []).map(league => ({id: league.id as AlbumCatalogId, name: league.name}))];
}

const STATUS_LABEL: Record<ReviewStatus, string> = {
  queued: 'Queued', under_review: 'Under review', approved: 'Approved for catalog update', declined: 'Declined',
};
const REASON_LABEL: Record<SubmitDisputeRequest['reasonCategory'], string> = {
  ovr_too_low: 'Rating too low', ovr_too_high: 'Rating too high', wrong_position: 'Position correction',
  missing_chemistry: 'Teammate link', other: 'Other correction',
};
const ROLES: SquadSuggestionPosition[] = ['GK','LB','CB','RB','LWB','RWB','DM','CM','AM','LM','RM','LW','RW','CF','ST'];
type ComposeMode = 'card' | 'squad';
type Scope = 'public' | 'mine' | 'review';

function SquadFinder({catalogs, onSelect, mode}: {
  catalogs: ReturnType<typeof useCatalogChoices>; onSelect: (id: string) => void; mode: ComposeMode;
}) {
  const [catalogId, setCatalog] = useState<AlbumCatalogId>('worldcup');
  const [search, setSearch] = useState('');
  const [year, setYear] = useState('');
  const [items, setItems] = useState<DraftSquad[]>([]);
  const [selected, setSelected] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void gameApi.queryArchiveSquads({
        competition: isCupCompetition(catalogId) ? catalogId : 'ucl',
        catalogId, search: search.trim(), editionYear: year.length === 4 ? Number(year) : undefined,
        page, pageSize: 25,
      }, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        setItems(result.items); setTotal(result.total); setSelected('');
      }).catch(err => {
        if (!controller.signal.aborted) setError(userFacingError(err, 'Could not search the archive.'));
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 180);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [catalogId, page, search, year]);

  function updateFilters() {
    setPage(1); setSelected(''); setLoading(true); setError('');
  }

  return <div className="community-form">
    <div className="community-columns">
      <label>Competition
        <select value={catalogId} onChange={event => {setCatalog(event.target.value as AlbumCatalogId); updateFilters();}}>
          {catalogs.map(catalog => <option key={catalog.id} value={catalog.id}>{catalog.name}</option>)}
        </select>
      </label>
      <label>Edition year
        <input type="text" inputMode="numeric" maxLength={4} placeholder="e.g. 2022" value={year}
          onChange={event => {setYear(event.target.value.replace(/[^0-9]/g, '')); updateFilters();}} />
      </label>
      <label>Find a club or national team
        <input type="search" value={search} maxLength={120}
          onChange={event => {setSearch(event.target.value); updateFilters();}} />
      </label>
    </div>
    {error ? <p role="alert" className="community-error">{error}</p> : <label>Archived squad
      <select value={selected} disabled={loading} onChange={event => setSelected(event.target.value)}>
        <option value="">{loading ? 'Looking up squads…' : items.length ? 'Select a squad' : 'No teams in this search'}</option>
        {items.map(squad => <option value={squad.squad_id} key={squad.squad_id}>{squad.team_name} · {squad.edition}</option>)}
      </select>
    </label>}
    <div className="community-actions">
      <button type="button" className="btn btn-sm" disabled={loading || page === 1}
        onClick={() => {setLoading(true); setPage(page - 1);}}>Previous squads</button>
      <button type="button" className="btn btn-sm" disabled={loading || page * 25 >= total}
        onClick={() => {setLoading(true); setPage(page + 1);}}>More squads</button>
      <button type="button" className="btn btn-secondary" disabled={!selected || loading} onClick={() => onSelect(selected)}>
        {mode === 'card' ? 'Choose player' : 'Use this squad'}
      </button>
    </div>
  </div>;
}

function CardPicker({squadId, onCard}: {squadId: string; onCard: (card: DraftCard) => void}) {
  const [cards, setCards] = useState<DraftCard[] | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void gameApi.getArchiveSquadDetail(squadId, controller.signal).then(result => {
      if (!controller.signal.aborted) setCards(result.cards);
    }).catch(err => {
      if (!controller.signal.aborted) setError(userFacingError(err, 'Could not open this squad.'));
    });
    return () => controller.abort();
  }, [squadId]);
  return <div className="community-form">
    {error ? <p role="alert">{error}</p> : <label>Player card
      <select value={selected} disabled={!cards} onChange={event => setSelected(event.target.value)}>
        <option value="">{!cards ? 'Loading players…' : cards.length ? 'Select a player' : 'This squad has no cards'}</option>
        {cards?.map(card => <option key={card.card_id} value={card.card_id}>{card.player_name} · OVR {card.ovr}</option>)}
      </select>
    </label>}
    <button type="button" className="btn btn-primary" disabled={!selected} onClick={() => {
      const card = cards?.find(entry => entry.card_id === selected);
      if (card) onCard(card);
    }}>Contest this card</button>
  </div>;
}

interface SquadRow {
  id: number;
  name: string;
  position: SquadSuggestionPosition;
  games: string;
  goals: string;
  suggestedOvr: string;
  reason: string;
}
const emptyPlayer = (id: number): SquadRow => ({id, name: '', position: 'CM', games: '', goals: '', suggestedOvr: '', reason: ''});
const asNumber = (input: string) => input === '' ? undefined : Number(input);

function SquadForm({squadId, onSaved}: {squadId: string; onSaved: () => void}) {
  const [players, setPlayers] = useState([emptyPlayer(1)]);
  const [nextId, setNextId] = useState(2);
  const [comment, setComment] = useState('');
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function update(id: number, values: Partial<SquadRow>) {
    setPlayers(rows => rows.map(row => row.id === id ? {...row, ...values} : row));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(''); setBusy(true);
    const payload: SquadSuggestionPlayer[] = players.map(player => ({
      name: player.name, position: player.position, reason: player.reason,
      games: asNumber(player.games), goals: asNumber(player.goals), suggestedOvr: asNumber(player.suggestedOvr),
    }));
    try { await communityApi.submitSquad({squadId, comment, evidenceUrl: source, players: payload}); onSaved(); }
    catch (err) { setError(userFacingError(err, 'Could not submit this squad.')); }
    finally {setBusy(false);}
  }

  return <form className="community-form" onSubmit={submit}>
    <label>Evidence link <input type="url" value={source} onChange={event => setSource(event.target.value)} maxLength={500}
      placeholder="https://…" /></label>
    <label>Why should this squad be updated?
      <textarea rows={3} required value={comment} onChange={event => setComment(event.target.value)} maxLength={1000} />
    </label>
    <div className="squad-suggestion-rows">
      {players.map((row, index) => <fieldset key={row.id} className="squad-suggestion-player">
        <legend>Player {index + 1}</legend>
        <div className="community-columns squad-player-identity">
          <label>Name<input required value={row.name} maxLength={100} onChange={event => update(row.id, {name: event.target.value})} /></label>
          <label>Position<select value={row.position} onChange={event => update(row.id, {position: event.target.value as SquadSuggestionPosition})}>
            {ROLES.map(role => <option key={role}>{role}</option>)}
          </select></label>
        </div>
        <div className="community-columns">
          {([['games','Appearances',0,100], ['goals','Goals',0,300], ['suggestedOvr','Suggested OVR',1,99]] as const).map(([key, label, min, max]) =>
            <label key={key}>{label}<input type="number" min={min} max={max} value={row[key]}
              onChange={event => update(row.id, {[key]: event.target.value})} /></label>)}
        </div>
        <label>Player notes<input value={row.reason} maxLength={240} onChange={event => update(row.id, {reason: event.target.value})} /></label>
        {players.length > 1 && <button type="button" className="btn btn-sm" onClick={() => setPlayers(rows => rows.filter(item => item.id !== row.id))}>
          Remove player
        </button>}
      </fieldset>)}
    </div>
    {error && <p role="alert" className="community-error">{error}</p>}
    <div className="community-actions">
      <button type="button" className="btn btn-sm" disabled={players.length >= 35 || busy}
        onClick={() => {setPlayers(rows => [...rows, emptyPlayer(nextId)]);setNextId(nextId + 1);}}>Add player</button>
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit squad'}</button>
    </div>
  </form>;
}

function ReviewActions({item, onReviewed}: {item: RatingSuggestion; onReviewed: () => void}) {
  const [note, setNote] = useState(item.reviewNote ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function update(status: Exclude<ReviewStatus, 'queued'>) {
    setPending(true); setError('');
    try { await communityApi.review(item.id, status, note); onReviewed(); }
    catch (err) { setError(userFacingError(err, 'Could not update the review.')); }
    finally {setPending(false);}
  }
  if (item.status === 'approved' || item.status === 'declined') return null;
  return <div className="community-form review-actions">
    <label>Review note
      <textarea value={note} onChange={event => setNote(event.target.value)} maxLength={1000} rows={2} />
    </label>
    {error && <p role="alert" className="community-error">{error}</p>}
    <div className="community-actions">
      {item.status === 'queued' && <button className="btn btn-sm" disabled={pending} type="button"
        onClick={() => void update('under_review')}>Mark under review</button>}
      <button className="btn btn-secondary btn-sm" disabled={pending || !note.trim()} type="button"
        onClick={() => void update('approved')}>Approve for catalog update</button>
      <button className="btn btn-sm" disabled={pending || !note.trim()} type="button"
        onClick={() => void update('declined')}>Decline</button>
    </div>
  </div>;
}

export function RatingsView({review = false}: {review?: boolean}) {
  const {state, error: accountError, refresh, setProfileOpen} = useAccount();
  const {setView, disputeTargetCard, setDisputeTargetCard} = useGame();
  const catalogs = useCatalogChoices().filter(item => item.id !== 'archive');
  const [personal, setPersonal] = useState(false);
  const [tab, setTab] = useState('queue');
  const [catalog, setCatalog] = useState<AlbumCatalogId | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [items, setItems] = useState<RatingSuggestion[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [compose, setCompose] = useState<ComposeMode | null>(null);
  const [selectedSquad, setSelectedSquad] = useState('');
  const [supporting, setSupporting] = useState<string | null>(null);

  const scope: Scope = review ? 'review' : personal ? 'mine' : 'public';
  const userId = state?.user?.id;
  const isAdmin = state?.user?.admin;
  const enabled = state?.enabled;

  useEffect(() => {
    if (!enabled || (scope === 'mine' && !userId) || (scope === 'review' && !isAdmin)) return;
    const controller = new AbortController();
    setLoading(true); setLoadError('');
    const timer = window.setTimeout(() => {
      const query = new URLSearchParams({tab: scope === 'mine' ? 'all' : tab, page: String(page)});
      if (catalog) query.set('catalogId', catalog);
      if (search.trim()) query.set('search', search.trim());
      void communityApi.list(scope, query, controller.signal).then(result => {
        if (!controller.signal.aborted) { setItems(result.items); setMore(result.more); }
      }).catch(err => {
        if (!controller.signal.aborted) setLoadError(userFacingError(err, 'Could not load the suggestions.'));
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 150);
    return () => {controller.abort();window.clearTimeout(timer);};
  }, [enabled, scope, isAdmin, userId, tab, page, catalog, search, revision, disputeTargetCard]);

  function composeFor(mode: ComposeMode) {
    setPersonal(false); setNotice(''); setSelectedSquad('');
    if (mode === 'squad' && !userId) { setProfileOpen(true); return; }
    setCompose(mode);
  }

  async function support(item: RatingSuggestion) {
    if (!userId) {setProfileOpen(true);return;}
    setSupporting(item.id); setActionError('');
    try {
      const updated = await communityApi.support(item.id);
      setItems(previous => previous.map(row => row.id === item.id
        ? {...row, supported: updated.supported, supportCount: updated.supportCount} : row));
      setRevision(value => value + 1);
    }
    catch (err) {setActionError(userFacingError(err, 'Could not support this suggestion.'));}
    finally {setSupporting(null);}
  }

  const title = review ? 'Ratings review queue' : personal ? 'My contributions' : 'Ratings Community';

  return <section className="ratings-community">
    <header className="surface-card panel-card community-heading">
      <div>
        <h1 className="font-display">{title}</h1>
        <p>{review ? 'Review evidence before approving a catalog update.'
          : personal ? 'See the suggestions you submitted or supported.'
          : 'Suggest a card or squad update. Community support helps order the review queue.'}</p>
      </div>
      {enabled && <div className="community-actions">
        {!review && <>
          <button className="btn btn-primary" type="button" onClick={() => composeFor('card')}>Contest a card</button>
          <button className="btn btn-secondary" type="button" onClick={() => composeFor('squad')}>Submit a full squad</button>
          <button className="btn" aria-pressed={personal} type="button"
            onClick={() => {setPersonal(!personal);setCompose(null);setPage(1);}}>
            {personal ? 'All suggestions' : 'My contributions'}
          </button>
        </>}
        {isAdmin && <button className="btn" type="button" onClick={() => setView(review ? 'ratings' : 'rating-review')}>
          {review ? 'Community' : 'Private review queue'}
        </button>}
      </div>}
    </header>

    {accountError ? <div className="surface-card panel-card">
      <p role="alert">{accountError}</p><button className="btn btn-sm" type="button" onClick={() => void refresh()}>Retry</button>
    </div> : !state ? <p role="status">Loading community…</p> : !enabled ? <p>Ratings Community is currently unavailable.</p>
      : (scope === 'mine' || scope === 'review') && !userId ? <div className="surface-card panel-card community-empty">
        <p>Sign in to open {scope === 'mine' ? 'your contributions' : 'the private review queue'}.</p>
        <button type="button" className="btn btn-primary" onClick={() => setProfileOpen(true)}>Sign in</button>
      </div> : scope === 'review' && !isAdmin ? <p role="alert">This review queue is private.</p> : <>
        {notice && <p role="status">{notice}</p>}
        {compose && <section className="surface-card panel-card community-compose">
          <div className="community-section-title">
            <h2 className="font-display">{compose === 'card' ? 'Contest a card' : 'Send a squad'}</h2>
            <button className="btn btn-sm" type="button" onClick={() => setCompose(null)}>Close</button>
          </div>
          {!userId && compose === 'card' && <p>Guests can send up to five card suggestions from this browser.</p>}
          <SquadFinder key={compose} catalogs={catalogs} onSelect={setSelectedSquad} mode={compose} />
          {selectedSquad && (compose === 'card'
            ? <CardPicker squadId={selectedSquad} key={selectedSquad} onCard={card => {
              setCompose(null);setDisputeTargetCard(card);
            }} />
            : <SquadForm squadId={selectedSquad} key={selectedSquad} onSaved={() => {
              setCompose(null);setNotice('Your squad was submitted for review.');setRevision(value => value + 1);
            }} />)}
        </section>}
        <div className="surface-card panel-card community-filters">
          <label className="community-search"><Search size={17} aria-hidden="true" /><span className="visually-hidden">Search suggestions</span>
            <input type="search" placeholder="Search player or team" maxLength={80} value={search}
              onChange={event => {setSearch(event.target.value); setPage(1);}} />
          </label>
          <div className="community-actions" aria-label="Filter suggestions by competition">
            {[{id: '' as const, name: 'All competitions'}, ...catalogs].map(option =>
              <button className="option-chip" key={option.id} type="button" aria-pressed={catalog === option.id}
                onClick={() => {setCatalog(option.id);setPage(1);}}>{option.name}</button>)}
          </div>
          {!personal && <div className="community-actions" aria-label="Review status">
            {([['queue','Most supported'],['under_review','Under review'],['reviewed','Reviewed']] as const).map(([id, label]) =>
              <button className="btn btn-sm" key={id} type="button" aria-pressed={tab === id}
                onClick={() => {setTab(id);setPage(1);}}>{label}</button>)}
          </div>}
        </div>
        {actionError && <p role="alert" className="community-error">{actionError}</p>}
        {loadError ? <div className="surface-card panel-card">
          <p role="alert">{loadError}</p><button className="btn btn-sm" type="button" onClick={() => setRevision(value => value + 1)}>Retry</button>
        </div> : loading ? <p role="status">Loading suggestions…</p> : items.length === 0
          ? <div className="surface-card panel-card community-empty"><ClipboardCheck aria-hidden="true" /><p>No suggestions in this view.</p></div>
          : <div className="surface-card panel-card suggestion-list">{items.map(item => <article className="suggestion-row" key={item.id}>
            <div className="suggestion-row-header">
              <div>
                <h2>{item.title}</h2>
                <p>{item.kind === 'card' ? item.teamName + ' · ' : ''}{item.edition} · {catalogs.find(entry => entry.id === item.catalogId)?.name}</p>
                <p>{item.reasonCategory ? REASON_LABEL[item.reasonCategory] : 'Squad submission'}
                  {' · '}{STATUS_LABEL[item.status]}</p>
              </div>
              <div className="community-actions suggestion-support">
                {item.currentOvr !== undefined && <strong className="font-mono">
                  {item.suggestedOvr === undefined ? 'OVR ' + item.currentOvr : item.currentOvr + ' → ' + item.suggestedOvr}
                </strong>}
                {!review && (item.status === 'queued' || item.status === 'under_review') && <button type="button"
                  className="btn btn-sm" disabled={item.supported || supporting !== null} onClick={() => void support(item)}>
                  <ThumbsUp size={15} aria-hidden="true" />{item.supported ? 'Supported' : userId ? 'Support' : 'Sign in to support'}
                </button>}
                <span className="community-icon-text"><Users size={15} aria-hidden="true" />{item.supportCount}</span>
              </div>
            </div>
            {scope !== 'public' && <div className="suggestion-detail">
              {item.author && <p>Submitted by @{item.author}</p>}
              {item.comment && <p>{item.comment}</p>}
              {item.evidenceUrl && <a href={item.evidenceUrl} target="_blank" rel="noopener noreferrer">Open source evidence</a>}
              {!!item.players?.length && <ul>{item.players.map((player, index) => <li key={index}>
                {player.name} · {player.position}
                {player.games !== undefined && <> · {player.games} apps</>}
                {player.goals !== undefined && <> · {player.goals} goals</>}
                {player.suggestedOvr !== undefined && <> · OVR {player.suggestedOvr}</>}
                {player.reason && <> · {player.reason}</>}
              </li>)}</ul>}
              {item.reviewNote && <p><strong>Review note</strong> {item.reviewNote}</p>}
              {review && <ReviewActions item={item} onReviewed={() => setRevision(value => value + 1)} />}
            </div>}
          </article>)}</div>}
        {!loading && !loadError && (more || page > 1) && <div className="community-actions">
          <button className="btn btn-sm" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous page</button>
          <span>Page {page}</span>
          <button className="btn btn-sm" type="button" disabled={!more} onClick={() => setPage(page + 1)}>Next page</button>
        </div>}
      </>}
  </section>;
}
