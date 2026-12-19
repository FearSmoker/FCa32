import { FORMATIONS } from '../../../frontend/src/config/brand.ts';
import { playsRole } from '../game/positions.mjs';
import { completed } from '../db/catalog.mjs';
import { chemistryIdentity, engineCard, engineTactics, recordedSeasonWeight } from '../game/engine/adapter.mjs';
import { rng, shuffle } from '../game/simulation.mjs';

export { battleFormations as formations, battleTiers as tiers } from '../../../frontend/src/config/battle.ts';
import { allBattleCatalogs, battleFormations as formations } from '../../../frontend/src/config/battle.ts';
export const costOf = ovr => 20 + ovr + Math.round(381 * (ovr / 99) ** 4);
export const pickMs = 45_000;
export const queueMs = 60_000;
export const reconnectMs = 15_000;
export const matchMs = 36_000;
export const utcDay = timestamp => new Date(timestamp).toISOString().slice(0,10);
export const rolesFor = formation => FORMATIONS[formation].slots.map(slot => slot.role);

export function normalBattleCatalog(day, domesticCatalogs) {
  const daysSinceMonday = (Date.parse(day + 'T00:00:00Z') - Date.UTC(1970, 0, 5)) / 86_400_000;
  const weekday = ((daysSinceMonday % 7) + 7) % 7;
  if (weekday < 4) return ['worldcup', 'ucl', 'euro', 'copa'][weekday];
  if (!domesticCatalogs.length) return 'ucl';
  const leagueDay = Math.floor(daysSinceMonday / 7) * 3 + weekday - 4;
  const count = domesticCatalogs.length;
  return domesticCatalogs[((leagueDay % count) + count) % count];
}

// Among the k cheapest distinct players for a slot, at least one remains available
// in any assignment of the other k-1 slots. This bounds the matching graph.
export function minCostXI(pool, roles, taken = new Set()) {
  if (!roles.length) return 0;
  const candidates = roles.map(role => {
    const unique = new Map();
    for (const card of pool.byRole.get(role) ?? []) {
      if (!taken.has(card.person) && !unique.has(card.person)) unique.set(card.person,card.cost);
      if (unique.size === roles.length) break;
    }
    return unique;
  });
  const players = new Map([...new Set(candidates.flatMap(row => [...row.keys()]))].map((id,i)=>[id,roles.length+i+1]));
  const sink = roles.length + players.size + 1;
  const graph = Array.from({length:sink+1},()=>[]);
  function edge(from,to,cost) {
    graph[from].push({to,cost,capacity:1,reverse:graph[to].length});
    graph[to].push({to:from,cost:-cost,capacity:0,reverse:graph[from].length-1});
  }
  for (const node of players.values()) edge(node,sink,0);
  for (const [i,row] of candidates.entries()) {
    edge(0,i+1,0);
    for (const [person,cost] of row) edge(i+1,players.get(person),cost);
  }
  let total=0;
  for (let filled=0;filled<roles.length;filled++) {
    const distance=Array(sink+1).fill(Infinity), previous=Array(sink+1), queued=new Set([0]), queue=[0];
    distance[0]=0;
    for (let head=0;head<queue.length;head++) {
      const from=queue[head];
      queued.delete(from);
      for (const link of graph[from]) {
        const next=distance[from]+link.cost;
        if (!link.capacity || next>=distance[link.to]) continue;
        distance[link.to]=next;
        previous[link.to]=[from,link];
        if (!queued.has(link.to)) { queued.add(link.to); queue.push(link.to); }
      }
    }
    if (!Number.isFinite(distance[sink])) return Infinity;
    total+=distance[sink];
    for (let node=sink;node!==0;) {
      const [from,link]=previous[node];
      link.capacity=0;
      graph[node][link.reverse].capacity=1;
      node=from;
    }
  }
  return total;
}

