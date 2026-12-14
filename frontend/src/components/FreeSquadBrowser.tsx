import { userFacingError } from '../api/userFacingError';
import { useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { gameApi } from '../api';
import type { ArchiveSquadsResponse } from '../types/api';
import type { DraftEditionRange } from '../config/draftOptions';
import type { CompetitionCode, DraftSquad } from '../types/game';
import { TeamBadge } from './icons/TeamBadge';

const PAGE_SIZE = 24;

export function FreeSquadBrowser({ competition, catalogId, editionYear, draftRange, disabled, renderAction }: {
  competition: CompetitionCode;
  catalogId?: string;
  editionYear?: number;
  draftRange?: DraftEditionRange | null;
  disabled?: boolean;
  renderAction: (squad: DraftSquad) => React.ReactNode;
}) {
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [year, setYear] = useState('');
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<ArchiveSquadsResponse>();
  const [pending, setPending] = useState(true);
  const [failure, setFailure] = useState('');
  const [retry, setRetry] = useState(0);
  const summary = useRef<HTMLHeadingElement>(null);
  const scrollOnLoad = useRef(false);
  const from = draftRange?.from, to = draftRange?.to;

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await gameApi.queryArchiveSquads({
          competition, catalogId, search: search.trim() || undefined, editionYear: editionYear ?? (year ? Number(year) : undefined),
          draftRange: from !== undefined && to !== undefined ? { from, to } : undefined,
          playable: Boolean(catalogId), page, pageSize: PAGE_SIZE,
        }, controller.signal);
        if (controller.signal.aborted) return;
        setResults(data);
        setPending(false);
        if (scrollOnLoad.current) {
          scrollOnLoad.current = false;
          summary.current?.focus({ preventScroll: true });
          summary.current?.scrollIntoView({ block: 'nearest' });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setFailure(userFacingError(err, 'Could not load squads.'));
        setPending(false);
      }
    }, search ? 150 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [competition, catalogId, editionYear, search, year, page, retry, from, to]);

  const reset = (nextPage: number, scroll = false) => {
    scrollOnLoad.current = scroll;
    setFailure('');
    setPending(true);
    setPage(nextPage);
  };
  const pageCount = Math.max(1, Math.ceil((results?.total ?? 0) / PAGE_SIZE));

  return <section aria-labelledby={searchId + '-heading'}>
    <div className="free-filters" data-fixed-edition={editionYear !== undefined}>
      <label>
        Search squads
        <span className="free-search">
          <Search size={16} aria-hidden="true" />
          <input id={searchId} type="search" placeholder="Team, code, or year" maxLength={120}
            value={search} onChange={event => { reset(1); setSearch(event.target.value); }} />
        </span>
      </label>
      {editionYear === undefined && <label>
        Edition
        <select aria-label="Edition" value={year} onChange={event => { reset(1); setYear(event.target.value); }}>
          <option value="">All editions</option>
          {results?.availableEditions?.map(edition =>
            <option key={edition.edition_year} value={edition.edition_year}>{edition.edition}</option>)}
        </select>
      </label>}
    </div>
    <h2 ref={summary} id={searchId + '-heading'} tabIndex={-1} className="free-results-heading">
      Historical squads
    </h2>
    <p className="free-results-count" role="status">
      {pending ? 'Loading squads…' : failure ? '' : results?.items.length
        ? `${((page - 1) * PAGE_SIZE + 1).toLocaleString()}–${((page - 1) * PAGE_SIZE + results.items.length).toLocaleString()} of ${results.total.toLocaleString()} squads`
        : 'No squads match these filters.'}
    </p>
    {failure && <div role="alert">
      <p>{failure}</p>
      <button type="button" className="btn btn-sm" onClick={() => { reset(page); setRetry(value => value + 1); }}>Retry</button>
    </div>}
    {!pending && !failure && <ul className="free-catalog">
      {results?.items.map(squad => <li className="free-squad-card" key={squad.squad_id}>
        <TeamBadge teamCode={squad.team_code} countryCode={squad.country_code} competition={competition} size={30} />
        <div>
          <strong>{squad.team_name}</strong>
          <small>{squad.edition} · {squad.draft_cards} players</small>
        </div>
        {renderAction(squad)}
      </li>)}
    </ul>}
    {pageCount > 1 && <nav className="free-pagination" aria-label="Squad pages">
      <button type="button" className="btn btn-sm" disabled={disabled || pending || page === 1}
        onClick={() => reset(page - 1, true)}><ChevronLeft size={15} /> Previous</button>
      <label>
        Page
        <select aria-label="Page" value={page} disabled={disabled || pending} onChange={event => reset(Number(event.target.value), true)}>
          {Array.from({ length: pageCount }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1} of {pageCount}</option>)}
        </select>
      </label>
      <button type="button" className="btn btn-sm" disabled={disabled || pending || page >= pageCount}
        onClick={() => reset(page + 1, true)}>Next <ChevronRight size={15} /></button>
    </nav>}
  </section>;
}
