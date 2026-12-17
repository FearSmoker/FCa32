import { useState } from 'react';
import { isBackendConfigured } from '../api';
import type { AlbumCatalogId } from '../types/game';
import { useGame } from './GameContext';

const CUPS: {id: AlbumCatalogId; name: string}[] = [
  {id: 'worldcup', name: 'World Cup'}, {id: 'ucl', name: 'Champions League'},
  {id: 'euro', name: 'EURO'}, {id: 'copa', name: 'Copa América'},
];

export function useCatalogChoices() {
  const {bootstrap} = useGame();
  const cups = isBackendConfigured ? CUPS : CUPS.filter(({id}) => id === 'worldcup' || id === 'ucl');
  return [...cups, ...(bootstrap?.leagues ?? []).map(league => ({id: league.id as AlbumCatalogId, name: league.name}))];
}

export function useCatalogFilter() {
  const { catalogId, catalogRevision, selectCatalog } = useGame();
  const [allAt, setAllAt] = useState<{ catalogId: AlbumCatalogId; catalogRevision: number } | undefined>(() => catalogRevision === 0 && catalogId === 'worldcup'
    ? { catalogId, catalogRevision } : undefined);
  const filter: AlbumCatalogId | 'all' = allAt?.catalogId === catalogId && allAt.catalogRevision === catalogRevision ? 'all' : catalogId;

  function setFilter(next: AlbumCatalogId | 'all') {
    if (next === 'all') setAllAt({ catalogId, catalogRevision });
    else selectCatalog(next);
  }
  return { filter, setFilter };
}
