const cupStages = new Map([
  ['round of 32', 1], ['knockout phase play-offs', 1], ['ko play-offs', 1],
  ['round of 16', 2], ['second round', 2], ['third round', 2],
  ['quarter-finals', 3], ['second group stage', 3],
  ['semi-finals', 4], ['third-place match', 4], ['final round', 4], ['final', 5],
]);

// The archives store the tied score, without the shootout. These are the
// winners recorded in the UEFA and FIFA final results.
// UEFA: https://www.uefa.com/uefachampionsleague/news/0252-0e98c715bb79-dea77f56e2bd-1000/
// FIFA: https://www.fifa.com/en/tournaments/mens/worldcup/articles/world-cup-champions-1982-2026-italy-argentina-germany-brazil-france-spain
const shootoutWinners = {
  ucl: {
    'uefa:986':'uefa:7889', 'uefa:63987':'uefa:2614166', 'uefa:4086':'uefa:50062',
    'uefa:4373':'uefa:50069', 'uefa:52534':'uefa:50139', 'uefa:67752':'uefa:50037',
    'uefa:71176':'uefa:50058', 'uefa:80813':'uefa:7889', 'uefa:301604':'uefa:52682',
    'uefa:2007693':'uefa:52914', 'uefa:2015789':'uefa:50051', 'uefa:2047742':'uefa:52747',
  },
  worldcup: {'M-1994-52':'wc:T-09', 'M-2006-64':'wc:T-41', 'M-2022-64':'wc:T-03'},
};

export const squadKey = (year, teamId) => year+'|'+teamId;

function cupOutcomes(archive) {
  const world = archive.code === 'worldcup';
  const titleStage = world ? 5 : 6;
  const rounds = archive.db.prepare(`
    SELECT m.*, e.status AS edition_status
    FROM matches m JOIN editions e USING(edition_year)
    WHERE m.status='played' AND m.phase IN ('main','finals')
      AND m.home_goals IS NOT NULL AND m.away_goals IS NOT NULL
    ORDER BY m.match_date,m.match_id`);
  const outcomes = new Map();
  const winners = new Map();
  const finalGroup = new Map();
  for (const match of rounds.iterate()) {
    const {edition_year:year,home_team_id:home,away_team_id:away,home_goals:h,away_goals:a} = match;
    const stage = match.stage.toLowerCase();
    const winner = h > a ? home : h < a ? away : null;
    let finishStage = cupStages.get(stage) ?? 0;
    // World Cup uses the guide's standard five steps. Its round of 32 is
    // distinct from a group exit, but sits between the group and last 16.
    if (world && finishStage) finishStage -= stage === 'round of 32' ? .5 : 1;
    if (match.edition_status !== 'completed') finishStage = 0;
    for (const id of [home,away]) {
      const key = squadKey(year,id);
      const row = outcomes.get(key) ?? {finishStage:0,championStage:titleStage,wins:0,matchesPlayed:0};
      row.finishStage = Math.max(row.finishStage,finishStage);
      row.wins += Number(id === winner);
      row.matchesPlayed++;
      outcomes.set(key,row);
    }
    if (match.edition_status !== 'completed') continue;
    if (stage === 'final') {
      const champion = winner ?? shootoutWinners[world ? 'worldcup' : 'ucl'][match.match_id];
      if (champion === home || champion === away) winners.set(year,champion);
    } else if (world && year === 1950 && stage === 'final round') {
      for (const id of [home,away])
        finalGroup.set(id,(finalGroup.get(id) ?? 0) + (winner ? 2 * Number(id === winner) : 1));
    }
  }
  if (finalGroup.size) {
    const [champion,runnerUp,...others] = [...finalGroup].sort((a,b) => b[1]-a[1]);
    if (champion[1] > runnerUp?.[1]) winners.set(1950,champion[0]);
    if (runnerUp) outcomes.get(squadKey(1950,runnerUp[0])).finishStage = 4;
    for (const [id] of others) outcomes.get(squadKey(1950,id)).finishStage = 3;
  }
  for (const [year,id] of winners) outcomes.get(squadKey(year,id)).finishStage = titleStage;
  return outcomes;
}

const pointsPerGame = (code,year) => code === 'ligue-1' && year === 2020;
const standingPoints = (row,perGame) => perGame ? row.points / Math.max(1,row.played_matches) : row.points;
const goalBalance = (row,average) => average ? row.goals_for / Math.max(1,row.goals_against) : row.goals_for-row.goals_against;

