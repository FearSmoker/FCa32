// Usage: node backend/scripts/engine/import-historical-tactics.mjs clubs.json nations.json [output.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { FORMATIONS } from '../../../frontend/src/config/brand.ts';
import { PLAYSTYLES } from '../../../frontend/src/config/tactics.ts';
import { Archive, normalize } from '../../src/db/catalog.mjs';
import { loadLeagues } from '../../src/db/leagues.mjs';

const [clubsFile, nationsFile, outputFile] = process.argv.slice(2);
if (!clubsFile || !nationsFile) throw new Error('Provide the club and World Cup tactics JSON files.');
const clubs = JSON.parse(readFileSync(clubsFile, 'utf8'));
const nations = JSON.parse(readFileSync(nationsFile, 'utf8'));
const playstyles = new Map(Object.values(PLAYSTYLES).flat().map(([id, name]) => [name, id]));

// Prefer the named club's primary profile over duplicate entries with a suffix.
const alternativeNames = {
  'Real Madrid':['Real Madrid C.F.'],
  'Arsenal':['Arsenal FC'],
  'Chelsea':['Chelsea FC'],
  'Liverpool':['Liverpool FC'],
  'Celtic':['Celtic FC'],
  'Panathinaikos':['Panathinaikos FC'],
  'Maccabi Haifa':['Maccabi Haifa FC'],
  'Bayern Munich':['FC Bayern München','Bayern Munchen','Bayern München'],
  'Inter Milan':['FC Internazionale Milano','Internazionale','Inter'],
  'Atlético Madrid':['Atlético de Madrid'],
  'Sporting CP':['Sporting Clube de Portugal','Sporting Lisbon'],
  'Club Brugge':['Club Brugge KV'],
  'Galatasaray':['Galatasaray A.Ş.'],
  'FC Red Bull Salzburg':['FC Salzburg','SV Austria Salzburg','SV Casino Salzburg'],
  'AC Sparta Prague':['AC Sparta Praha'],
  'SK Slavia Prague':['SK Slavia Praha'],
  'PFC CSKA Moscow':['PFC CSKA Moskva'],
  'FC Spartak Moscow':['FC Spartak Moskva'],
  'FC Lokomotiv Moscow':['FC Lokomotiv Moskva'],
  'FC Torpedo Moscow':['FC Torpedo Moskva'],
  'FC Zenit Saint Petersburg':['FC Zenit'],
  'FC Rubin Kazan':['FC Rubin'],
  'CSKA Sofia':['PFC CSKA Sofia'],
  'Steaua București (FCSB)':['Steaua București','FC Steaua București','FCSB'],
  'Red Star Belgrade':['FK Crvena Zvezda'],
  'FK Partizan':['FK Partizan Beograd'],
  'FK Partizani Tirana':['FK Partizani'],
  'GNK Dinamo Zagreb':['GNK Dinamo'],
  'FK Dukla Prague':['FK Dukla Praha'],
  'Dynamo Dresden':['1. FC Dynamo Dresden'],
  'FC Basel':['FC Basel 1893'],
  'SK Rapid Wien':['SK Rapid'],
  'Standard Liège':['R. Standard de Liège'],
  'Trabzonspor':['Trabzonspor A.Ş.'],
  'Real Sociedad':['Real Sociedad de Fútbol'],
  'Deportivo La Coruña':['Real Club Deportivo La Coruña','Deportivo de La Coruña','Deportivo'],
  'Deportivo Alavés':['Alavés','CD Alaves'],
  'Real Betis':['Real Betis Balompié'],
  'RCD Espanyol':['Espanyol','RCD Espanyol Barcelona'],
  'Celta Vigo':['Celta de Vigo'],
  'CA Osasuna':['Osasuna'],
  'Racing de Santander':['Racing Santander'],
  'Albacete Balompié':['Albacete'],
  'Recreativo de Huelva':['Recreativo Huelva'],
  'Gimnàstic de Tarragona':['Gimnastic'],
  'Sporting de Gijón':['Sporting Gijon'],
  'Burgos CF':['Real Burgos'],
  'Lech Poznań':['KKS Lech Poznań'],
  'Legia Warsaw':['Legia Warszawa'],
  'Vålerenga':['Vålerenga Fotball'],
  'Union Luxembourg':['US Luxembourg'],
  'KuPS':['KuPS Kuopio'],
  'PFC Ludogorets Razgrad':['PFC Ludogorets 1945'],
  'Botev Plovdiv':['PFC Botev Plovdiv'],
  'FC Kairat':['FC Kairat Almaty'],
  'Royale Union Saint-Gilloise':['R. Union Saint-Gilloise','Union Saint-Gilloise'],
  '1. FC Köln':['FC Cologne','FC Köln'],
  'Hamburger SV':['Hamburg SV'],
  '1. FSV Mainz 05':['Mainz'],
  '1. FC Heidenheim':['1. Fußballclub Heidenheim 1846'],
  'TSV 1860 Munich':['TSV 1860 Munchen'],
  'KFC Uerdingen 05':['Bayer 05 Uerdingen'],
  'Eintracht Frankfurt':['Frankfurter SG Eintracht'],
  'MSV Duisburg':['Meidericher SV'],
  'TSG 1899 Hoffenheim':['1899 Hoffenheim','TSG Hoffenheim'],
  '1. FC Nürnberg':['1.FC Nuremberg'],
  'Tennis Borussia Berlin':['TeBe Berlin'],
  'Olympique de Marseille':['Olympique Marseille'],
  'Olympique Lyonnais':['Olympique Lyon'],
  'FC Sochaux-Montbéliard':['FC Sochaux'],
  'FC Girondins de Bordeaux':['Girondins Bordeaux','FC Girondins Bordeaux','BORDEAUX'],
  'RC Strasbourg Alsace':['RC Strasbourg'],
  'Stade de Reims':['Stade Reims'],
  'AS Nancy Lorraine':['AS Nancy','NANCY'],
  'Stade Malherbe Caen':['SM Caen'],
  'Stade Lavallois':['Stade Laval'],
  'En Avant Guingamp':['EA Guingamp'],
  'Stade Brestois 29':['Stade Brestois','Brest'],
  'Sporting Club Toulon':['Sporting Toulon Var'],
  'CS Sedan Ardennes':['CS Sedan','UA Sedan-Torcy'],
  'Montpellier HSC':['SO Montpellier'],
  'Red Star F.C.':['Red Star'],
  'Le Mans FC':['Le Mans UC 72'],
  'ESTAC Troyes':['Troyes AF','Troyes','ATAC Troyes'],
  'AS Saint-Étienne':['ST ETIENNE'],
  'LOSC Lille':['OSC LILLE'],
  'Angers SCO':['Angers'],
  'Nîmes Olympique':['Sporting Club Nîmois'],
  'Atalanta BC':['Atalanta'],
  'Palermo FC':['US Palermo'],
  'LR Vicenza':['Lanerossi Vicenza','Vicenza Calcio','Vicenza'],
  'SPAL':['SPAL 1907 Ferrara'],
  'Parma Calcio 1913':['Parma AC','Parma FC','Parma'],
  'AS Roma':['Associazione Sportiva Roma'],
  'SS Lazio':['Società Sportiva Lazio S.p.A.'],
  'Genoa CFC':['Genova 1893 Circolo del Calcio'],
  'Bologna FC 1909':['Bologna Football Club 1909','Bologna FC'],
  'Como 1907':['Como','Como Calcio'],
  'US Livorno 1915':['US Livorno','AS Livorno','Livorno'],
  'Reggina 1914':['Reggina Calcio'],
  'US Lecce':['Lecce'],
  'US Sassuolo':['Sassuolo'],
  'Pisa SC':['Pisa Sporting Club'],
  'Pescara Calcio':['Delfino Pescara 1936'],
  'US Salernitana 1919':['Salernitana Sport','Salernitana Calcio 1919'],
};
const nationalNames = {
  'United States':['USA'], 'Cape Verde':['Cabo Verde'], 'Czech Republic':['Czechia'],
  'Iran':['IR Iran'], 'Ivory Coast':["Côte d'Ivoire"], 'DR Congo':['Congo DR'],
  'Turkey':['Türkiye'], 'Serbia':['Yugoslavia'],
};
const competitionNames = {
  'premier-league':['Premier League','Football League First Division','England First Division'],
  'la-liga':['La Liga','Spain First Division','Primera División'],
  'bundesliga':['Bundesliga','Germany First Division','Oberliga'],
  'serie-a':['Serie A','Italy First Division'],
  'ligue-1':['Ligue 1','French Division 1','France First Division','Division 1'],
};
const uclCompetitions = ['UEFA Champions League','European Cup'];
const stripped = name => normalize(name).split(' ').filter(part=>
  !['fc','cf','cfc','afc','sv','sc','ac','ssc','as','fk','sk','if','bk','ik','rc','rsc','calcio','cd','ud','sad'].includes(part)
).join('');
const compact = name => normalize(name).replaceAll(' ', '');

