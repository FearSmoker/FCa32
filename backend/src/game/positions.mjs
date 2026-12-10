import { playsRole } from '../../../frontend/src/config/positionRules.ts';

export { playsRole };

// Assign a player identity only once, including when the archive carries two aliases.
export function assignRoles(slots, cards) {
  const available=[...new Map(cards.map(card=>[card.player_id,card])).values()];
  const assigned=Array(slots.length).fill(null);
  const byPlayer=new Map();
  const candidates=slots.map(slot=>available.filter(card=>playsRole(card,slot)));
  function assign(index,visited) {
    for(const card of candidates[index]) {
      if(visited.has(card.player_id)) continue;
      visited.add(card.player_id);
      const current=byPlayer.get(card.player_id);
      if(current===undefined||assign(current,visited)) {
        assigned[index]=card;
        byPlayer.set(card.player_id,index);
        return true;
      }
    }
    return false;
  }
  const order=slots.map((_,i)=>i).sort((a,b)=>candidates[a].length-candidates[b].length);
  for(const index of order) assign(index,new Set());
  return assigned;
}
