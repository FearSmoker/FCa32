// Replay historical fixtures with XIs reconstructed from edition rosters and
// available minutes and starts. This tests the game's squad selection, too.
import { Archive } from '../../src/db/catalog.mjs';
import { engineCompetition, engineConfig, prepareHistories } from '../../src/game/engine/adapter.mjs';
import { createMatch, teamRatings } from '../../src/game/engine/football-engine.mjs';
import { aiTeam, rng } from '../../src/game/simulation.mjs';

const repeats = Number(process.argv[2] ?? 48);
if (!Number.isInteger(repeats) || repeats < 1) throw new Error('Pass a positive repeat count.');
const seed = process.argv[3] ?? 'national-holdout';
const candidates = process.argv[4] ? JSON.parse(process.argv[4]) : [{}];

function stats() {
  return {matches:0, goals:0, home:0, draw:0, away:0};
}
function count(row, a, b) {
  row.matches++;
  row.goals+=a+b;
  row[a>b?'home':a===b?'draw':'away']++;
}
function summarize(row) {
  if(!row.matches) return null;
  return {matches:row.matches, goals:row.goals/row.matches,
    home:row.home/row.matches, draw:row.draw/row.matches, away:row.away/row.matches};
}
for(const cup of ['euro','copa']) {
  const archive=new Archive(cup);
  try {
    prepareHistories([archive]);
    const competition=engineCompetition(cup);
    const clubs=new Map();
    const lineup=(year,id)=>{
      const squad=year+'/'+id;
      if(!clubs.has(squad)) clubs.set(squad,aiTeam(archive,archive.byId.get(cup+'/'+squad))?.plan);
      return clubs.get(squad);
    };
    const matches=archive.db.prepare('SELECT * FROM matches ORDER BY match_date,match_id').all().flatMap(row=>{
      const {edition_year:year,home_team_id:h,away_team_id:a}=row;
      const home=lineup(year,h),away=lineup(year,a);
      if(!home||!away) return [];
      return [{...row,home,away}];
    });
    // Round-of-16 and later are the most reliable stage labels in recent editions.
    for(const patch of candidates) {
      const configs=new Map();
      const ratings=new WeakMap();
      const rate=(plan,cfg)=>{
        if(!ratings.has(plan)) ratings.set(plan,teamRatings(plan,competition,{cfg}));
        return ratings.get(plan);
      };
      const samples={all:[stats(),stats()], regulation:[stats(),stats()], recent:[stats(),stats()], neutral:[stats(),stats()],
        recentNeutral:[stats(),stats()], heldOut:[stats(),stats()], early:[stats(),stats()],
        middle:[stats(),stats()], modern:[stats(),stats()]};
      for(const row of matches) {
        const {home,away,match_id:id,neutral,edition_year:year}=row;
        if(!configs.has(year)) {
          const cfg=engineConfig(competition,'realistic',undefined,year);
          Object.assign(cfg.match,patch.match);
          cfg.competition={...cfg.competition,...patch.competition};
          configs.set(year,cfg);
        }
        const cfg=configs.get(year);
        const decisive=['round of 16','quarter-finals','semi-finals','third-place match','final'].includes(row.stage);
        const played=[row.home_goals,row.away_goals];
        const regulation=row.regulation_home!=null?[row.regulation_home,row.regulation_away]:null;
        const overall=[samples.all,year<1968?samples.early:year<2015?samples.middle:samples.modern];
        if(year>=2019) overall.push(samples.recent);
        if(neutral) overall.push(samples.neutral);
        if(year>=2019&&neutral) overall.push(samples.recentNeutral);
        if(year%5===4) overall.push(samples.heldOut);
        for(const [real] of overall) count(real,...played);
        if(regulation) count(samples.regulation[0],...regulation);
        const homeRatings=rate(home,cfg),awayRatings=rate(away,cfg);
        for(let i=0;i<repeats;i++) {
          const match=createMatch(home,away,{competition,cfg,neutral:!!neutral,rng:rng(seed+'|'+id+'|'+i),
            ratings:{home:homeRatings,away:awayRatings}});
          let score=match.playTo(90).score;
          if(regulation) count(samples.regulation[1],...score);
          if(decisive && (cup==='euro'||row.stage==='final') && score[0]===score[1]) score=match.playTo(120).score;
          for(const [,sim] of overall) count(sim,...score);
        }
      }
      console.log(JSON.stringify({cup,patch,benchmark:matches.length,available:archive.stats.matchesCount,
        ...Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,v.map(summarize)]))}));
    }
  } finally {
    archive.db.close();
  }
}
