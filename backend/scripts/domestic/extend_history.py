"""Extend existing domestic catalogs with sourced early fixtures and player records."""
import argparse
import csv
import hashlib
import re
import shutil
import sqlite3
from collections import Counter, defaultdict
from datetime import date
from itertools import combinations
import json
from pathlib import Path

from build_leagues import ROOT, LEAGUES, batch, dump, new_stint, new_club, season_label
from current_season import current_games
from historical_results import csv_fixtures, name, THREE_POINTS
from historical_players import (
    ENGLISH_GUIDE, FRENCH_ARCHIVE, GERMAN_GUIDE, SPANISH_ARCHIVE, guide, premier, serie_a, footy_seasons,
    roster_positions, num,
)
from profiles import LINE, POSITIONS, normalized, ratings, tactics

COUNTRIES=dict(zip(("premier-league","la-liga","serie-a","bundesliga","ligue-1"),
                   ("england","spain","italy","germany","france")))
ERA_SCHEMA="""
CREATE TABLE IF NOT EXISTS historical_editions(
 edition_year INTEGER PRIMARY KEY REFERENCES editions, points_for_win INTEGER NOT NULL,
 format TEXT NOT NULL, evidence TEXT NOT NULL, competition_name TEXT NOT NULL, source_urls TEXT NOT NULL,
 fixture_dates_recorded INTEGER NOT NULL, postponed_or_awarded INTEGER NOT NULL,
 club_draft_count INTEGER NOT NULL, historical_champion TEXT, title_vacant INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS historical_clubs(
 edition_year INTEGER NOT NULL,team_id TEXT NOT NULL,phase TEXT NOT NULL,
 wins INTEGER NOT NULL,draws INTEGER NOT NULL,losses INTEGER NOT NULL,
 attack_factor REAL NOT NULL,defence_factor REAL NOT NULL,
 FOREIGN KEY(edition_year,team_id) REFERENCES edition_teams(edition_year,team_id),
 PRIMARY KEY(edition_year,team_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS historical_player_evidence(
 edition_year INTEGER NOT NULL,team_id TEXT NOT NULL,player_id TEXT NOT NULL,
 goals_known INTEGER NOT NULL,assists_known INTEGER NOT NULL,minutes_known INTEGER NOT NULL,starts_known INTEGER NOT NULL,
 FOREIGN KEY(edition_year,team_id,player_id) REFERENCES player_editions(edition_year,team_id,player_id),
 PRIMARY KEY(edition_year,team_id,player_id)
) STRICT, WITHOUT ROWID;
"""
VACANT={("italy",2004),("france",1992)}
CHAMPIONS={("italy",1945):"Torino FC",("italy",2005):"Inter Milan",("france",1932):"Olympique Lillois",
           ("england",1952):"Arsenal",("england",1964):"Manchester United",("italy",1988):"Inter Milan"}
ERA_SHAPES={"england":((1953,"2-3-5"),(1965,"3-2-2-3"),(1973,"4-3-3"),(2000,"4-4-2")),
    "spain":((1954,"2-3-5"),(1963,"3-2-2-3"),(1975,"4-3-3"),(1997,"4-4-2")),
    "italy":((1950,"2-3-5"),(1964,"3-2-2-3"),(1975,"5-3-2"),(1998,"4-4-2")),
    "germany":((1973,"4-3-3"),(1999,"3-5-2")),
    "france":((1954,"2-3-5"),(1965,"3-2-2-3"),(1976,"4-3-3"),(2000,"4-4-2"))}
DOCUMENTED_TACTICS={
    ("england","arsenal"):(1928,1933,"3-2-2-3","attacking","wing_play",
        "https://www.arsenal.com/feature/greatest-50-players-49.-david-jack-asx185p5EDtk"),
    ("italy","intermilan"):(1960,1967,"5-3-2","ultra_defensive","catenaccio",
        "https://wrap.warwick.ac.uk/id/eprint/46628/1/WRAP_THESIS_Carter_2002.pdf#page=325"),
    ("spain","fcbarcelona"):(1988,1995,None,"attacking","vertical_possession",
        "https://www.fcbarcelona.com/en/card/643913/1988-1996-the-era-of-the-dream-team"),
    ("france","fcnantes"):(1994,1994,None,"attacking","vertical_possession",
        "https://ligue1.com/en/articles/l1_article_2997-"),
    ("germany","borussiamonchengladbach"):(1965,1974,None,"attacking","wing_play",
        "https://www.bundesliga.com/en/bundesliga/news/10-things-rhine-derby-cologne-borussia-monchengladbach-explained-weisweiler-17976"),
}
BRIEF_NAMES={"inter":"Inter Milan","juventus":"Juventus FC","barca":"FC Barcelona","bayern":"Bayern München",
    "strasbourgalsace":"RC Strasbourg","sportingtoulon":"Sporting Toulon Var","racingclubdefrance":"Racing Club de France"}
