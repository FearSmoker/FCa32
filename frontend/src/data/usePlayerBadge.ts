import { useEffect, useState } from 'react';
import type { DraftCard } from '../types/game';

const catalogs = import.meta.glob<Array<string | number>>('./player-badges/*.json', { import: 'default' });

export function usePlayerBadge(card: DraftCard | null) {
  const catalog = card?.competition;
  const playerId = card?.player_id;
  const key = catalog && playerId ? `${catalog}/${playerId}` : undefined;
  const [badge, setBadge] = useState<{ key: string; number: number }>();

  useEffect(() => {
    if (!catalog || !playerId || !key) return;
    let active = true;
    void catalogs[`./player-badges/${catalog}.json`]?.().then(players => {
      const id = /^uefa:[1-9]\d{0,13}$/.test(playerId) ? Number(playerId.slice(5)) : playerId;
      const number = players.indexOf(id) + 1;
      if (active) setBadge({ key, number });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [catalog, playerId, key]);

  return badge?.key === key ? badge?.number : undefined;
}
