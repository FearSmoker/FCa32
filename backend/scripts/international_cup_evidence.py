"""Read verified match sheets without turning missing coverage into zeroes."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date,timedelta
import json
import re
import sqlite3
import unicodedata

from bs4 import BeautifulSoup


def normalize(name):
    text = unicodedata.normalize("NFKD", name.lower().translate(str.maketrans("đøłı", "doli")))
    return re.sub(r"[^a-z0-9]+", " ", "".join(c for c in text if not unicodedata.combining(c))).strip()


@dataclass
class Player:
    name: str
    born: str = ""
    aliases: tuple = ()
    role: str = ""
    started: bool = True
    entry: int | None = 0
    exit: int | None = None
    reds: int = 0
    assists: int | None = None


@dataclass
class Side:
    source: str
    players: list
    formation: str = ""
    duration: int = 90
    complete: bool = False
    stage: str = ""


COUNTRY = {"TCH": "CSK", "URS": "SUN", "FRG": "GER", "NED": "NLD", "COS": "CRC",
           "HND": "HON", "SLO": "SVN", "CHL": "CHI"}
FOOTY_SOURCE = "https://github.com/fm-devlab/11footy-dataset/releases/tag/11footy-2026-11-10"
FOOTY_ROLES = {
    "G":"GK","CD":"CB","CD-L":"CB","CD-R":"CB","SW":"CB","LB":"LB","RB":"RB",
    "DM":"CDM","CM":"CM","CM-L":"CM","CM-R":"CM","AM":"CAM","AM-L":"CAM","AM-R":"CAM",
    "LM":"LM","RM":"RM","LF":"LW","RF":"RW","CF-L":"CF","CF-R":"CF","RCF":"CF","CF":"CF",
}
ROLES = {
    "GOALKEEPER": "GK", "CENTRE_BACK": "CB", "CENTER_BACK": "CB",
    "LEFT_BACK": "LB", "RIGHT_BACK": "RB", "LEFT_WING_BACK": "LWB", "RIGHT_WING_BACK": "RWB",
    "DEFENSIVE_MIDFIELDER": "CDM", "CENTRAL_MIDFIELDER": "CM", "ATTACKING_MIDFIELDER": "CAM",
    "LEFT_MIDFIELDER": "LM", "RIGHT_MIDFIELDER": "RM", "LEFT_WINGER": "LW", "RIGHT_WINGER": "RW",
    "CENTRE_FORWARD": "CF", "CENTER_FORWARD": "CF", "SECOND_STRIKER": "CF", "STRIKER": "ST",
}
STAGES = {
    "group stage": "group stage", "round of 16": "round of 16", "quarter-finals": "quarter-finals",
    "semi-finals": "semi-finals", "third place": "third-place match", "third-place play-off": "third-place match",
    "final": "final", "quarterfinals": "quarter-finals", "semifinals": "semi-finals",
    "3rd-place": "third-place match", "3rd-place match": "third-place match",
}


def match_minute(event, duration):
    if event.get("detail") == "HALF_TIME":
        return 45
    minute = event.get("time", {}).get("minute")
    if not isinstance(minute, int):
        return None
    end = {"FIRST_HALF": 45, "SECOND_HALF": 90, "EXTRA_TIME_FIRST_HALF": 105}.get(event.get("phase"), duration)
    return min(end, max(0, minute))


def uefa_sheets(folder):
    for index in sorted(folder.glob("*.finals.json")):
        for match in json.loads(index.read_bytes()):
            match_id = match["id"]
            sheet = folder / f"{match_id}.lineups.json"
            if not sheet.is_file():
                continue
            lineup = json.loads(sheet.read_bytes())
            event_file = folder / f"{match_id}.events.json"
            events = json.loads(event_file.read_bytes()) if event_file.is_file() else None
            score = match["score"]
            length = 120 if score["regular"] != score["total"] or score.get("penalty") else 90
            date = match["kickOffTime"]["date"]
            scores = match["score"]["total"]
            stage = STAGES.get(match["round"].get("translations", {}).get("name", {}).get("EN", "").lower(), "")
            source = f"https://www.uefa.com/uefaeuro/match/{match_id}/lineups/"
            for side_name, score_key in (("homeTeam", "home"), ("awayTeam", "away")):
                team = lineup.get(side_name, {})
                code = match[side_name]["countryCode"]
                starters = team.get("field", [])
                if len(starters) != 11:
                    continue
                current = {}
                for entry in starters:
                    person = entry["player"]
                    current[person["id"]] = uefa_player(person, entry)
                valid = True
                for event in events or []:
                    primary = event.get("primaryActor", {}).get("person", {})
                    secondary = event.get("secondaryActor", {}).get("person", {})
                    outgoing = current.get(primary.get("id"))
                    if outgoing is None or event["type"] not in {"SUBSTITUTION", "RED_CARD", "SECOND_YELLOW_CARD"}:
                        continue
                    minute = match_minute(event, length)
                    valid &= minute is not None
                    outgoing.exit = minute
                    if event["type"] == "SUBSTITUTION" and secondary.get("id"):
                        replacement = uefa_player(secondary, {})
                        replacement.started, replacement.entry = False, minute
                        current[secondary["id"]] = replacement
                    else:
                        outgoing.reds += 1
                # An old match with no bench and no event feed has verified
                # starters, but the absence of substitutions is not established.
                covered = events is not None and valid and all(
                    player.entry is not None and player.entry <= (player.exit if player.exit is not None else length)
                    for player in current.values())
                if covered:
                    for player in current.values():
                        if player.exit is None:
                            player.exit = length
                else:
                    for player in current.values():
                        player.exit = None
                formation = team.get("formation")
                if not isinstance(formation, str):
                    formation = ""
                key = (date, COUNTRY.get(code, code), scores[score_key], scores["away" if score_key == "home" else "home"])
                yield key, Side(source, list(current.values()), formation, length, covered, stage)


def uefa_player(person, entry):
    name = person["internationalName"]
    aliases = tuple(filter(None, [person.get("nationalShirtName"), person.get("clubShirtName")]))
    role = next((ROLES[v] for v in [entry.get("fieldPosition"), person.get("detailedFieldPosition"),
                                  person.get("fieldPosition")] if v in ROLES), "")
    return Player(name, person.get("birthDate") or "", aliases, role)


def footy_sheets(folder, competition, nations):
    """Lineups and formation sheets from 11footy, CC BY-NC 4.0."""
    with sqlite3.connect(f"file:{folder / 'nations.db'}?mode=ro", uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute("ATTACH DATABASE ? AS names", (f"file:{folder / 'players.db'}?mode=ro",))
        query = """SELECT m.local_date date, m.stage, coalesce(m.home_goals_on_pitch,m.home_goals) home,
            coalesce(m.away_goals_on_pitch,m.away_goals) away,
            m.extra_time_played extra_time, p.team_id=m.home_team_id is_home, t.name team_name,
            p.started,p.minute_on,p.minute_off,p.minutes_played,p.sent_off,p.position_code,
            n.name,n.short_name,n.birth_date,s.formation,m.match_id,stats.assists
          FROM matches m JOIN match_players p USING(match_id) JOIN teams t ON t.team_id=p.team_id
          JOIN names.players n USING(player_id)
          LEFT JOIN match_team_sheets s ON s.match_id=m.match_id AND s.team_id=t.team_id
          LEFT JOIN player_match_statistics stats ON stats.match_id=p.match_id
            AND stats.team_id=p.team_id AND stats.player_id=p.player_id
          WHERE m.competition_code=? AND (p.started=1 OR p.minute_on IS NOT NULL OR p.minutes_played>0)
          ORDER BY m.match_id, t.team_id, p.started DESC, p.player_id"""
        sides = defaultdict(list)
        for row in db.execute(query, (competition,)):
            sides[row["match_id"],row["team_name"]].append(row)
        aliases = {"Czechia":"Czech Republic","Türkiye":"Turkey"}
        for (_, team), rows in sides.items():
            row = rows[0]
            if not row["date"] or row["home"] is None or sum(p["started"] == 1 for p in rows) != 11:
                continue
            code = nations.get(aliases.get(team,team))
            if not code:
                continue
            stage = STAGES.get(row["stage"] or "","")
            extra_time = row["extra_time"] and (competition!="COPA" or row["date"]<"2019" or stage=="final")
            duration = 120 if extra_time else 90
            players = []
            for player in rows:
                played = player["minutes_played"]
                entry = 0 if player["started"] else player["minute_on"]
                exit = player["minute_off"]
                if played is not None and entry is not None:
                    exit = entry + played
                if entry is not None:
                    entry = min(duration,entry)
                if exit is not None:
                    exit = min(duration,exit)
                players.append(Player(player["name"], player["birth_date"] or "",
                    (player["short_name"],) if player["short_name"] else (),
                    FOOTY_ROLES.get(player["position_code"],""), bool(player["started"]),
                    entry, exit, player["sent_off"] or 0,player["assists"]))
            scores = (row["home"],row["away"])
            if not row["is_home"]:
                scores = scores[::-1]
            key = (row["date"], code, *scores)
            yield key, Side(FOOTY_SOURCE, players, row["formation"] or "",duration,True,stage)


def read_south_american_reports(folder):
    """Martín Tabeira, RSSSF, The Copa América Archive."""
    dates = re.compile(r"(?m)^\s*(\d{2})\.(\d{2})\.(\d{2}|\d{4})\b")
    scores = re.compile(r"(?m)^\s*([A-Z]{3})\s*-\s*([A-Z]{3})\s+(\d+)\s*[:-]\s*(\d+)\b")
    for page in sorted(folder.glob("*safull.html")):
        source = "https://rsssf.org/tables/" + page.name
        soup = BeautifulSoup(page.read_bytes(), "html.parser", from_encoding="windows-1252")
        for block in soup.select("pre"):
            text = block.get_text()
            headers = list(dates.finditer(text))
            for i, header in enumerate(headers):
                body = text[header.end():headers[i+1].start() if i+1 < len(headers) else len(text)]
                match = scores.search(body)
                if not match:
                    continue
                day, month, year = (int(v) for v in header.groups())
                if year < 100:
                    year += 2000 if year < 10 else 1900
                date = f"{year:04}-{month:02}-{day:02}"
                home, away, gf, ga = match.groups()
                score_line = body[match.end():].split("\n",1)[0]
                length = 120 if re.search(r"(?i)\b(?:aet|a\.e\.t\.|after extra time)\b", score_line) else 90
                for team, goals, conceded in ((home, gf, ga), (away, ga, gf)):
                    side = re.search(rf"(?m)^{team}:\s*([^\n]*(?:\n(?!\s*(?:[A-Z]{{3}}:|\d+:\d+|$))[^\n]+)*)", body)
                    if side:
                        sheet = rsssf_side(side.group(1), source, length, year)
                        if sheet:
                            yield (date, COUNTRY.get(team,team), int(goals), int(conceded)), sheet


def copa_round_robin_finishes(folder):
    # Use the reported final table for the editions played as one league.
    for path in sorted(folder.glob("*safull.html")):
        match=re.fullmatch(r"(\d{2})(?:-([12]))?safull\.html",path.name)
        if not match or not 16<=int(match[1])<=67:
            continue
        edition=str(1900+int(match[1]))+{"1":"-ARG","2":"-ECU"}.get(match[2],"")
        text=BeautifulSoup(path.read_bytes(),"html.parser",from_encoding="windows-1252").get_text()
        for rank,code in re.findall(r"(?m)^\s*(\d+)\.\s+([A-Z]{3})\s+\d+\s+\d+\s+\d+\s+\d+\s+\d+\s+\d+-\d+\s*$",text):
            yield (edition,COUNTRY.get(code,code)),int(rank)


def rsssf_side(text, source, length, year):
    players = []
    groups = []
    for line in re.split(r"\s+-\s+", " ".join(text.split()).strip()):
        starters = []
        for token in re.split(r",\s*(?![^()]*\))", line):
            starter = re.sub(r"\s*\([^()]*\)", "", token).strip().rstrip(".")
            if not normalize(starter):
                continue
            first = Player(starter)
            starters.append(first)
            players.append(first)
            previous = first
            for detail in re.findall(r"\(([^()]*)\)", token):
                if normalize(detail) in {"c", "cap", "captain"}:
                    continue
                cut = re.search(r"(?<!\d)(\d{1,3})(?!\d)", detail)
                replacement = re.sub(r"[\s’']*\b\d{1,3}\b[\s’']*", " ", detail).strip()
                if normalize(replacement) and not normalize(replacement).startswith(("inj", "exp", "sent")):
                    minute = min(length, int(cut[1])) if cut else None
                    previous.exit = minute
                    previous = Player(replacement, started=False, entry=minute, exit=length)
                    players.append(previous)
                elif cut:
                    previous.exit = min(length, int(cut[1]))
            if previous.exit is None and previous is first and not re.search(r"\([^()]*(?<!\d)\d{1,3}\b|\([^()]+\)",token):
                previous.exit = length
        groups.append(starters)
    counts = tuple(map(len, groups))
    if sum(counts) != 11 or len(players) > 18:
        return None
    formation = "-".join(map(str,counts[1:])) if counts[0] == 1 else ""
    if counts[0] == 1:
        groups[0][0].role = "GK"
    # In the historical pyramid, the reports list backs, half-backs and
    # forwards right-to-left. The middle half-back anchored midfield.
    if counts == (1,2,3,5) and year <= 1959:
        for group, roles in zip(groups[1:], (("RB","LB"),("RM","CDM","LM"),("RW","CF","ST","CF","LW"))):
            for player, role in zip(group,roles):
                player.role = role
    return Side(source, players, formation, length, True)


def resolve_card(observed, roster):
    keys = tuple(filter(None, map(normalize, (observed.name, *observed.aliases))))
    exact = []
    abbreviated = []
    for pid, card in roster.items():
        if observed.born and card["dob"] and observed.born != card["dob"]:
            continue
        names = {normalize(card["player_name"]), normalize(card["wiki_title"].split(" (")[0])} - {""}
        if names.intersection(keys):
            exact.append(pid)
            continue
        for key in keys:
            parts = key.split()
            for name in names:
                tokens = name.split()
                if len(parts) == 1 and parts[0] in tokens:
                    abbreviated.append(pid)
                elif len(parts) >= 2 and (name.endswith(" "+key) or
                        (len(parts[0]) == 1 and tokens[0].startswith(parts[0]) and " ".join(parts[1:]) in name)):
                    abbreviated.append(pid)
        if observed.born and card["dob"] == observed.born and any(
                set(key.split()).intersection(name.split()) for key in keys for name in names):
            abbreviated.append(pid)
    choices = set(exact or abbreviated)
    return next(iter(choices)) if len(choices) == 1 else None


def missing_players(fixtures, sheets, roster):
    """Add match participants only with a full identity and a verified role."""
    proposals = {}
    existing_names = {normalize(name) for card in roster.values()
                      for name in (card["player_name"],card["wiki_title"].split(" (")[0])}
    existing_births = {card["dob"] for card in roster.values()}
    for _,key in fixtures:
        side=sheet_for(sheets,key)
        for row in side.players if side else ():
            name=normalize(row.name)
            if (len(name.split())<2 or not row.role or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",row.born)
                    or name in existing_names or row.born in existing_births or resolve_card(row,roster)):
                continue
            proposals.setdefault((name,row.born),(row,side.source))
    by_birth=Counter(born for _,born in proposals)
    return [(row,source) for (_,born),(row,source) in proposals.items() if by_birth[born]==1]


def sheet_for(sheets,key):
    if key in sheets:
        return sheets[key]
    # A night kickoff can be listed on either local or UTC date. Require a
    # unique same-team score on the neighbouring day before accepting it.
    day=date.fromisoformat(key[0])
    nearby=[sheets[(d,*key[1:])] for offset in (-1,1)
            if (d:=(day+timedelta(days=offset)).isoformat(),*key[1:]) in sheets]
    return nearby[0] if len(nearby)==1 else None


def collect_stats(fixtures, sheets, roster):
    totals = defaultdict(Counter)
    roles = defaultdict(Counter)
    formations = Counter()
    sources = set()
    recorded = []
    covered = 0
    for match_id, key in fixtures:
        side = sheet_for(sheets,key)
        if not side:
            continue
        sources.add(side.source)
        if side.formation:
            formations[side.formation] += 1
        used = set()
        complete = side.complete
        for row in side.players:
            pid = resolve_card(row, roster)
            if not pid or pid in used:
                complete = False
                continue
            used.add(pid)
            stats = totals[pid]
            stats["apps"] += 1
            stats["starts"] += row.started
            stats["reds"] += row.reds
            if row.assists is not None:
                stats["assists"] += row.assists
                stats["assist_rows"] += 1
            if row.entry is not None and row.exit is not None and row.exit >= row.entry:
                stats["minutes"] += row.exit - row.entry
                stats["time_rows"] += 1
            if row.role:
                roles[pid][row.role] += 1
            recorded.append((match_id,pid,row,side.source))
        covered += complete
    return totals,roles,formations,sources,recorded,covered
