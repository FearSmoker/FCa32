import { parentPort } from 'node:worker_threads';
import { simulateMatch } from '../game/simulation.mjs';
import { engineConfig } from '../game/engine/adapter.mjs';

parentPort.on('message',({id,teams,competition})=>{
  try {
    const weights=teams.map(team=>new Map(team.historicalWeights));
    for (const [side,team] of teams.entries()) {
      team.plan.players=team.plan.players.map(player=>({...player,battleSide:side}));
    }
    const cfg=engineConfig(competition);
    cfg.chem.sharedSeasonWeight=(a,b,first,second)=>
      weights[a.battleSide]?.get(JSON.stringify([[a.pid,b.pid].sort(),first.cup??second.cup]))??1;
    const replay=simulateMatch(...teams,{id,seed:'vs-battle|'+id,competition,cfg,neutral:true,decisive:true,recordLiveStats:true});
    parentPort.postMessage({id,replay});
  } catch (error) {
    parentPort.postMessage({id,error:String(error)});
  }
});
