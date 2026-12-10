import { FORMATIONS } from '../../../frontend/src/config/brand.ts';
import { assignRoles } from './positions.mjs';
import { appMindset, appPlaystyle, engineCompetition, engineConfig } from './engine/adapter.mjs';
import { adviseTactics, predict } from './engine/football-engine.mjs';
import { fixturePlans, makeTeam, opponents, rng, simulateMatch } from './simulation.mjs';

export function practiceFixture(archive, draft) {
  const {sessionId,teamName,featuredSquad,formation,slots,style,playstyle}=draft;
  const seed=draft.seed+'|practice', id='friendly';
  const competition=draft.engineCompetition??engineCompetition(archive.code);
  const cfg=engineConfig(competition,draft.simulationPreset,undefined,draft.season?.editionYear);
  const home=makeTeam(archive,{id:sessionId,name:teamName,code:featuredSquad.team_code,
    country:featuredSquad.country_code,edition:'Draft XI',formation,matchesTogether:draft.seasonCarry?.matchesTogether},
    slots,style,playstyle);
  const [away]=opponents(archive,1,new Set([featuredSquad.team_id]),rng(seed),draft.season?.editionYear?archive.squads.filter(squad=>squad.edition_year===draft.season.editionYear):undefined);
  const settings={id,seed,competition,cfg,neutral:true,decisive:false};
  const options=new Map([[formation,home.plan.players]]);
  const originals=slots.map(slot=>slot.card);
  for(const shape of Object.values(FORMATIONS)) {
    if(shape.formation===formation) continue;
    const assigned=assignRoles(shape.slots,originals);
    if(assigned.every(Boolean)) options.set(shape.formation,assigned.map(card=>home.plan.players[originals.indexOf(card)]));
  }
  const legal=[...options.keys()];
  cfg.arrange=(players,shape)=>players.every(player=>home.plan.players.includes(player))?options.get(shape):undefined;

  return {
    opponent:{name:away.name,edition:away.edition},
    formations:legal,
    scout() {
      const sides=fixturePlans(home,away,{...settings,seed:seed+'|'+id});
      const advice=adviseTactics(sides[0].plan,sides[1].plan,{competition,formations:legal,cfg,top:3,objective:'win'})
        .map(plan=>({...plan,mindset:appMindset[plan.mindset],playstyle:appPlaystyle[plan.playstyle]}));
      const {homeWin,draw,awayWin}=predict(sides[0].plan,sides[1].plan,{...settings,n:600,seed:seed+'|forecast'});
      return {advice,odds:{win:homeWin,draw,loss:awayWin}};
    },
    play({interactive,halfTime}={}) {
      return {...simulateMatch(home,away,{...settings,interactive,halfTime}),stageId:'FRIENDLY',stageLabel:'Friendly',
        roundLabel:'Tactics lab'};
    },
  };
}