CLUB_STOPWORDS={"fc","cf","afc","as","ssc","ac","rc","sc","vfl","vfb","tsv","sv","bsc","us","calcio","football","club",
    "realclub","clubdeportivo","cd","ud","cs","sd","fk","1","04","05","09","96","1899","1909","1907","1860"}
ITALIAN_ROSTER_ALIASES={
    "unionetriestina":"Triestina","spal1907ferrara":"SPAL","usalessandria1912":"Alessandria",
    "calciolecco1912":"Lecco","acrmessina":"Messina","fcmessina":"Messina","asvarese1910":"Varese",
    "lanerossivicenza":"Vicenza","salernitanasport":"US Salernitana","salernitanacalcio1919":"US Salernitana",
}


def club_key(value):
    from unicodedata import normalize
    plain=normalize("NFKD",value).encode("ascii","ignore").decode().lower()
    words=[word for word in re.findall(r"[a-z0-9]+",plain) if word not in CLUB_STOPWORDS]
    return "".join(words) or normalized(value)


def alias_table(rows, country):
    index=defaultdict(set)
    for row in rows:
        for label in (row["team_name"],name(country,row["team_name"]),*row.get("aliases",[])):
            for key in ("="+normalized(label),"~"+club_key(label)):
                index[key].add(row["team_id"])
    return index


def lookup(index, country, label):
    show=name(country,BRIEF_NAMES.get(normalized(label),label))
    for key in ("="+normalized(show),"~"+club_key(show),"="+normalized(label),"~"+club_key(label)):
        found=index.get(key,())
        if len(found)==1:
            return next(iter(found))
    return None


def stable(prefix,*parts):
    return prefix+hashlib.sha256("|".join(parts).encode()).hexdigest()[:18]


def normalized_clubs(db,country,fixtures):
    known=[dict(team_id=t,team_name=n,aliases=json.loads(a)) for t,n,a in
           db.execute("SELECT team_id,team_name,aliases FROM teams")]
    index=alias_table(known,country)
    team_names=sorted({g[side] for _,ms in fixtures for g in ms for side in ("home","away")})
    teams={}
    added={}
    for label in team_names:
        ident=lookup(index,country,label)
        if not ident:
            ident=stable("hist:",country,club_key(label))
            added.setdefault(ident,dict(team_id=ident,team_name=label,aliases=[]))
        teams[label]=ident
    return teams,added


def load_people(path):
    index=defaultdict(set)
    data={}
    with path.open(encoding="utf-8-sig",newline="") as f:
        for row in csv.DictReader(f):
            pid="tm:"+row["player_id"]
            date=row["date_of_birth"][:10]
            for n in (row["name"]," ".join(x for x in (row["first_name"],row["last_name"]) if x)):
                if date and n: index[date,normalized(n)].add(pid)
            data[pid]=row
    return data,index


def person_id(stint, index):
    candidates=set()
    for label in (stint["player"],stint["full"]):
        candidates.update(index.get((stint["birth"],normalized(label)),()))
    if len(candidates)==1: return next(iter(candidates))
    if stint.get("transfermarkt_id"):
        return "tm:"+stint["transfermarkt_id"]
    if stint.get("wikidata_id"):
        return "wd:"+stint["wikidata_id"]
    if stint["birth"]:
        return stable("hist-p:",stint["birth"],normalized(stint["player"]))
    return stint["source_id"] or stable("hist-p:",str(stint["year"]),stint["club"],stint["player"])


def read_supplement(path, rows, *, backfill=False):
    if not path or not path.exists():
        return
    with path.open(encoding="utf-8-sig",newline="") as stream:
        for player in csv.DictReader(stream):
            for col in ("year","apps","goals","minutes","starts","assists"):
                player[col]=num(player.get(col))
            player["backfill"]=backfill
            rows[player["year"]].append(player)


