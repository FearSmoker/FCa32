"""Build the five FCa32 game catalogs from match-level source records."""
from collections import Counter, defaultdict
from datetime import datetime, date
from itertools import combinations
from pathlib import Path
import argparse
import csv
import json
import re
import sqlite3

from profiles import LINE, POSITIONS, VERIFIED_RETIREMENTS, VERIFIED_ROLES, normalized, player_roles, ratings, tactics


ROOT = Path(__file__).resolve().parents[2]
LEAGUES = {
    "GB1": ("premier-league", "Premier League", "premierLeague", "E0", "ENG", 20),
    "ES1": ("la-liga", "La Liga", "laLiga", "SP1", "ESP", 20),
    "IT1": ("serie-a", "Serie A", "serieA", "I1", "ITA", 20),
    "L1": ("bundesliga", "Bundesliga", "bundesliga", "D1", "DEU", 18),
    "FR1": ("ligue-1", "Ligue 1", "ligue1", "F1", "FRA", 18),
}
SOURCE_URL = "https://github.com/dcaribou/transfermarkt-datasets"
MATCH_URL = "https://www.football-data.co.uk/mmz4281/"
DURATION = 90
CLUB_APPEARANCE_CORRECTIONS = {
    tuple(entry[key].removeprefix("tm:") for key in ("matchId", "playerId", "wrongClubId")):
        entry["clubId"].removeprefix("tm:")
    for entry in json.loads((ROOT / "db/reference/club-appearance-corrections.json").read_text())
}
# Scores on the pitch can differ from official awarded results.
AWARDED = {
    "4373534": ((1, 1), (0, 2), (0, 3), "https://www.bundesliga.com/en/bundesliga/news/dfb-rules-in-favour-of-bochum-win-union-berlin-lighter-hit-player-appeal-30346"),

    "2725488": ((2, 1), (0, 3), (0, 3), "https://img.legaseriea.it/vimages/16fdc34b61783311/cu24.pdf#page=2"),
    "2353759": ((2, 0), (0, 0), (0, 3), "https://www.legifrance.gouv.fr/ceta/id/CETATEXT000030064054"),
}
dump = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def records(folder, file):
    with (folder / (file + ".csv")).open(encoding="utf-8-sig", newline="") as src:
        yield from csv.DictReader(src)


def integer(value):
    return int(value) if value and re.fullmatch(r"-?\d+", value) else None


def minute(value):
    base = integer(value.split("+")[0])
    return min(DURATION, max(0, base)) if base is not None else None


def identity(value):
    return "tm:" + value


def season_label(first):
    return f"{first}/{(first+1)%100:02d}"


def transfer_data(folder):
    latest = {}
    for row in records(folder, "transfers"):
        pid = row["player_id"]
        record = (row["transfer_date"], row["to_club_name"])
        if pid not in latest or record[0] > latest[pid][0]:
            latest[pid] = record
    return set(VERIFIED_RETIREMENTS) | {pid for pid, (when, club) in latest.items()
        if when <= "2026-09-05" and normalized(club) == "retired"}


def match_index(archive):
    groups = defaultdict(dict)
    for game in records(archive, "games"):
        comp, year = game["competition_id"], integer(game["season"])
        if comp not in LEAGUES or year not in range(2012, 2026):
            continue
        scores = [integer(game[name + "_club_goals"]) for name in ("home", "away")]
        if not all(g is not None and g >= 0 for g in scores) or not re.search(r"\d+", game["round"]):
            continue
        if any(word in game["round"].lower() for word in ("playoff", "play-off", "relegation", "promotion")):
            continue
        groups[comp][game["game_id"]] = game
    return groups


