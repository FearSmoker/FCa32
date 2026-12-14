"""Read position and competition evidence for the UCL squad supplement."""

import csv
import json
import re
from collections import Counter, defaultdict
from datetime import date
from html import unescape

from enrich_cards import DOWNLOADS, evidence
from domestic.profiles import POSITIONS, normalized

TM = DOWNLOADS / "archive (5)"
LEAGUES = {
    "premier-league": ("GB1", "ENG", {"First Division", "Premier League"}),
    "la-liga": ("ES1", "ESP", {"First Division"}),
    "serie-a": ("IT1", "ITA", {"Serie A"}),
    "bundesliga": ("L1", "GER", {"Bundesliga"}),
    "ligue-1": ("FR1", "FRA", {"Division 1", "Ligue 1"}),
}
EUROPE = {"CL", "CLQ"}
BDF_ROLES = {"por": "GK", "lti": "LB", "ltd": "RB", "cen": "CB", "dac": "ST"}
BDF_EUROPE = {"European Cup", "Champions League"}
BDF_NATIONS = {"espanya": "ESP", "anglaterra": "ENG", "escocia": "SCO", "gales": "WAL",
               "franca": "FRA", "italia": "ITA", "alemanya": "GER", "portugal": "POR",
               "brasil": "BRA", "argentina": "ARG", "holanda": "NED", "belgica": "BEL"}
ROWS = re.compile(r"<tr\b[^>]*>(.*?)</tr>", re.I | re.S)
CELLS = re.compile(r"<(?:td|th)\b[^>]*>(.*?)</(?:td|th)>", re.I | re.S)
TAG = re.compile(r"<[^>]+>")
BDF_TITLE = re.compile(r"<title>Squad of (.+?) (\d{4})-\d{2} (.+?) \| BDFutbol</title>")
BDF_PAGE = re.compile(r'<link rel="canonical" href="(https://www\.bdfutbol\.com/en/t/t\d{4}-\d{2}(\d+)\.html)"')
BDF_PLAYER = re.compile(r"href=['\"]\.\./j/j(\d+)\.html")
SPAN = re.compile(r"<span\b[^>]*>([^<]+)</span>")
BDF_POSITION = re.compile(r'<div class="fit ([^"]+)">')
BDF_COUNTRY = re.compile(r"<div class=['\"]pais ([^'\"]+)")
FS_TITLE = re.compile(r"<title>FootballSquads\s*-\s*(.+?)\s*-\s*(\d{4})[/-]\d{2,4}</title>", re.I)


def number(value):
    return int(value) if value and re.fullmatch(r"-?\d+", value.strip()) else None


def text(markup):
    return " ".join(unescape(TAG.sub("", markup)).split())


def role(value):
    roles = evidence([value])
    return (roles or [POSITIONS.get(normalized(value))])[0]


def transfermarkt_profiles():
    with (TM / "players.csv").open(encoding="utf-8-sig", newline="") as source:
        return {p["player_id"]: p for p in csv.DictReader(source)}


def bdf_champions_league(page):
    """Extract the Champions League filter data from a domestic squad page."""
    embedded = re.search(r"\bjson_data\s*=\s*JSON\.parse\('(.+?)'\);", page)
    if not embedded:
        return {}
    try:
        stats = json.loads(embedded[1].replace("\\'", "'"))
        players = stats["COD"][0]["data"]
    except (ValueError, KeyError, IndexError, TypeError):
        return {}
    groups = {}
    for name, field in (("apps", "PJ"), ("starts", "PT"), ("minutes", "M"), ("goals", "G"), ("reds", "TV"), ("bench", "PX")):
        parts = [item.get("data") for item in stats.get(field, []) if item.get("tip") == "CHA"]
        if len(parts) == 1 and isinstance(parts[0], list) and len(parts[0]) == len(players):
            groups[name] = parts[0]
    if not ({"apps", "minutes", "starts"} <= groups.keys()):
        return {}
    return {str(player): {name: values[index] for name, values in groups.items()} for index, player in enumerate(players)
            if isinstance(player, int) and player > 0 and (groups["apps"][index] or groups.get("bench", [0]*len(players))[index])}