def same_birth(a,b):
    return not a or not b or abs((date.fromisoformat(a)-date.fromisoformat(b)).days)<=1


def attach_footy_matches(years, foot, country):
    """Join verified pairs and outcomes, supplement positions and rounds from lineup feeds."""
    for year, fixtures in years:
        if year not in foot["stints"]:continue
        primary=defaultdict(list)
        for game in fixtures:
            primary[game["date"],game["hg"],game["ag"]].append(game)
        candidates=defaultdict(Counter)
        source_matches={id_:m for id_,m in foot["fixtures"].items() if foot["years"][m["season_id"]]==year
                        and m["matchday"].isdigit() and m["home_goals"].isdigit() and m["away_goals"].isdigit()
                        and not m["stage"].lower().startswith(("playoff","relegation"))}
        for m in source_matches.values():
            home,away=m["home_team_id"],m["away_team_id"]
            key=m["local_date"],int(m["home_goals"]),int(m["away_goals"])
            for record in primary.get(key,[]):
                candidates[home][record["home"]]+=1
                candidates[away][record["away"]]+=1
        mapping={}
        used=set()
        for id_,votes in sorted(candidates.items(),key=lambda pair:-pair[1].most_common(1)[0][1]):
            target,n=votes.most_common(1)[0]
            if target not in used and n>=7:
                mapping[id_]=target
                used.add(target)
        games={(g["home"],g["away"]):g for g in fixtures}
        pairs=[]
        for mid,m in source_matches.items():
            pair=tuple(mapping.get(m[key]) for key in ("home_team_id","away_team_id"))
            g=games.get(pair)
            if g and (g["hg"],g["ag"])==(int(m["home_goals"]),int(m["away_goals"])):
                pairs.append((g,mid,m))
        complete=len({(g["home"],g["away"]) for g,_,_ in pairs})==len(fixtures)
        for g, mid, m in pairs:
            g["footy"]=mid
            g["footy_teams"]=(m["home_team_id"],m["away_team_id"])
            if complete:
                g["round"]=int(m["matchday"])
        for st in foot["stints"][year]:
            for id_, target in mapping.items():
                if foot["clubs"][id_]==st["club"]:
                    st["club"]=target
                    break


def update_squad_view(db):
    sql=db.execute("SELECT sql FROM sqlite_master WHERE name='game_draft_squads'").fetchone()[0]
    if 'LEFT JOIN counts' in sql:
        return
    sql=sql.replace("JOIN counts c","LEFT JOIN counts c")
    sql=sql.replace("1.0 roster_coverage","CASE WHEN c.draft_cards IS NULL THEN 0.0 ELSE 1.0 END roster_coverage")
    for col in ("draft_cards","goalkeepers","defenders","midfielders","forwards"):
        sql=re.sub(rf"c\.{col}(?!\s+IS|\s+cards_with)",rf"coalesce(c.{col},0) {col}",sql)
    sql=sql.replace("c.draft_cards cards_with_appearance","coalesce(c.draft_cards,0) cards_with_appearance")
    db.execute("DROP VIEW game_draft_squads")
    db.execute(sql)


def initial_tactics(country,year,club,league,attack,defence):
    # Era shapes and relative scoring are priors. The records do not measure pressing or block height.
    shape=next((s for cutoff,s in ERA_SHAPES[country] if year<cutoff),"4-2-3-1")
    if country=="italy" and 1964<=year<1975 and defence<.84 and attack<1.05:
        return shape,"defensive","low_block"
    if year<1975 and attack>1.42 and defence>=.85:
        return shape,"attacking","wing_play"
    if attack<.78 and league<2.8:
        return shape,"defensive","long_ball_counter"
    if shape in ("4-3-3","3-5-2") and attack>1.12:
        return shape,"balanced","wide_build_up"
    return shape,"balanced","mid_block"