def shots_for(stats_dir, division, year, games):
    if stats_dir is None:
        return {}, None
    filename = stats_dir / f"{division}-{year}.csv"
    day_and_score = defaultdict(list)
    game_ids = {}
    for gid, game in games:
        day = date.fromisoformat(game["date"])
        score = int(game["home_club_goals"]), int(game["away_club_goals"])
        day_and_score[day, score].append(game)
        game_ids[game["home_club_id"], game["away_club_id"]] = gid, day, score
    evidence = defaultdict(Counter)
    observations = []
    with filename.open(encoding="cp1252", errors="replace", newline="") as source:
        for row in csv.DictReader(source):
            score = integer(row.get("FTHG")), integer(row.get("FTAG"))
            raw_date = row.get("Date", "")
            if not raw_date or None in score:
                continue
            match_date = datetime.strptime(raw_date, "%d/%m/%Y" if len(raw_date.split("/")[-1]) == 4 else "%d/%m/%y").date()
            pair = row["HomeTeam"], row["AwayTeam"]
            for game in day_and_score[match_date, score]:
                evidence[pair[0]][game["home_club_id"]] += 1
                evidence[pair[1]][game["away_club_id"]] += 1
            observations.append((match_date, score, pair, tuple(integer(row.get(col)) for col in ("HS", "AS", "HST", "AST"))))
    names = {}
    seen = set()
    for name, votes in sorted(evidence.items(), key=lambda item: -item[1].most_common(1)[0][1]):
        favored = [club for club, _ in votes.most_common()]
        if len(favored) > 1 and votes[favored[0]] <= votes[favored[1]] * 2:
            continue
        if favored[0] not in seen:
            names[name] = favored[0]
            seen.add(favored[0])
    verified = {}
    for day, score, pair, values in observations:
        result = game_ids.get(tuple(names.get(name) for name in pair))
        if result and (result[2] == score or (result[0] in AWARDED and AWARDED[result[0]][0] == score)) and abs((day-result[1]).days) <= 1 and all(value is not None for value in values):
            verified[result[0]] = values
    fmt = f"{year%100:02d}{(year+1)%100:02d}"
    return verified, MATCH_URL + f"{fmt}/{division}.csv"


def match_rows(archive, games):
    apps, sheets, events = defaultdict(list), defaultdict(list), defaultdict(list)
    for row in records(archive, "appearances"):
        if row["game_id"] in games:
            club = CLUB_APPEARANCE_CORRECTIONS.get((row["game_id"], row["player_id"], row["player_club_id"]))
            if club is not None:
                row["player_club_id"] = club
            apps[row["game_id"]].append(row)
    for row in records(archive, "game_lineups"):
        if row["game_id"] in games:
            sheets[row["game_id"]].append(row)
    for row in records(archive, "game_events"):
        if row["game_id"] in games:
            events[row["game_id"]].append(row)
    return apps, sheets, events


