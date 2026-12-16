import { engineCard, engineTactics, historicalFormations, legacyHistoricalFormations } from './engine/adapter.mjs';
import { autoArrange } from './engine/football-engine.mjs';
import { assignRoles } from './positions.mjs';
import { aiTeam, makeTeam } from './simulation.mjs';

const positions={CAM:'AM',CDM:'DM'};

export function historicalClubTeam(archive, squad, {legacyTactics=false}={}) {
  const historic=archive.historicalClub(squad);
  if(!historic) return aiTeam(archive,squad,{legacyTactics});
  const recorded=archive.tactics(squad);
  const formation=Object.keys(recorded.formation_counts)[0];
  const formations=legacyTactics?legacyHistoricalFormations:historicalFormations;
  const shape=formations[formation]?formation:'4-4-2';
  const summary={id:squad.squad_id,clubId:squad.team_id,name:squad.team_name,code:squad.team_code,
    country:squad.country_code,edition:squad.edition,formation:shape};
  const slots=formations[shape].map(({pos})=>({role:positions[pos]??pos}));
  const cards=[...archive.roster(squad)].sort((a,b)=>b.appearances-a.appearances||b.ovr-a.ovr);
  const lineup=assignRoles(slots,cards);
  const roster=lineup.every(Boolean)
    ? makeTeam(archive,summary,lineup.map(card=>({card})),recorded.mindset,recorded.playstyle,'Historical roster and league results')
    : aiTeam(archive,squad,{legacyTactics});
  const strength={attack:historic.attack_factor,defence:historic.defence_factor};
  if(roster) {
    const active=squad.edition_status==='in_progress';
    roster.plan.historicalStrength={...strength,rosterWeight:active ? .55 : .3};
    roster.tacticsSource=active?'Current season lineup and results':'Historical roster and league results';
    return roster;
  }
  // Fill the rest of a partial lineup with unnamed positions for the match model.
  const named=lineup.filter(Boolean).length;
  const players=formations[shape].map(({pos},i)=>lineup[i] ? engineCard(archive,lineup[i]) : ({
    id:squad.squad_id+'/role-'+(i+1),pid:squad.squad_id+'/role-'+(i+1),name:squad.team_name,
    year:squad.edition_year,ovr:78,pos:[pos],history:[],anonymous:true,
  }));
  const plan={name:squad.team_name,formation:shape,players,chemistryCompetition:archive.code,
    historicalStrength:{...strength,rosterWeight:.3*named/11},
    ...engineTactics(recorded.mindset,recorded.playstyle)};
  return {...summary,plan,ovr:players.reduce((sum,p)=>sum+p.ovr,0)/11,canAdapt:false,
    tacticsSource:named?'Partial historical lineup and results':'Modelled from historical club results',
    clubOnly:named===0,partialRoster:named>0};
}

export function managedHistoricalClubTeam(archive, draft, cfg) {
  const club = historicalClubTeam(archive,draft.featuredSquad,{legacyTactics:cfg.legacyTactics});
  if (!draft.setupLocked) return club;
  const {formation,style,playstyle}=draft;
  const players=formation===club.plan.formation?club.plan.players:autoArrange(club.plan.players,formation,{cfg});
  return {...club,formation,tacticsSource:'Manager tactics',canAdapt:false,
    plan:{...club.plan,formation,players,...engineTactics(style,playstyle)}};
}

export function legacyLeagueConfig(cfg, league) {
  if((!league.historical&&!league.inProgress)||cfg.competition?.goals) return cfg;
  const home=2*league.homeGoals/league.goalsPerMatch;
  return {...cfg,
    competition:{goals:league.goalsPerMatch*.47,home,away:2-home},
    match:{...cfg.match,tied:Math.min(1.14,Math.max(.68,1-3*(league.drawRate-.245)))}
  };
}