def clear_imported_rows(db, season):
    """Replace one imported range, including its contribution to career chemistry."""
    year_filter="edition_year<2013" if season is None else f"edition_year={season+1}"
    if not db.execute(f"SELECT 1 FROM historical_editions WHERE {year_filter} LIMIT 1").fetchone():
        return
    db.execute(f"""WITH legacy AS (
        SELECT player_a,player_b,sum(shared_matches) shared,sum(same_match_appearances) same,sum(overlap_unresolved_matches) unresolved
        FROM edition_chemistry_links WHERE {year_filter} GROUP BY player_a,player_b)
        UPDATE chemistry_links AS c SET shared_matches=shared_matches-legacy.shared,
          same_match_appearances=same_match_appearances-legacy.same,
          overlap_unresolved_matches=overlap_unresolved_matches-legacy.unresolved
        FROM legacy WHERE legacy.player_a=c.player_a AND legacy.player_b=c.player_b""")
    db.execute("DELETE FROM chemistry_links WHERE same_match_appearances=0")
    db.execute(f"DELETE FROM appearances WHERE match_id IN (SELECT match_id FROM matches WHERE {year_filter})")
    for table in ("historical_player_evidence","historical_clubs","game_card_profiles","club_tactics",
                  "edition_chemistry_links","player_editions","edition_teams","matches","historical_editions","editions"):
        db.execute(f"DELETE FROM {table} WHERE {year_filter}")
    db.execute("DELETE FROM teams WHERE team_id LIKE 'hist:%' AND team_id NOT IN (SELECT team_id FROM edition_teams)")
    db.execute("DELETE FROM players WHERE player_id NOT IN (SELECT player_id FROM player_editions)")


def write_player_identities(db, players, people, nationals):
    for pid,p in players.items():
        career=people.get(pid,{})
        citizenship=p.get("country") or career.get("country_of_citizenship","")
        nation=citizenship if len(citizenship)==3 and citizenship.isupper() else nationals.get(normalized(citizenship),"UNK")
        aliases=sorted(n for n in {p["full"],career.get("name")} if n and n!=p["player"])
        source_ids={"historical":p["source_id"] or p["source"]}
        if p.get("wikidata_id"):
            source_ids["wikidata"]=p["wikidata_id"]
        db.execute("INSERT OR IGNORE INTO players VALUES(?,?,?,?,?,?,?,?)",(pid,p["player"],p["birth"],nation,
            dump([citizenship] if citizenship else []),dump(aliases),dump(source_ids),"{}"))


def write_season_player_stats(db, year, stints, snapshot_label):
    rows=[]
    extra=[]
    profiles=[]
    estimated=dump(["pace","shooting","passing","dribbling","defending","physicality","goalkeeping"])
    for (team,pid),s in stints.items():
        p=s["p"]; serial=(year,team,pid)
        role_basis=p.get("role_basis") or "season_role_profile"
        proof=dump({"apps":p["apps"],"goals":p["goals"],"assists":p.get("assists"),
            "minutes":p.get("minutes"),"starts":p.get("starts"),"role":p["role"],
            "raw_position":p.get("raw_position") or p["role"],"position_source":p.get("role_source") or p["source"],
            "wikidata_id":p.get("wikidata_id") or None})
        rows.append((*serial,LINE[s["primary"]],role_basis,dump(s["roles"]),"[]",s["club"]["name"],
            dump([p["source"]]),s["apps"],s["starts"],p.get("minutes") or 0,s["apps"] if p.get("minutes") is None else 0,
            s["goals"],s["assists"],s["reds"],dump(s["awards"]),s["ovr"],*s["attributes"],
            "historical_league_cohort",snapshot_label,
            year,season_label(year-1),p["player"],p["source"],
            proof,estimated,"{}"))
        extra.append((*serial,int(p["goals"] is not None),int(p.get("assists") is not None),
            int(p.get("minutes") is not None),int(p.get("starts") is not None)))
        profiles.append((*serial,dump(s["roles"]),role_basis,p.get("role_source") or p["source"],s["tier"],s["ovr"],
            s["tier_min"],s["tier_max"],"historical_league_cohort",p["source"],s["provisional"]))
    batch(db,"player_editions",rows)
    batch(db,"historical_player_evidence",extra)
    batch(db,"game_card_profiles",profiles)