def match_players(apps, sheets, events, club, score):
    started = set()
    shirt, roles, start, end = {}, {}, {}, {}
    goals, assists, reds = Counter(), Counter(), Counter()
    participated = set()
    raw = {}
    for row in apps:
        if row["player_club_id"] != club:
            continue
        pid = row["player_id"]
        mins = integer(row["minutes_played"])
        goals_count, assists_count, red_count = (integer(row[k]) or 0 for k in ("goals", "assists", "red_cards"))
        if mins or goals_count or assists_count or red_count:
            raw[pid] = mins, goals_count, assists_count, red_count
            participated.add(pid)
    for row in sheets:
        if row["club_id"] != club:
            continue
        pid = row["player_id"]
        shirt[pid] = integer(row["number"])
        if row["type"] == "starting_lineup":
            started.add(pid)
            participated.add(pid)
            start[pid] = 0
            roles[pid] = POSITIONS.get(normalized(row["position"]))
    prior_goals = set()
    own_goals = set()
    for row in sorted(events, key=lambda event: not bool(event["player_assist_id"])):
        if row["club_id"] != club or not row["player_id"]:
            continue
        pid, mark = row["player_id"], minute(row["minute"])
        if row["type"] == "Substitutions" and row["player_in_id"]:
            incoming = row["player_in_id"]
            if mark is not None:
                end.setdefault(pid, mark)
                start.setdefault(incoming, mark)
            participated.update((pid, incoming))
        elif row["type"] == "Goals":
            event = (pid, row["minute"])
            if event in prior_goals:
                continue
            prior_goals.add(event)
            if "owngoal" in normalized(row["description"]):
                own_goals.add(pid)
                continue
            goals[pid] += 1
            participated.add(pid)
            if row["player_assist_id"]:
                assists[row["player_assist_id"]] += 1
                participated.add(row["player_assist_id"])
        elif row["type"] == "Cards" and any(word in normalized(row["description"])
                                               for word in ("redcard", "secondyellow", "2yellow")):
            reds[pid] += 1
            # Cards can go to unused substitutes. Their event alone is no evidence of playing time.
            if mark is not None:
                end.setdefault(pid, mark)
    event_goals = sum(goals.values()) + len(own_goals)
    for pid, (mins, g, a, r) in raw.items():
        if pid in own_goals or event_goals == score or not score:
            g = goals[pid]
        raw[pid] = mins, g, a if score else 0, r
    rows = {}
    for pid in sorted(participated):
        mins, g, a, r = raw.get(pid, (None, 0, 0, 0))
        joined, left = start.get(pid), end.get(pid)
        if joined is None and mins is not None and (mins == 90 or (left == mins and mins > 0)):
            joined = 0
        if joined is not None and left is None:
            if mins is None or mins >= DURATION-joined-1:
                left = DURATION
            elif mins:
                left = min(DURATION, joined+mins)
        confirmed = joined is not None and left is not None and joined <= left
        if not confirmed:
            joined = left = None
        if mins is None and confirmed:
            mins = left-joined
        if joined is None and mins == 0 and not g and not goals[pid] and pid not in started:
            continue
        rows[pid] = (int(pid in started or joined == 0), joined, left, mins,
                     max(g, goals[pid]), max(a, assists[pid]), max(r, min(1, reds[pid])),
                     "match_sheet" if pid in started else "events_and_appearances" if confirmed and pid in raw else
                     "event_reconstructed" if confirmed else "appearance_or_event_only",
                     roles.get(pid), shirt.get(pid))
    if sum(row[4] for row in rows.values()) > score:
        # Prefer attributed goals on a verified event sheet when the appearance rows conflict.
        rows = {pid:(*row[:4],goals[pid],row[5],*row[6:]) for pid,row in rows.items()}
        if sum(row[4] for row in rows.values()) > score:
            raise ValueError(f"Conflicting goal event evidence for club {club}")
    return rows


def batch(db, table, values):
    rows = iter(values)
    first = next(rows, None)
    if first is not None:
        placeholders = ",".join("?" for _ in first)
        db.execute(f"INSERT INTO {table} VALUES ({placeholders})", first)
        db.executemany(f"INSERT INTO {table} VALUES ({placeholders})", rows)


def new_club(name):
    return dict(name=name, played=0, gf=0, ga=0, points=0, complete=0, shot_matches=0,
                shots=[0, 0], formations=Counter(), managers=Counter(), players=set())


def new_stint(year, club_id, pid, club):
    return dict(year=year, club_id=club_id, player_id=pid, club=club, apps=0, starts=0, minutes=0, unknown=0,
                goals=0, assists=0, reds=0, clean=0, conceded=0, ga_minutes=0, lineup=Counter(), shirts=set(),
                provenance=set(), awards=[])