function leagueOutcomes(archive) {
  const archiveHistory = archive.historical
    ? 'LEFT JOIN historical_editions h USING(edition_year) LEFT JOIN historical_clubs c USING(edition_year,team_id)'
    : '';
  const historicalFields = archive.historical
    ? 'h.title_vacant,h.points_for_win,c.phase,c.wins,c.draws,c.losses'
    : '0 AS title_vacant,NULL AS points_for_win,NULL AS phase,NULL AS wins,NULL AS draws,NULL AS losses';
  const teams = archive.db.prepare(`
    SELECT t.*,e.team_count,e.champion_id,e.status,${historicalFields}
    FROM edition_teams t JOIN editions e USING(edition_year) ${archiveHistory}`).all();
  const editions = Map.groupBy(teams,row => row.edition_year);
  const results = new Map();
  const headToHead = new Map();
  for (const [year,rows] of editions) {
    const perGame = pointsPerGame(archive.code,year);
    if (!perGame && archive.code !== 'la-liga' && archive.code !== 'serie-a') continue;
    for (const group of Map.groupBy(rows,row => standingPoints(row,perGame)).values()) {
      if (group.length<2) continue;
      for (const row of group) headToHead.set(squadKey(year,row.team_id),{group,points:0,margin:0});
    }
  }
  for (const match of archive.db.prepare(`
    SELECT edition_year,home_team_id,away_team_id,home_goals,away_goals FROM matches
    WHERE status='played' AND home_goals IS NOT NULL AND away_goals IS NOT NULL`).iterate()) {
    const {edition_year:year,home_team_id:home,away_team_id:away,home_goals:h,away_goals:a} = match;
    const homeKey = squadKey(year,home), awayKey = squadKey(year,away);
    for (const [key,scored,conceded] of [[homeKey,h,a],[awayKey,a,h]]) {
      const result = results.get(key) ?? {wins:0,matchesPlayed:0};
      result.wins += Number(scored > conceded);
      result.matchesPlayed++;
      results.set(key,result);
    }
    const first = headToHead.get(homeKey), second = headToHead.get(awayKey);
    if (first && second?.group === first.group) {
      const win = first.group[0].points_for_win ?? 3;
      first.points += h > a ? win : Number(h === a);
      second.points += a > h ? win : Number(h === a);
      first.margin += h-a;
      second.margin += a-h;
    }
  }
  const outcomes = new Map();
  for (const [year,rows] of editions) {
    const perGame = pointsPerGame(archive.code,year);
    const average = (archive.code==='premier-league'&&year<=1976)||(archive.code==='bundesliga'&&year<=1969);
    const champion = row => row.status === 'completed' && !row.title_vacant && row.team_id === row.champion_id;
    const tier = row => {
      const phases = JSON.parse(row.phase ?? '[]');
      if (phases.includes('final') || phases.includes('championship') || phases.includes('split_a')) return 0;
      if (phases.includes('split_c')) return 2;
      return 1;
    };
    rows.sort((a,b) => {
      const first = headToHead.get(squadKey(year,a.team_id)), second = headToHead.get(squadKey(year,b.team_id));
      return Number(champion(b))-Number(champion(a)) || tier(a)-tier(b) ||
        standingPoints(b,perGame)-standingPoints(a,perGame) ||
        (second?.points??0)-(first?.points??0) || (second?.margin??0)-(first?.margin??0) ||
        goalBalance(b,average)-goalBalance(a,average) || b.goals_for-a.goals_for ||
        a.team_id.localeCompare(b.team_id);
    });
    for (const [index,row] of rows.entries()) {
      const key = squadKey(year,row.team_id);
      const championStage = row.team_count - 1;
      const finishStage = row.status !== 'completed' ? 0 : champion(row) ? championStage
        : Math.max(0,Math.min(championStage-1,row.team_count-index-1));
      const result = row.wins === null ? results.get(key)
        : {wins:row.wins,matchesPlayed:row.wins+row.draws+row.losses};
      outcomes.set(key,{finishStage,championStage,...result});
    }
  }
  return outcomes;
}

export function squadOutcomes(archive) {
  if (archive.international) return new Map(archive.db.prepare(
    'SELECT edition_year,team_id,finish_stage finishStage,champion_stage championStage,wins,played_matches matchesPlayed FROM edition_teams'
  ).all().map(row => [squadKey(row.edition_year,row.team_id),row]));
  return archive.clubTactics ? leagueOutcomes(archive) : cupOutcomes(archive);
}