def archive_one(folder, output, code, people, index, nationals, retirements, season=None, results=None, extra_players=None):
    country=COUNTRIES[code]
    comp=next(k for k,v in LEAGUES.items() if v[0]==code)
    _,league,_,division,fifa,expected_clubs=LEAGUES[comp]
    foot=footy_seasons(folder,country,season)
    in_progress=season is not None
    if in_progress:
        if len(foot["meta"])!=1 or next(iter(foot["meta"].values()))["status"]!="in_progress":
            raise ValueError(f"The lineup release has no in-progress edition for {code} {season_label(season)}")
        games=current_games(foot,results,division,season)
        if len(games)!=expected_clubs*(expected_clubs-1):
            raise ValueError(f"Incomplete fixture list for {code} {season_label(season)}")
        fixtures=[(season,games)]
    else:
        fixtures=list(csv_fixtures(folder,country))
        attach_footy_matches(fixtures,foot,country)
    player_rows=defaultdict(list,foot["stints"])
    supplement=extra_players/f"{code}.csv" if extra_players else None
    if not in_progress:
        read_supplement(supplement,player_rows)
    if not in_progress and country=="england":
        for p in list(guide(folder/"english-player-guide.txt",country,1946,1991,ENGLISH_GUIDE))+list(premier(folder/"pl-player_seasons.csv")):
            player_rows[p["year"]].append(p)
    if not in_progress and country=="germany":
        for p in guide(folder/"bundesliga-full.txt",country,1963,2000,GERMAN_GUIDE):
            player_rows[p["year"]].append(p)
    if not in_progress and country=="italy":
        for p in serie_a(folder/"italian-league-players.csv"):
            player_rows[p["year"]].append(p)
    if not in_progress and extra_players:
        read_supplement(extra_players/f"{code}.open.csv",player_rows,backfill=True)
    final=output/(code+".sqlite")
    temp=output/(code+".history-building")
    shutil.copyfile(final,temp)
    with sqlite3.connect(temp) as db:
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript(ERA_SCHEMA)
        clear_imported_rows(db,season)
        ids,added=normalized_clubs(db,country,fixtures)
        batch(db,"teams",[(id_,p["team_name"],club_key(p["team_name"]).upper()[:4],fifa,"[]") for id_,p in added.items()])
        updates={r[0]:r[1:] for r in db.execute("SELECT team_id,team_name,team_code FROM teams")}
        update_squad_view(db)
        allpairs=defaultdict(lambda:[0,0,0])
        for first,games in fixtures:
            year=first+1
            win=3 if first>=THREE_POINTS[country] or (country=="france" and first==1988) else 2
            stats={}
            match_rows=[]
            by_match={}
            formations=defaultdict(Counter)
            lineup_matches=Counter()
            measured=0
            phases=Counter(m["phase"] for m in games)
            total_home=total_away=draws=0
            for m in games:
                h,a=ids[m["home"]],ids[m["away"]]
                if h==a: raise ValueError(f"Same club resolved on both sides: {code} {year} {m}")
                first_game=len(match_rows)+1
                mid=f"hist:{year}:{first_game}"
                stats.setdefault(h,new_club(m["home"]))
                stats.setdefault(a,new_club(m["away"]))
                status=m.get("status","awarded_not_played" if m.get("not_played") else "played")
                shots=m.get("shots",(None,None,None,None))
                known_shots=all(value is not None for value in shots)
                measured+=int(known_shots)
                match_rows.append((mid,year,m["date"],str(m["round"]),m["phase"],h,a,m["hg"],m["ag"],90,
                    status,m["source"],None,None,None,None,*shots,m["source"] if known_shots else None,
                    m["hg"],m["ag"],m["source"] if m.get("not_played") else None))
                if status=="scheduled":
                    continue
                if known_shots:
                    for cid,taken,allowed in ((h,shots[0],shots[1]),(a,shots[1],shots[0])):
                        stats[cid]["shot_matches"]+=1
                        stats[cid]["shots"][0]+=taken
                        stats[cid]["shots"][1]+=allowed
                for id_,gf,ga in ((h,m["hg"],m["ag"]),(a,m["ag"],m["hg"])):
                    club=stats[id_]
                    club["played"]+=1
                    club["gf"]+=gf
                    club["ga"]+=ga
                    outcome="wins" if gf>ga else "draws" if gf==ga else "losses"
                    club[outcome]=club.get(outcome,0)+1
                    club["points"]+=win if gf>ga else int(gf==ga)
                    if country=="france":
                        club["points"]+=int((first==1973 and gf>=3) or (first in (1974,1975) and gf-ga>=3))
                    if m["phase"]!="league":
                        club.setdefault("phases",set()).add(m["phase"])
                total_home+=m["hg"]
                total_away+=m["ag"]
                draws+=m["hg"]==m["ag"]
                if m.get("footy"):
                    fid=m["footy"]
                    by_match[fid]=(mid,h,a,*m["footy_teams"])
                    lineup_matches.update((h,a))
                    for side,cid in (("home",h),("away",a)):
                        shape=re.match(r"\d(?:-\d)+",foot["fixtures"][fid].get(side+"_formation",""))
                        if shape:
                            formations[cid][shape[0]]+=1
            n=sum(m.get("status")!="scheduled" for m in games)
            gpg=(total_home+total_away)/n
            for season in stats.values():
                season["ppg"]=season["points"]/season["played"]
                season["gdpg"]=(season["gf"]-season["ga"])/season["played"]
            def rank(entry):
                _,club=entry
                average=club["gf"]/max(1,club["ga"])
                historic_average=(country=="england" and first<1976) or (country=="germany" and first<1969)
                return club["points"],average if historic_average else club["gf"]-club["ga"],club["gf"]
            champion="" if in_progress else max(stats.items(),key=rank)[0]
            named=CHAMPIONS.get((country,first))
            index_local=alias_table([dict(team_id=key,team_name=val["name"],
                aliases=[ITALIAN_ROSTER_ALIASES.get(normalized(val["name"]),val["name"])] if country=="italy" else [])
                for key,val in stats.items()],country)
            if named:
                champion=lookup(index_local,country,named) or champion
            format_id="regular"
            if "group_a" in phases:format_id="groups_final"
            elif "championship" in phases:format_id="regional_championship"
            elif any(k.startswith("split_") for k in phases):format_id="split"
            elif len(stats)%2:format_id="round_robin_byes"
            scheduled=n if format_id not in ("regular","round_robin_byes") else max(n,len(stats)*(len(stats)-1))
            if country=="france" and first==1946:scheduled=n
            stints={}
            pids={}
            players={}
            names_by_club=defaultdict(list)
            sourced_goals=Counter()
            conflicting_births=Counter()
            unresolved=Counter()
            past={}
            if in_progress:
                for pid,ovr in db.execute("""SELECT player_id,game_ovr FROM game_card_profiles
                    JOIN player_editions USING(edition_year,team_id,player_id)
                    WHERE edition_year BETWEEN ? AND ? AND minutes_played>=600
                    ORDER BY edition_year DESC,minutes_played DESC""",(year-2,year-1)):
                    past.setdefault(pid,ovr)
            for p in player_rows.get(first,[]):
                team=lookup(index_local,country,p["club"])
                if team is None:
                    unresolved[p["club"]]+=1
                    continue
                pid=person_id(p,index)
                if p["source_id"]:
                    pids[p["source_id"]]=pid
                club=stats[team]
                if not 0<p["apps"]<=club["played"]:
                    continue
                keys={key for field in ("player","full") if (key:=normalized(p[field]))}
                if p.get("backfill"):
                    # Conflicting dates within a club-season cannot establish a second player.
                    if (team,pid) in stints:
                        continue
                    births={born for key in keys for born in names_by_club.get((team,key),())}
                    if births:
                        if all(not same_birth(p["birth"],born) for born in births):
                            conflicting_births[p["player"]]+=1
                        continue
                    if sourced_goals[team]+(p["goals"] or 0)>club["gf"]:
                        p={**p,"goals":None}
                detail=people.get(pid,{})
                documented=roster_positions(p["role"],first)
                archived=POSITIONS.get(normalized(detail.get("sub_position","")))
                # Use career detail only when it agrees with the role family recorded for this spell.
                if archived and (not documented or LINE.get(archived)==LINE.get(documented[0])):
                    positions=list(dict.fromkeys([archived,*roster_positions(detail.get("sub_position","")),*documented]))
                else:
                    positions=documented
                if not positions:
                    continue
                s=new_stint(year,team,pid,club)
                minutes=p.get("minutes")
                estimate=minutes if minutes is not None else p["apps"]*(88 if year<1967 else 73)
                s.update(p=p,apps=p["apps"],minutes=estimate,starts=p.get("starts") or 0,
                    goals=p["goals"] or 0,assists=p.get("assists") or 0,reds=p.get("red") or 0,
                    primary=positions[0],roles=positions,ga_minutes=p["apps"]*90,
                    conceded=round(club["ga"]*p["apps"]/club["played"]),prior_ovr=past.get(pid),
                    observed_club_matches=lineup_matches[team] if in_progress else club["played"],
                    goals_known=p["goals"] is not None,assists_known=p.get("assists") is not None,clean_known=False)
                if (team,pid) not in stints:
                    stints[team,pid]=s
                    sourced_goals[team]+=s["goals"]
                    for key in keys:
                        names_by_club[team,key].append(p["birth"])
                players[pid]=p
            played=[]
            pairmap=defaultdict(lambda:[0,0,0])
            for fid,(mid,home,away,foot_home,foot_away) in by_match.items():
                both=defaultdict(dict)
                seen=set()
                for line in foot["lineups"].get(fid,[]):
                    pid=pids.get("ff:"+line["player_id"])
                    cid={foot_home:home,foot_away:away}.get(line["team_id"])
                    if (cid,pid) not in stints or pid in seen:continue
                    seen.add(pid)
                    mins=num(line["minutes_played"])
                    started=line["started"]=="1"
                    left=num(line["minute_off"])
                    enter=0 if started else num(line["minute_on"])
                    if left is None and enter is not None and mins is not None:
                        left=min(90,enter+mins)
                    if enter is not None and left is not None and enter>left:enter=left=None
                    both[cid][pid]=(enter,left)
                    source={SPANISH_ARCHIVE:"zenodo_lineup",FRENCH_ARCHIVE:"historical_lineups"}.get(
                        stints[cid,pid]["p"]["source"],"11footy_lineup")
                    played.append((mid,cid,pid,int(started),enter,left,None if mins is None else min(mins,90)*60,
                                  0,0,int(line["sent_off"]=="1"),source))
                for cid,p in both.items():
                    for a,b in combinations(sorted(p),2):
                        x,y=p[a],p[b]
                        unknown=None in (*x,*y)
                        shared=not unknown and max(x[0],y[0])<min(x[1],y[1])
                        for entry in (pairmap[cid,a,b],allpairs[a,b]):
                            entry[0]+=int(shared);entry[1]+=1;entry[2]+=int(unknown)
            goals,assists=Counter(),Counter()
            for (_,pid),s in stints.items():
                goals[pid]+=s["goals"];assists[pid]+=s["assists"]
            if stints:
                verified=retirements|{pid for pid,p in players.items() if p["birth"] and int(p["birth"][:4])<1970}
                ratings(stints.values(),{year:dict(champion="" if (country,first) in VACANT else champion,
                    goals=goals,assists=assists,in_progress=in_progress)},verified)
                for s in stints.values():
                    if not s["p"]["goals"]:
                        s["awards"]=[award for award in s["awards"] if "scorer" not in award]
                    if not s["p"].get("assists"):
                        s["awards"]=[award for award in s["awards"] if "assist leader" not in award]
            batch(db,"editions",[(year,season_label(first),"in_progress" if in_progress else "completed",
                len(stats),n,scheduled,champion,gpg,draws/n,total_home/n,total_away/n,0.,measured)])
            batch(db,"matches",match_rows)
            counts=Counter(cid for cid,_ in stints)
            goalkeepers={cid for (cid,_),s in stints.items() if s["primary"]=="GK"}
            batch(db,"edition_teams",[(year,cid,club["name"],updates[cid][1],club["played"],counts[cid],0,
                        club["gf"],club["ga"],club["points"]) for cid,club in stats.items()])
            batch(db,"historical_editions",[(year,win,format_id,"lineups" if played else "rosters" if stints else "results",
                ("Football League" if first<1892 else "Football League First Division") if country=="england" and first<1992
                else "French Division 1" if country=="france" and first<2002
                else "Italian Football Championship" if country=="italy" and first==1945 else league,
                dump(sorted({m["source"] for m in games}|{data["source"] for data in players.values()})),
                sum(bool(m["date"]) and m.get("status")!="scheduled" for m in games),sum(bool(m.get("not_played")) for m in games),
                sum(count>=11 and cid in goalkeepers for cid,count in counts.items()),
                None if in_progress or (country,first) in VACANT else stats[champion]["name"],int((country,first) in VACANT))])
            batch(db,"historical_clubs",[(year,cid,dump(sorted(club.get("phases",[]))),club.get("wins",0),club.get("draws",0),
                club.get("losses",0),(club["gf"]+8*gpg/2)/((club["played"]+8)*gpg/2),
                (club["ga"]+8*gpg/2)/((club["played"]+8)*gpg/2)) for cid,club in stats.items()])
            for cid,club in stats.items():
                attack=(club["gf"]/club["played"])/(gpg/2)
                defence=(club["ga"]/club["played"])/(gpg/2)
                shape,mindset,style=initial_tactics(country,first,club,gpg,attack,defence)
                shapes=formations[cid]
                source=games[0]["source"] if in_progress or not shapes else (SPANISH_ARCHIVE if country=="spain" else FRENCH_ARCHIVE)
                evidence="archived_shape_estimated_tactics" if shapes else "estimated_era_and_results"
                if in_progress:
                    club["formations"]=shapes
                    _,mindset,style,evidence,_=tactics(comp,year,club,stats.values())
                documented=DOCUMENTED_TACTICS.get((country,normalized(name(country,club["name"]))))
                if documented and documented[0]<=first<=documented[1]:
                    shape=documented[2] or shape
                    mindset,style,source=documented[3:]
                    evidence="documented_coach_season"
                db.execute("INSERT INTO club_tactics VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                           (year,cid,dump(dict(shapes.most_common()) if shapes else {shape:0}),None,sum(shapes.values()),club["shot_matches"],
                            club["shots"][0]/sum(club["shots"]) if sum(club["shots"]) else None,
                            mindset,style,evidence,source))
            write_player_identities(db,players,people,nationals)
            write_season_player_stats(db,year,stints,
                "League performance to date" if in_progress else "Historical season records")
            batch(db,"appearances",played)
            batch(db,"edition_chemistry_links",[(year,*k,*v) for k,v in pairmap.items()])
            if unresolved and first>=1949: print(code,year,"unmatched roster names",dict(unresolved),flush=True)
            if conflicting_births: print(code,year,"conflicting backfill birth dates",dict(conflicting_births),flush=True)
        db.executemany("""INSERT INTO chemistry_links VALUES(?,?,?,?,?) ON CONFLICT(player_a,player_b)
            DO UPDATE SET shared_matches=shared_matches+excluded.shared_matches,
                same_match_appearances=same_match_appearances+excluded.same_match_appearances,
                overlap_unresolved_matches=overlap_unresolved_matches+excluded.overlap_unresolved_matches""",
            ((*pair,*stats) for pair,stats in allpairs.items()))
        for pid,names in db.execute("SELECT player_id,nationality_names FROM players WHERE nationality_code='UNK'").fetchall():
            origin={nation for label in json.loads(names) if (nation:=nationals.get(normalized(label)))}
            if len(origin)==1:
                db.execute("UPDATE players SET nationality_code=? WHERE player_id=?",(origin.pop(),pid))
        if db.execute("PRAGMA foreign_key_check").fetchone() or db.execute("PRAGMA integrity_check").fetchone()!=("ok",):
            raise ValueError("Invalid historical database: "+code)
        print(code,db.execute("SELECT count(*),sum(team_count),sum(matches) FROM editions").fetchone(),
              db.execute("SELECT count(*) FROM player_editions").fetchone(),flush=True)
    temp.replace(final)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_dir",type=Path)
    parser.add_argument("--out",default=ROOT/"db",type=Path)
    parser.add_argument("--league",choices=COUNTRIES)
    parser.add_argument("--season",type=int,help="Import the in-progress season beginning in this year")
    parser.add_argument("--results",type=Path,help="Folder with the current Football-Data CSVs")
    parser.add_argument("--extra-players",type=Path,default=ROOT/"db/reference/league-squad-supplements",
                        help="Folder with historical club-season player CSVs")
    args=parser.parse_args()
    path=ROOT/"db/sources/archive (5)"
    people,index=load_people(path/"players.csv")
    from build_leagues import transfer_data
    retirements={"tm:"+p for p in transfer_data(path)}
    with sqlite3.connect(ROOT/"db/WorldCup_Player_Dataset.sqlite") as wc:
        nationals={normalized(name):n for n,j in wc.execute("SELECT nationality_code,nationality_names FROM players")
                   if n not in ("","UNK","FIFA") for name in json.loads(j)}
    for code in ([args.league] if args.league else COUNTRIES):
        archive_one(args.source_dir,args.out,code,people,index,nationals,retirements,args.season,args.results,args.extra_players)


if __name__=="__main__":
    main()