def build(args, comp, games, people, clubs, retired, nations):
    code, name, _, division, country, _ = LEAGUES[comp]
    filename = args.out / f"{code}.sqlite"
    staging = filename.with_suffix(".building")
    staging.unlink(missing_ok=True)
    teams, players, stints, fixtures, appearances, pair_rows = {}, set(), {}, [], [], []
    yearly, club_rows, tactical_rows = {}, [], []
    total_pairs = defaultdict(lambda: [0, 0, 0])
    app_data, lineup_data, event_data = match_rows(args.archive, games)
    by_year = defaultdict(list)
    for gid, game in games.items():
        by_year[int(game["season"])].append((gid, game))
    if sorted(by_year) != list(range(2012, 2026)):
        raise ValueError(f"Incomplete season range: {comp}")
    shot_hashes = json.loads((args.stats / "sources.json").read_text()) if args.stats else {}
    for first, season in sorted(by_year.items()):
        year = first + 1
        shots, shot_url = shots_for(args.stats, division, first, season)
        team_data = {}
        season_players = {}
        scoring, assisted = Counter(), Counter()
        edges = defaultdict(lambda: [0, 0, 0])
        hg = ag = draws = formations_seen = 0
        season.sort(key=lambda gs: (gs[1]["date"], gs[0]))
        for gid, game in season:
            home, away = game["home_club_id"], game["away_club_id"]
            fs, ms = ([game[f"{side}_club_{key}"] or None for side in ("home","away")] for key in ("formation","manager_name"))
            official = int(game["home_club_goals"]), int(game["away_club_goals"])
            awarded = AWARDED.get(gid)
            goals, official, points, ruling = awarded or (
                official, official, (3 if official[0] > official[1] else int(official[0] == official[1]),
                                     3 if official[1] > official[0] else int(official[0] == official[1])), None)
            hg, ag = hg+goals[0], ag+goals[1]
            draws += goals[0] == goals[1]
            formations_seen += sum(bool(shape) for shape in fs)
            values = shots.get(gid, (None,)*4)
            pair = (home, away)
            events = event_data.get(gid, [])
            fixtures.append((identity(gid),year,game["date"],game["round"],"main",identity(home),identity(away),
                             *official,90,"played",game["url"],*fs,*ms,*values,shot_url if gid in shots else None,*goals,ruling))
            selected = set()
            for i, cid in enumerate(pair):
                opposing = pair[1-i]
                club_name = clubs.get(cid, {}).get("name") or game[("home","away")[i]+"_club_name"]
                teams[cid] = club_name
                club = team_data.setdefault(cid, new_club(club_name))
                club["played"] += 1
                club["gf"] += goals[i]
                club["ga"] += goals[1-i]
                club["points"] += points[i]
                if fs[i]:
                    club["formations"][fs[i]] += 1
                if ms[i]:
                    club["managers"][ms[i]] += 1
                if gid in shots:
                    club["shot_matches"] += 1
                    club["shots"][0] += values[i]
                    club["shots"][1] += values[1-i]
                side_rows = match_players(app_data.get(gid, []), lineup_data.get(gid, []), events, cid, goals[i])
                side_rows = {pid: row for pid, row in side_rows.items() if pid in people and pid not in selected}
                selected.update(side_rows)
                club["complete"] += sum(row[0] for row in side_rows.values()) == 11 and all(row[1] is not None for row in side_rows.values())
                goal_minutes = [minute(row["minute"]) for row in events if row["type"] == "Goals" and row["club_id"] == opposing]
                authoritative_goals = len(goal_minutes) == goals[1-i] and None not in goal_minutes
                for pid, (started, joined, left, mins, g, a, r, source, role, shirt) in side_rows.items():
                    appearances.append((identity(gid),identity(cid),identity(pid),started,joined,left,
                                        None if mins is None else mins*60,g,a,r,source))
                    players.add(pid)
                    club["players"].add(pid)
                    key = (year,cid,pid)
                    if key not in season_players:
                        season_players[key] = new_stint(*key, club)
                    s = season_players[key]
                    for key, value in (("apps",1), ("starts",started), ("minutes",mins or 0), ("unknown",mins is None),
                                       ("goals",g), ("assists",a), ("reds",r), ("clean",goals[1-i] == 0 and (mins or 0) >= 60)):
                        s[key] += value
                    if authoritative_goals and joined is not None and mins:
                        s["ga_minutes"] += mins
                        s["conceded"] += sum(joined < mark <= left for mark in goal_minutes)
                    s["provenance"].add(source)
                    if role:
                        s["lineup"][role] += 1
                    if shirt is not None:
                        s["shirts"].add(shirt)
                    scoring[pid] += g
                    assisted[pid] += a
                for a, b in combinations(sorted(side_rows), 2):
                    _, start_a, end_a, *_ = side_rows[a]
                    _, start_b, end_b, *_ = side_rows[b]
                    unresolved = start_a is None or start_b is None
                    shared = not unresolved and max(start_a,start_b) < min(end_a,end_b)
                    for summary in (edges[cid,a,b], total_pairs[a,b]):
                        summary[0] += shared
                        summary[1] += 1
                        summary[2] += unresolved
        shortened = comp == "FR1" and year == 2020
        for club in team_data.values():
            club["ppg"] = club["points"]/club["played"]
            club["gdpg"] = (club["gf"]-club["ga"])/club["played"]
        champion = max(team_data, key=lambda cid: (team_data[cid]["ppg"] if shortened else team_data[cid]["points"],
            team_data[cid]["gf"]-team_data[cid]["ga"],team_data[cid]["gf"]))
        count = len(team_data)
        scheduled = count*(count-1)
        if len(season) != (279 if shortened else scheduled):
            raise ValueError(f"{code} {year} has {len(season)} of {scheduled} expected fixtures")
        yearly[year] = dict(champion=champion,goals=scoring,assists=assisted,
            row=(year,season_label(first),"completed",count,len(season),scheduled,identity(champion),
                 (hg+ag)/len(season),draws/len(season),hg/len(season),ag/len(season),formations_seen/(2*len(season)),len(shots)))
        pair_rows.extend((year,identity(cid),identity(a),identity(b),*counts) for (cid,a,b),counts in edges.items())
        for cid, club in team_data.items():
            key = identity(cid)
            club_rows.append((year,key,club["name"],clubs.get(cid,{}).get("club_code") or key,
                              club["played"],len(club["players"]),club["complete"],club["gf"],club["ga"],club["points"]))
            coach, mindset, style, evidence, source = tactics(comp, year, club, team_data.values())
            shot_volume = sum(club["shots"])
            tactical_rows.append((year,key,dump(dict(club["formations"].most_common())),coach,sum(club["formations"].values()),
                club["shot_matches"],club["shots"][0]/shot_volume if shot_volume else None,mindset,style,evidence,source or shot_url))
        stints.update(season_players)
        print(f"{code} {season_label(first)}: {count} clubs, {len(season)} games, {len(shots)} linked shot records, "
              f"{len(season_players)} cards", flush=True)

    for (_,_,pid), stint in stints.items():
        verified = VERIFIED_ROLES.get((stint["year"],stint["club_id"],pid))
        observation = Counter([verified[0]]) if verified else stint["lineup"]
        stint["primary"],stint["roles"],stint["role_source"] = player_roles(observation,people[pid])
        if verified:
            stint["role_source"] = "verified_season_squad"
            stint["role_url"] = verified[1]
    ratings(stints.values(),yearly,retired)

    with sqlite3.connect(staging) as db:
        db.executescript(Path(__file__).with_name("schema.sql").read_text())
        batch(db,"metadata",[
            ("competition_code",code),("competition_name",name),("source",SOURCE_URL),("source_snapshot","2026-09-05"),("retirement_sources",dump(VERIFIED_RETIREMENTS)),
            ("match_stats_sources",dump({k:v for k,v in shot_hashes.items() if k.startswith(division+"-")})),
            ("rating_method","league_campaign_role_cohort_v1"),
            ("coverage_notes","Ligue 1 2019/20 finalized on points per game; historical regulation minutes capped at 90."),
        ])
        batch(db,"editions",(item["row"] for item in yearly.values()))
        batch(db,"teams",((identity(cid),team,clubs.get(cid,{}).get("club_code") or identity(cid),country,"[]")
                          for cid,team in teams.items()))
        def person_row(pid):
            p = people[pid]
            full = " ".join(name for name in (p["first_name"],p["last_name"]) if name).strip()
            aliases = sorted({full,p["name"]} - {p["name"],""})
            citizenship = p["country_of_citizenship"]
            return (identity(pid),p["name"],p["date_of_birth"][:10],nations.get(normalized(citizenship),"UNK"),
                    dump([citizenship] if citizenship else []),dump(aliases),dump({"transfermarkt":pid}),"{}")
        batch(db,"players",(person_row(pid) for pid in sorted(players)))
        batch(db,"edition_teams",club_rows)
        batch(db,"matches",fixtures)
        batch(db,"appearances",appearances)
        batch(db,"club_tactics",tactical_rows)
        batch(db,"chemistry_links",((identity(a),identity(b),*num) for (a,b),num in total_pairs.items()))
        batch(db,"edition_chemistry_links",pair_rows)
        attributes = ["pace","shooting","passing","dribbling","defending","physicality","goalkeeping"]
        def profile_rows(stint):
            year,cid,pid = stint["year"],stint["club_id"],stint["player_id"]
            context = {"minutes":stint["minutes"],"appearances":stint["apps"],"confidence":stint["confidence"],
                       "club_goals":stint["club"]["gf"],"goals":stint["goals"],"assists":stint["assists"],
                       "defensive_minutes_covered":stint["ga_minutes"],"awards":stint["awards"]}
            s = stint
            base = year,identity(cid),identity(pid)
            evidence = dump(context)
            return (
                (*base,LINE[s["primary"]],s["role_source"],dump(s["roles"]),dump(sorted(s["shirts"])),
                 teams[cid],dump(sorted(s["provenance"])),s["apps"],s["starts"],s["minutes"],s["unknown"],s["goals"],s["assists"],
                 s["reds"],dump(s["awards"]),s["ovr"],*s["attributes"],"league_campaign_role_cohort_v1","Transfermarkt match archive",
                 year,season_label(year-1),people[pid]["name"],people[pid]["url"],evidence,dump(attributes),"{}"),
                (*base,dump(s["roles"]),s["role_source"],s.get("role_url",dump(dict(s["lineup"]))),s["tier"],s["ovr"],s["tier_min"],s["tier_max"],
                 "league_campaign_role_cohort_v1",evidence,s["provisional"]))
        profiles = [profile_rows(stint) for stint in stints.values()]
        for i, table in enumerate(("player_editions","game_card_profiles")):
            batch(db, table, (row[i] for row in profiles))
        if db.execute("PRAGMA foreign_key_check").fetchone() or db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise ValueError("Invalid catalog " + code)
    staging.replace(filename)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive",default=ROOT/"db/sources/archive (5)",type=Path)
    parser.add_argument("--stats",type=Path)
    parser.add_argument("--out",default=ROOT/"db",type=Path)
    parser.add_argument("--league",choices=LEAGUES)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    groups = match_index(args.archive)
    people = {p["player_id"]:p for p in records(args.archive,"players")}
    clubs = {c["club_id"]:c for c in records(args.archive,"clubs")}
    # The World Cup catalog uses ISO-like codes, so preserve its exact vocabulary where known.
    nations = {}
    path = ROOT/"db/WorldCup_Player_Dataset.sqlite"
    with sqlite3.connect(path) as db:
        for code,names in db.execute("SELECT nationality_code,nationality_names FROM players WHERE nationality_code NOT IN ('FIFA','UNK','')"):
            for name in json.loads(names):
                nations[normalized(name)] = code
    retired = transfer_data(args.archive)
    for comp in ([args.league] if args.league else LEAGUES):
        build(args,comp,groups[comp],people,clubs,retired,nations)


if __name__ == "__main__":
    main()
