"""Read historical squad evidence and independent rating snapshots."""

import csv
import json
import re
import sqlite3
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime
from statistics import mean
from urllib.parse import quote

from domestic.profiles import LINE, normalized
from enrich_cards import DOWNLOADS
from import_ucl_squads import club_aliases, person_key, unique, valid_birth
from ucl_squad_sources import CELLS, FS_TITLE, ROWS, number, text


FS_ARCHIVE = "https://www.footballsquads.co.uk/archive.htm"
FIFA_HISTORY = "https://www.kaggle.com/datasets/hugomathien/soccer"
EA_RATINGS = "https://www.ea.com/games/ea-sports-fc/ratings"
OPEN_FOOTBALL = "https://github.com/florentfougeres/OpenFootballBase-Data/releases/tag/data-1.43.2"
ROLE_ALIASES = {"SS": "ST", "CF": "ST", "CDM": "DM", "CAM": "AM", "SW": "CB",
                "LF": "LW", "RF": "RW"}
POSITION_FIELDS = {
    "pace": ("acceleration", "sprint_speed"),
    "shooting": ("finishing", "shot_power", "long_shots", "positioning", "volleys", "penalties"),
    "passing": ("short_passing", "long_passing", "vision", "crossing", "curve", "free_kick_accuracy"),
    "dribbling": ("dribbling", "ball_control", "agility", "balance", "reactions"),
    "defending": ("marking", "interceptions", "standing_tackle", "sliding_tackle", "heading_accuracy"),
    "physicality": ("strength", "stamina", "aggression", "jumping"),
    "goalkeeping": ("gk_diving", "gk_handling", "gk_positioning", "gk_reflexes", "gk_kicking"),
}


def read_only(path, immutable=False):
    flags = "?mode=ro" + ("&immutable=1" if immutable else "")
    return closing(sqlite3.connect(path.resolve().as_uri() + flags, uri=True))


def role_list(primary, encoded):
    raw = [primary, *json.loads(encoded or "[]")]
    roles = [ROLE_ALIASES.get(role, role) for role in raw]
    roles = list(dict.fromkeys(role for role in roles if role in LINE))
    if "GK" in roles:
        return ["GK"] if roles[0] == "GK" else [role for role in roles if role != "GK"]
    return roles