def bdf_evidence(cache, seasons=None, include_embedded_ucl=False):
    """Index the archived club-season tables by BDFutbol's numeric club ID."""
    by_club, by_name = defaultdict(list), defaultdict(set)
    for path in sorted(cache.glob("bdf_squads_*/*.cache")):
        if seasons is not None and int(path.parent.name.rsplit("_", 1)[1])+1 not in seasons:
            continue
        page = path.read_text(encoding="utf-8", errors="replace")
        title, canonical = BDF_TITLE.search(page[:24000]), BDF_PAGE.search(page[:24000])
        if not title or not canonical:
            continue
        club, start, competition = title.groups()
        url, club_id = canonical.groups()
        year = int(start) + 1
        if competition not in (BDF_EUROPE | set().union(*(a[2] for a in LEAGUES.values()))):
            continue
        european = bdf_champions_league(page) if include_embedded_ucl and competition not in BDF_EUROPE else {}
        by_name[year, normalized(club)].add(club_id)
        for table in re.finditer(r'<table\b[^>]*data-config-name="plantilla-[^"]+"[^>]*>(.*?)</table>', page, re.S):
            rows = ROWS.findall(table[1])
            if not rows:
                continue
            headers = re.findall(r"data-colid=['\"]([^'\"]+)", rows[0])
            if not {"nom", "dem", "pj", "pt", "min"}.issubset(headers):
                continue
            for fragment in rows[1:]:
                cells = CELLS.findall(fragment)
                if len(cells) != len(headers):
                    continue
                fields = dict(zip(headers, cells))
                player = BDF_PLAYER.search(fields["nom"])
                names = tuple(text(name) for name in SPAN.findall(fields["nom"]) if text(name) not in {"⬤", "●"})
                if not player or not names:
                    continue
                position = BDF_POSITION.search(fields["dem"])
                country = BDF_COUNTRY.search(fields.get("pais", ""))
                entry = {
                    "id": player[1], "names": names, "role": BDF_ROLES.get(position[1]) if position else None,
                    "country": BDF_NATIONS.get(country[1], "") if country else "",
                    "number": number(text(fields.get("dor", ""))), "competition": competition, "url": url,
                    "age": number(text(fields.get("edat", ""))),
                    "apps": number(text(fields["pj"])), "starts": number(text(fields["pt"])),
                    "minutes": number(text(fields["min"])), "goals": number(text(fields.get("g", ""))),
                    "reds": number(text(fields.get("tv", ""))),
                }
                by_club[year, club_id].append(entry)
                if player[1] in european:
                    by_club[year, club_id].append({**entry, **european[player[1]], "competition": "Champions League"})
    return by_club, by_name


def footballsquads_evidence(cache):
    """Recover dates omitted by the normalized attachment from its cached rosters."""
    result = defaultdict(set)
    for path in sorted(cache.glob("fs_squads_*/*.cache")):
        page = path.read_text(encoding="utf-8", errors="replace")
        title = FS_TITLE.search(page[:8000])
        if not title:
            continue
        club, start = title.groups()
        start = int(start)
        for fragment in ROWS.findall(page):
            cells = list(map(text, CELLS.findall(fragment)))
            if len(cells) < 8 or not re.fullmatch(r"\d{2}-\d{2}-\d{2}", cells[6]):
                continue
            day, month, yy = map(int, cells[6].split("-"))
            birth_year = start // 100 * 100 + yy
            if birth_year > start - 14:
                birth_year -= 100
            try:
                dob = date(birth_year, month, day).isoformat()
            except ValueError:
                continue
            result[start + 1, normalized(club), normalized(cells[1])].add((dob, cells[2]))
    return result


def transfermarkt_seasons(club_seasons, players):
    """Read only played club matches and starting roles for the targeted club-seasons."""
    games = {}
    interests = EUROPE | {row[0] for row in LEAGUES.values()}
    with (TM / "games.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            if row["competition_id"] not in interests or not row["season"].isdigit():
                continue
            year = int(row["season"]) + 1
            targets = {cid for cid in (row["home_club_id"], row["away_club_id"]) if (year, cid) in club_seasons}
            if targets:
                games[row["game_id"]] = (year, row["competition_id"], targets, row["url"])

    played, records, positions, references = set(), defaultdict(Counter), defaultdict(Counter), {}
    with (TM / "appearances.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            game = games.get(row["game_id"])
            club, pid = row["player_club_id"], row["player_id"]
            if not game or club not in game[2] or pid not in players:
                continue
            match_key = (row["game_id"], club, pid)
            if match_key in played:
                continue
            played.add(match_key)
            year, competition, _, _ = game
            key = (year, club, pid, "ucl" if competition in EUROPE else competition)
            tally = records[key]
            tally["apps"] += 1
            for field, column in [("minutes", "minutes_played"), ("goals", "goals"), ("assists", "assists"), ("reds", "red_cards")]:
                count = number(row[column])
                if count is not None and count >= 0:
                    tally[field] += count
                    tally[field + "_records"] += 1
    seen_lineups = set()
    with (TM / "game_lineups.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            game = games.get(row["game_id"])
            club, pid = row["club_id"], row["player_id"]
            if not game or club not in game[2] or pid not in players:
                continue
            match_key = (row["game_id"], club, pid)
            if match_key in seen_lineups:
                continue
            seen_lineups.add(match_key)
            year, competition, _, url = game
            key = (year, club, pid, "ucl" if competition in EUROPE else competition)
            if match_key in played:
                records[key]["known_starts"] += 1
            if row["type"] != "starting_lineup":
                if competition in EUROPE and match_key not in played:
                    records[key]["bench"] += 1
                continue
            if match_key not in played:
                continue
            records[key]["starts"] += 1
            position = role(row["position"])
            if position:
                positions[key][position] += 1
                references.setdefault((key, position), url)
    return records, positions, references