export function catalogPools(archives, leagues) {
  const catalogs=new Map(Object.entries(archives).map(([id,archive])=>[id,{
    id,archive,name:({worldcup:'World Cup',ucl:'Champions League',euro:'EURO',copa:'Copa América'})[id],
    competition:({worldcup:'worldCup',copa:'copaAmerica'})[id]??id,
  }]));
  for (const league of leagues.values()) if (league.id!=='archive') {
    catalogs.set(league.id,{id:league.id,name:league.name,archive:league.archive,competition:league.competition});
  }
  const available=[...catalogs.values()].map(({id,name})=>({id,name}));
  const domesticCatalogs=[...leagues.keys()].filter(id=>id!=='archive');
  const allRoles=[...new Set(formations.flatMap(rolesFor))];
  const cache=new Map();
  const archiveCards=new Map();
  function cardsFor({archive,id}) {
    if (archiveCards.has(id)) return archiveCards.get(id);
    const cards=[];
    const squads=archive.squads.filter(squad=>completed(squad)&&squad.draft_cards>=11);
    // Both formats share the same eligible cards for a catalog.
    const samples=shuffle(squads,rng('battle-pool|'+id)).slice(0,48);
    for (const squad of samples) for (const card of archive.roster(squad)) {
      if (!Number.isInteger(card.ovr)||card.ovr<0||card.ovr>99) continue;
      const roles=allRoles.filter(role=>playsRole(card,{role,line:lineFor(role)}));
      if (!roles.length) continue;
      cards.push({id:card.card_id,card,catalog:id,roles,cost:costOf(card.ovr),
        person:chemistryIdentity(archive,card.player_id,card.nationality_code).pid});
    }
    archiveCards.set(id,cards);
    return cards;
  }
  function poolFor(mode,normal) {
    const key=mode+'|'+(mode==='normal'?normal:'all');
    if (cache.has(key)) return cache.get(key);
    const selected=mode==='normal'?[catalogs.get(normal)]:[...catalogs.values()];
    const byCatalog=new Map(selected.map(catalog=>[catalog.id,cardsFor(catalog)]));
    const cards=[...byCatalog.values()].flat();
    cards.sort((a,b)=>a.cost-b.cost||a.id.localeCompare(b.id));
    const pool={cards,byId:new Map(cards.map(card=>[card.id,card])),
      bySquad:Map.groupBy(cards,entry=>entry.card.squad_id),
      byRole:new Map(allRoles.map(role=>[role,cards.filter(card=>card.roles.includes(role))])),
      byCatalog,
      competition:mode==='normal'?selected[0].competition:'worldCup'};
    cache.set(key,pool);
    return pool;
  }
  function normalCatalog(day) {
    return normalBattleCatalog(day,domesticCatalogs);
  }
  function matchTeam(pool, player) {
    const chosen=player.picks.map(id=>pool.byId.get(id));
    const cards=chosen.map(entry=>engineCard(catalogs.get(entry.catalog).archive,entry.card));
    const historicalWeights=[];
    const seasonKey=season=>JSON.stringify([season.team,season.year]);
    const histories=cards.map(card=>new Map(card.history.map(season=>[seasonKey(season),season])));
    for (const [i,first] of cards.entries()) for (let j=i+1;j<cards.length;j++) {
      const second=cards[j];
      for (const [key,left] of histories[i]) {
        const right=histories[j].get(key);
        if (!right) continue;
        const weight=recordedSeasonWeight(first,second,left,right);
        if (weight!==1) historicalWeights.push([JSON.stringify([[first.pid,second.pid].sort(),key]),weight]);
      }
    }
    // SQLite handles in archive evidence stay in the API process. Only the
    // resolved pair weights and cloneable player histories go to the worker.
    const players=cards.map(card=>({...card,history:card.history.map(season=>({
      team:season.team,year:season.year,nat:season.nat, ...(season.domestic||season.cup?{cup:seasonKey(season)}:{})
    }))}));
    return {id:player.id,name:player.name,code:player.bot?'AI':'XI',edition:'VS Battle',tacticsSource:'Drafted XI',
      historicalWeights,ovr:cards.reduce((total,card)=>total+card.ovr,0)/11,
      plan:{name:player.name,formation:player.formation,players,chemistryCompetition:pool.competition,
        ...engineTactics('balanced','mid_block')}};
  }
  return {available,normalCatalog,poolFor,matchTeam};
}

function lineFor(role) {
  if (role==='GK') return 'GK';
  if (['CB','LB','RB','LWB','RWB'].includes(role)) return 'DF';
  return ['ST','CF','LW','RW'].includes(role)?'FW':'MF';
}

export function remainingDraft(pool, player, budget) {
  const roles=rolesFor(player.formation);
  const open=roles.flatMap((role,slot)=>player.picks[slot]?[]:[{role,slot}]);
  const picked=player.picks.filter(Boolean).map(id=>pool.byId.get(id));
  return {open,taken:new Set(picked.map(entry=>entry.person)),
    balance:budget===null?null:budget-picked.reduce((total,entry)=>total+entry.cost,0)};
}

export function allowedSlots(pool, draft, entry) {
  if (draft.taken.has(entry.person) || (draft.balance!==null && entry.cost>draft.balance)) return [];
  const taken=new Set([...draft.taken,entry.person]);
  const feasible=new Map();
  return draft.open.filter(({slot,role})=>{
    if (!entry.roles.includes(role)) return false;
    if (!feasible.has(role)) {
      const needed=minCostXI(pool,draft.open.filter(item=>item.slot!==slot).map(item=>item.role),taken);
      feasible.set(role,Number.isFinite(needed)&&(draft.balance===null||entry.cost+needed<=draft.balance));
    }
    return feasible.get(role);
  }).map(({slot})=>slot);
}

function firstSquadOffers(pool,draft,list,random) {
  function squadOffer(anchor) {
    const eligible=[];
    for (const entry of shuffle(pool.bySquad.get(anchor.card.squad_id),random)) {
      const slots=allowedSlots(pool,draft,entry);
      if (slots.length) eligible.push({entry,slots});
      if (eligible.length>=6) break;
    }
    return eligible;
  }
  const seen=new Set();
  for (const anchor of shuffle(list,random)) {
    const squad=anchor.card.squad_id;
    if (seen.has(squad)) continue;
    seen.add(squad);
    const offers=squadOffer(anchor);
    if (offers.length) return offers;
  }
  return [];
}

function mixedOffers(pool,draft,random) {
  const people=new Set();
  const offers=[];
  for (const cards of shuffle([...pool.byCatalog.values()],random)) {
    for (const entry of shuffle(cards,random)) {
      if (people.has(entry.person)) continue;
      const slots=allowedSlots(pool,draft,entry);
      if (!slots.length) continue;
      people.add(entry.person);
      offers.push({entry,slots});
      break;
    }
  }
  return offers;
}

export function draftOffers(pool,room,player) {
  const draft=remainingDraft(pool,player,room.budget);
  const list=pool.byCatalog.get(player.catalog)??pool.cards;
  const random=rng([room.id,player.formation,player.turn,player.catalog,player.rollIndex??0].join('|'));
  const offers=room.mode==='fantasy'&&player.catalog===allBattleCatalogs
    ? mixedOffers(pool,draft,random)
    : firstSquadOffers(pool,draft,list,random);
  const taken=new Set();
  for (const entry of list) if (draft.taken.has(entry.person)&&!taken.has(entry.person)) {
    taken.add(entry.person);
    offers.push({entry,slots:[],taken:true});
  }
  return offers;
}