def club_rosters(roots):
    """Recover birth dates and aliases omitted from the normalized roster file."""
    by_club = defaultdict(set)
    reviewed = set()
    for root in roots:
        for path in sorted(root.glob("fs_squads_*/*.cache")):
            year = int(path.parent.name.rsplit("_", 1)[1]) + 1
            if year not in range(1991, 2013) and year != 2027:
                continue
            if path.name in reviewed:
                continue
            reviewed.add(path.name)
            page = path.read_text(encoding="utf-8", errors="replace")
            title = FS_TITLE.search(page[:8000])
            if not title or int(title[2]) + 1 != year:
                continue
            header = {}
            clubs = club_aliases(title[1])
            for fragment in ROWS.findall(page):
                cells = [text(markup) for markup in CELLS.findall(fragment)]
                names = list(map(normalized, cells))
                if "name" in names and ("pos" in names or "position" in names):
                    header = {label: index for index, label in enumerate(names)}
                    continue
                if not header or len(cells) <= max(header.values()):
                    continue
                name = cells[header["name"]]
                group = cells[header.get("pos", header.get("position"))]
                country_column = header.get("nat", header.get("nationality"))
                country = cells[country_column] if country_column is not None else ""
                if not name or group not in {"G", "D", "M", "F", "GK", "DF", "MF", "FW"}:
                    continue
                birth = ""
                birth_column = next((index for label, index in header.items() if "birth" in label and "place" not in label), None)
                raw_birth = cells[birth_column] if birth_column is not None else ""
                if re.fullmatch(r"\d{1,2}[-/]\d{1,2}[-/]\d{2,4}", raw_birth):
                    day, month, born = map(int, re.split(r"[-/]", raw_birth))
                    if born < 100:
                        born += 100 * ((year - 15) // 100)
                        if born > year - 15:
                            born -= 100
                    try:
                        birth = date(born, month, day).isoformat()
                    except ValueError:
                        pass
                for club in clubs:
                    by_club[year, club, person_key(name)].add((name, birth, country, group))
    return by_club


def year_coverage_stats(member, bdf_entries, limit):
    """Keep unverifiable values null until the archive's display layer."""
    entries = [entry for entry in bdf_entries if entry["apps"] is not None and 0 <= entry["apps"] <= limit]
    entry = max(entries, key=lambda row: (row["apps"], row["minutes"] is not None, row["goals"] is not None), default=None)
    if entry:
        row_apps = entry["apps"]
        minutes = entry["minutes"]
        if minutes is not None and not 0 <= minutes <= row_apps * 100:
            minutes = None
        starts = entry["starts"] if entry["starts"] is not None and 0 <= entry["starts"] <= row_apps else None
        goals = entry["goals"] if entry["goals"] is not None and entry["goals"] >= 0 else None
        return dict(apps=row_apps, starts=starts, minutes=minutes, goals=goals,
                    assists=None, reds=entry["reds"], url=entry["url"], apps_known=True)
    return dict(apps=0, starts=None, minutes=None, goals=None, assists=None, reds=None,
                url=member["bdf_url"] or FS_ARCHIVE, apps_known=False)


def open_football(root):
    index = defaultdict(list)
    if not root:
        return index
    import duckdb

    with duckdb.connect() as db:
        for name in ("stat_club", "club", "birth", "player_profile", "squad", "player_external_id"):
            path = str(root / name / "*.parquet").replace("'", "''")
            db.execute(f"CREATE VIEW {name} AS SELECT * FROM read_parquet('{path}')")
        data = db.execute("""
            WITH people AS (
              SELECT player_qid,min(player) player,min(full_name) full_name
              FROM player_profile WHERE player_qid<>'' GROUP BY player_qid
            ), external AS (
              SELECT player_qid,min(transfermarkt_id) tm
              FROM player_external_id WHERE regexp_full_match(transfermarkt_id,'[0-9]+')
              GROUP BY player_qid HAVING count(DISTINCT transfermarkt_id)=1
            ), season_members AS (
              SELECT season,player_qid,player,club,position,apps,goals,assists,division,
                club_qid,club_link,source_lang,source_title
              FROM (
                SELECT s.season,s.player_qid,s.player,s.club,NULL AS position,s.apps,s.goals,s.assists,
                  s.division,s.club_qid,s.club_link,NULL AS source_lang,NULL AS source_title
                FROM stat_club s WHERE s.competition_group='League' AND s.apps>0
                  AND s.division IN ('First Division','Premier League','La Liga','Primera División',
                    'Serie A','Ligue 1','Division 1','Bundesliga')
                UNION ALL
                SELECT r.season,r.player_qid,r.player,r.club,r.position,NULL,NULL,NULL,r.competition,
                  c.wikidata_qid,r.club,r.source_lang,r.source_title
                FROM squad r JOIN club c ON c.wikipedia_title=r.club
                WHERE r.competition IN ('ENG-PL','ESP-LL','ITA-SA','FRA-L1','GER-BUN')
                  AND r.confidence='attested'
              ) WHERE regexp_full_match(season,'(199[0-9]|200[0-9]|201[01]|2026)[/–-][0-9]{2,4}')
            )
            SELECT cast(substr(s.season,1,4) AS INTEGER)+1,s.player,s.player_qid,p.player,p.full_name,b.birth_date,
              x.tm,s.club,c.name_en,c.name_fr,c.name_local,s.position,s.apps,s.goals,s.assists,
              c.country_iso,s.division,s.source_lang,s.source_title
            FROM season_members s JOIN club c ON c.wikidata_qid=s.club_qid
            LEFT JOIN people p USING(player_qid) LEFT JOIN birth b ON b.player_qid=s.player_qid AND b.precision=11
            LEFT JOIN external x USING(player_qid)
            WHERE c.country_iso IN ('GB','ES','DE','FR','IT','MC')
              AND NOT (s.division='First Division' AND c.country_iso='GB' AND substr(s.season,1,4)>='1992')
        """).fetchall()
    for year, player, qid, name, full, birth, tm, club, english, french, local, position, apps, goals, assists, country, _, lang, title in data:
        names = tuple(dict.fromkeys(n for n in (player, name, full) if n))
        labels = set().union(*(club_aliases(n) for n in (club, english, french, local) if n))
        url = (f"https://{lang}.wikipedia.org/wiki/{quote(title.replace(' ', '_'))}"
               if lang in {"en", "es", "fr", "it", "de"} and title else OPEN_FOOTBALL)
        entry = dict(names=names, qid=qid, birth=valid_birth(birth), tm=tm, position=position,
                     apps=apps, goals=goals, assists=assists, url=url)
        for label in labels:
            for key in {person_key(n) for n in names}:
                index[year, country, label, key].append(entry)
    return index


def supporting_record(index, year, country, clubs, names, apps, birth, tm):
    entries = {tuple(record.values()): record for label in clubs for name in names
               for record in index.get((year, country, label, person_key(name)), ())}
    candidates = [value for value in entries.values()
                  if (not birth or value["birth"] in ("", birth)) and (not tm or not value["tm"] or value["tm"] == tm)]
    ids = {row["qid"] for row in candidates if row["qid"]}
    if len(ids) > 1:
        candidates = [value for value in candidates if value["birth"] == birth and birth or value["apps"] == apps and apps > 0]
        ids = {row["qid"] for row in candidates if row["qid"]}
    if len(ids) > 1 or not candidates:
        return None
    ranked = sorted(candidates, key=lambda r: (r["apps"] == apps and apps > 0, bool(r["qid"]), bool(r["birth"]),
                     bool(r["position"]), r["url"] != OPEN_FOOTBALL), reverse=True)
    return ranked[0]


def reference_profiles(historical):
    """Index exact name plus birth date. An ambiguous snapshot is left unused."""
    out = defaultdict(dict)
    if historical:
        columns = sorted(set().union(*POSITION_FIELDS.values()))
        with read_only(historical, immutable=True) as db:
            for row in db.execute(f"""
                WITH ranked AS (
                    SELECT p.player_name, substr(p.birthday,1,10) AS birth, a.player_fifa_api_id, a.date,
                        cast(substr(a.date,1,4) AS INTEGER)+(substr(a.date,6,2)>='07') AS edition,
                        a.overall_rating, {','.join(columns)},
                        row_number() OVER (PARTITION BY a.player_api_id,
                            cast(substr(a.date,1,4) AS INTEGER)+(substr(a.date,6,2)>='07')
                            ORDER BY a.date DESC,a.id DESC) AS priority
                    FROM Player_Attributes a JOIN Player p USING(player_api_id)
                    WHERE a.overall_rating IS NOT NULL AND a.date<'2012-07-01'
                )
                SELECT player_name,birth,player_fifa_api_id,date,edition,overall_rating,{','.join(columns)}
                FROM ranked WHERE priority=1
            """):
                name, birth, identity, as_of, year, ovr, *skills = row
                individual = dict(zip(columns, skills))
                attributes = [round(mean([individual[k] for k in group if individual[k] is not None]))
                              if any(individual[k] is not None for k in group) else None
                              for group in POSITION_FIELDS.values()]
                out[person_key(name), birth, year][identity] = dict(
                    ovr=ovr, attributes=attributes, date=as_of[:10], source=FIFA_HISTORY)
    with (DOWNLOADS / "archive (9)/ea_fc26_players.csv").open(encoding="utf-8-sig", newline="") as data:
        for row in csv.DictReader(data):
            try:
                birth = datetime.strptime(row["birthdate"].split()[0], "%m/%d/%Y").date().isoformat()
                ovr = int(row["overallRating"])
            except (ValueError, IndexError):
                continue
            values = [number(row[k]) for k in ("pac", "sho", "pas", "dri", "def", "phy")]
            keeper = [number(row[k]) for k in ("gkDiving", "gkHandling", "gkPositioning", "gkReflexes", "gkKicking")]
            values.append(round(mean(keeper)) if all(v is not None for v in keeper) else None)
            for name in (row["commonName"], f'{row["firstName"]} {row["lastName"]}'):
                out[person_key(name), birth, 2027][row["id"]] = dict(
                    ovr=ovr, attributes=values, date="FC 26 snapshot, prior edition", source=EA_RATINGS)
    return out


def find_reference(profiles, names, birth, year):
    if not valid_birth(birth):
        return None
    matches = {}
    for name in names:
        matches.update(profiles.get((person_key(name), birth, year), {}))
    return unique(list(matches.values()))
