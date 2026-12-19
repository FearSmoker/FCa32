export const battleFormations = ['4-3-3', '4-4-2', '4-2-3-1', '3-5-2', '5-3-2'];
export const allBattleCatalogs = 'all';
export const canChooseBattleCatalog = (mode: string, tier: string) =>
  mode === 'fantasy' && tier !== 'kickoff' && tier !== 'contender';
export const battleTiers = [
  {id:'kickoff', name:'Street XI', normal:25, fantasy:50, budget:null},
  {id:'contender', name:'Clubhouse', normal:75, fantasy:100, budget:2900},
  {id:'challenger', name:'Derby Day', normal:250, fantasy:350, budget:null},
  {id:'floodlights', name:'Under the Lights', normal:500, fantasy:750, budget:2700},
  {id:'elite', name:'Continental Stage', normal:1000, fantasy:1500, budget:null},
  {id:'champions-stand', name:'Champions’ Stand', normal:2500, fantasy:3500, budget:2350},
  {id:'legends-arena', name:'Legends’ Arena', normal:5000, fantasy:7000, budget:null},
  {id:'all-or-nothing', name:'All or Nothing', normal:10000, fantasy:14000, budget:2100},
];