function index(keys, transform) {
  return Map.groupBy(keys, transform);
}
function resolver(data, aliases, national) {
  const keys = Object.keys(data);
  const exact = index(keys, compact);
  const short = index(keys, stripped);
  const alternate = new Map(Object.entries(aliases).flatMap(([key, entries]) =>
    entries.map(name => [compact(name), key])));
  const historical = new Map();
  if (national) for (const [key, seasons] of Object.entries(data)) for (const [year,row] of Object.entries(seasons)) {
    const label = year + '/' + compact(row.historical_name);
    const matches = historical.get(label) ?? [];
    matches.push(key);
    historical.set(label, matches);
  }
  return (name, year, archivedAliases) => {
    const normalized = compact(name);
    const oldNation = historical.get(year + '/' + normalized);
    if (oldNation?.length === 1) return oldNation;
    const alias = alternate.get(normalized);
    const same = [...(exact.get(normalized) ?? [])].sort((a,b) => Number(b === name) - Number(a === name));
    const nearby = short.get(stripped(name));
    const matchedAliases = archivedAliases.flatMap(key => exact.get(key) ?? []);
    return [...new Set([...(alias && data[alias] ? [alias] : []), ...same,
      ...(nearby?.length === 1 ? nearby : []), ...matchedAliases])];
  };
}

