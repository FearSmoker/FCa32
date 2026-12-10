"""Add vetted historical player totals to existing catalogs without rebuilding fixtures."""

import argparse
import json
import shutil
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

from build_leagues import ROOT, dump, new_club, new_stint
from extend_history import (
    COUNTRIES, alias_table, load_people, lookup, person_id, read_supplement, write_player_identities,
    write_season_player_stats,
)
from historical_players import roster_positions
from profiles import normalized, ratings


def rated_stint(year, club_id, pid, club, player, roles):
    stint = new_stint(year, club_id, pid, club)
    apps = player['apps']
    minutes = player['minutes'] if player['minutes'] is not None else apps*(88 if year <= 1967 else 73)
    stint.update(p=player, apps=apps, minutes=minutes, starts=player['starts'] or 0,
        goals=player['goals'] or 0, assists=player['assists'] or 0, primary=roles[0], roles=roles,
        ga_minutes=apps*90, conceded=round(club['ga']*apps/club['played']),
        goals_known=player['goals'] is not None, assists_known=player['assists'] is not None, clean_known=False)
    return stint


def import_season(db, code, year, records, people, identity_index, nationals):
    edition = db.execute("""SELECT e.champion_id,h.source_urls,h.title_vacant
        FROM historical_editions h JOIN editions e USING(edition_year)
        WHERE edition_year=? AND e.status='completed'""",(year,)).fetchone()
    if not edition:
        return 0
    champion, source_urls, vacant = edition

    clubs, aliases = {}, []
    for cid, label, games, gf, ga, points, prior_aliases in db.execute("""
        SELECT e.team_id,e.team_name,e.played_matches,e.goals_for,e.goals_against,e.points,t.aliases
        FROM edition_teams e JOIN teams t USING(team_id) WHERE e.edition_year=?""",(year,)):
        if not games:
            continue
        club = new_club(label)
        club.update(played=games,gf=gf,ga=ga,points=points,ppg=points/games,gdpg=(gf-ga)/games)
        clubs[cid] = club
        aliases.append(dict(team_id=cid,team_name=label,aliases=json.loads(prior_aliases)))
    alias_index = alias_table(aliases,COUNTRIES[code])

    existing_names = defaultdict(set)
    existing_ids = defaultdict(set)
    existing_goals = Counter()
    existing_apps = Counter()
    for cid, pid, name, aliases, apps, goals in db.execute("""
        SELECT e.team_id,p.player_id,p.player_name,p.aliases,e.appearances,e.goals
        FROM player_editions e JOIN players p USING(player_id) WHERE edition_year=?""",(year,)):
        existing_names[cid].update(normalized(n) for n in [name,*json.loads(aliases)])
        existing_ids[cid].add(pid)
        existing_goals[cid] += goals
        existing_apps[cid] += apps

    candidates = defaultdict(dict)
    for record in records:
        cid = lookup(alias_index,COUNTRIES[code],record['club'])
        club = clubs.get(cid)
        role = roster_positions(record['role'],year-1)
        name = normalized(record['player'])
        if not club or not role or not name or not 0 < (record['apps'] or 0) <= club['played']:
            continue
        pid = person_id(record,identity_index)
        if pid in existing_ids[cid] or name in existing_names[cid] or normalized(record['full']) in existing_names[cid]:
            continue
        candidates[cid].setdefault(pid,(record,role))

    players, stints = {}, {}
    scored, assists = Counter(), Counter()
    for cid, entries in candidates.items():
        club = clubs[cid]
        if existing_apps[cid]+sum(record['apps'] for record,_ in entries.values()) > club['played']*16:
            continue
        known_goals = existing_goals[cid]+sum(record['goals'] or 0 for record,_ in entries.values())
        for pid,(record,role) in entries.items():
            if known_goals>club['gf']:
                record={**record,'goals':None}
            players[pid] = record
            stints[cid,pid] = rated_stint(year,cid,pid,club,record,role)
            scored[pid] += record['goals'] or 0
            assists[pid] += record['assists'] or 0
    if not stints:
        return 0

    # Only league-wide totals provide an evidenced scorer award. The roster backfill may cover a subset.
    ratings(stints.values(),{year:dict(champion='' if vacant else champion,goals=scored,assists=assists,
        award_coverage=False)},set())
    write_player_identities(db,players,people,nationals)
    write_season_player_stats(db,year,stints,'Historical season records')
    for cid in {cid for cid,_ in stints}:
        db.execute("""UPDATE edition_teams SET squad_players=(SELECT count(*) FROM player_editions
            WHERE edition_year=? AND team_id=?) WHERE edition_year=? AND team_id=?""",(year,cid,year,cid))
    db.execute("""UPDATE historical_editions SET evidence=CASE WHEN evidence='results' THEN 'rosters' ELSE evidence END,
        source_urls=?,club_draft_count=(
            SELECT count(*) FROM (SELECT team_id FROM player_editions WHERE edition_year=? GROUP BY team_id
            HAVING count(*)>=11 AND sum(position='GK')>0)
        ) WHERE edition_year=?""",(dump(sorted(set(json.loads(source_urls))|{p['source'] for p in players.values()})),year,year))
    return len(stints)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('supplements',type=Path)
    parser.add_argument('--out',required=True,type=Path,help='Write updated catalog copies here')
    args=parser.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    people,identity_index=load_people(ROOT/'db/sources/archive (5)/players.csv')
    with sqlite3.connect(ROOT/'db/WorldCup_Player_Dataset.sqlite') as db:
        nationals={normalized(name):code for code,names in db.execute(
            "SELECT nationality_code,nationality_names FROM players WHERE nationality_code NOT IN ('','UNK','FIFA')")
            for name in json.loads(names)}

    changed={}
    for code in COUNTRIES:
        stints=defaultdict(list)
        read_supplement(args.supplements/f'{code}.wiki.csv',stints,backfill=True)
        if not stints:
            continue
        result=args.out/f'{code}.sqlite'
        if result.exists():
            raise FileExistsError(result)
        shutil.copyfile(ROOT/'db'/result.name,result)
        with sqlite3.connect(result) as db:
            db.execute('PRAGMA foreign_keys=ON')
            editions={}
            for year,rows in sorted(stints.items()):
                count=import_season(db,code,year+1,rows,people,identity_index,nationals)
                if count:
                    editions[year+1]=count
            if db.execute('PRAGMA foreign_key_check').fetchone() or db.execute('PRAGMA integrity_check').fetchone()!=('ok',):
                raise ValueError(f'Invalid catalog after supplement: {code}')
            changed[code]=editions
            print(code,sum(editions.values()),'added cards across',len(editions),'seasons',flush=True)
    (args.out/'changed-editions.json').write_text(json.dumps(changed,indent=2)+'\n')


if __name__=='__main__':
    main()