function profile(row) {
  const formations = [...new Set(row.formations_tried.map(shape => shape === 'WM' ? '3-2-2-3' : shape))];
  const styles = [...new Set(row.playstyles_tried.map(name => {
    if (!playstyles.has(name)) throw new Error('Unknown playstyle ' + name);
    return playstyles.get(name);
  }))];
  if (!formations.length || !styles.length || formations.some(shape => !Object.hasOwn(FORMATIONS, shape)))
    throw new Error('Invalid tactic profile: ' + JSON.stringify(row));
  return [formations, styles];
}

const worldcup = new Archive('worldcup');
const ucl = new Archive('ucl');
const archives = [worldcup, ucl, ...Array.from(loadLeagues(ucl).values(), league => league.archive).filter(archive => archive !== ucl)];
const resolveClub = resolver(clubs, alternativeNames, false);
const resolveNation = resolver(nations, nationalNames, true);
const profiles = [];
const profileIds = new Map();
const squads = {};
const leagueFallbacks = {};
for (const archive of archives) {
  const national = archive === worldcup;
  const league = !national && archive !== ucl;
  const accepted = archive === ucl ? uclCompetitions : competitionNames[archive.code];
  const priority = new Map(accepted?.map((label,i)=>[label,i]));
  const archiveNames = archive.db.prepare('SELECT team_id, team_name, aliases FROM teams').all();
  const aliases = new Map(archiveNames.map(({team_id,team_name,aliases})=>[team_id,
    [...new Set([team_name,...JSON.parse(aliases)].map(compact))]]));
  const aliasesSeen = index([...aliases.values()].flat(), name=>name);
  const missing = [];
  let matched = 0;
  let fallbackCount = 0;
  for (const squad of archive.squads) {
    if (squad.stage_reached === 'qualifying') continue;
    const year = squad.edition_year;
    const edition = national ? String(year) : (year - 1) + '-' + String(year % 100).padStart(2,'0');
    const knownAliases = aliases.get(squad.team_id).filter(name=>name.length>=4&&aliasesSeen.get(name).length===1);
    const candidates = (national ? resolveNation : resolveClub)(squad.team_name, edition, knownAliases);
    const seasons = candidates.flatMap(key => {
      const season = (national ? nations : clubs)[key]?.[edition];
      return season ? [season] : [];
    });
    const direct = national ? seasons[0] : seasons.flatMap(season => season[league ? 'leagues' : 'ucl'] ?? [])
      .filter(record => priority.has(record.competition))
      .sort((a,b) => league ? priority.get(a.competition) - priority.get(b.competition) : 0)[0];
    const row = direct ?? (league ? seasons.flatMap(season => season.ucl ?? [])
      .find(record => uclCompetitions.includes(record.competition)) : undefined);
    if (!row) {
      missing.push([squad.team_name, year]);
      continue;
    }
    const entry = profile(row);
    const key = JSON.stringify(entry);
    if (!profileIds.has(key)) {
      profileIds.set(key, profiles.length);
      profiles.push(entry);
    }
    if (direct) {
      squads[squad.squad_id] = profileIds.get(key);
      matched++;
    } else {
      leagueFallbacks[squad.squad_id] = profileIds.get(key);
      fallbackCount++;
    }
  }
  console.log(JSON.stringify({catalog:archive.code, matched, uclFallbacks:fallbackCount, missing:missing.length,
    recentMissing:missing.filter(([,year])=>year>=2025)}));
  archive.db.close();
}
const output = outputFile ?? new URL('../../db/reference/historical-ai-tactics.json', import.meta.url);
writeFileSync(output, JSON.stringify({profiles,squads,leagueFallbacks})+'\n');
