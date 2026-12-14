"""Stage evidence-backed UCL and domestic squad additions without rewriting match histories."""

import argparse
import json
import re
import shutil
import sqlite3
import subprocess
import sys
import unicodedata
from collections import Counter, defaultdict
from contextlib import ExitStack
from difflib import SequenceMatcher
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "domestic"))

from extend_history import club_key
from domestic.profiles import LINE, normalized
from enrich_cards import DATABASES, BOUNDS, CARD_FLOORS
from ucl_squad_ratings import ATTRIBUTES, ATTR_OFFSETS, SOURCE, UCL_BASE, rate_additions, rate_supplements
from ucl_squad_sources import (
    BDF_EUROPE, LEAGUES, bdf_evidence, footballsquads_evidence, number, role,
    transfermarkt_profiles, transfermarkt_seasons,
)

UCL = "UCL_Player_Dataset.sqlite"
LEAGUE_COUNTRY = {code: nation for code, nation, _ in LEAGUES.values()}
# Short historical names can identify unrelated clubs, including two Rangers teams.
BDF_UCL_CLUBS = {
    "10145": "uefa:52662", "10035": "uefa:50066", "11032": "uefa:52712", "10667": "uefa:78063",
    "5005": "uefa:50097", "10097": "uefa:82818", "10275": "uefa:64126", "10223": "uefa:59890",
}
# Confirmed cross-provider identities for abbreviated names and transliterations.
UCL_PLAYER_IDS = {
    "200612": ("uefa:250051297", "1991-08-22"),  # Pol Freixanet, BDFutbol 13759
    "760493": ("uefa:250156215", "2004-01-29"),  # Viktor Đukanović, FSCG 109309
}
CLUB_NAMES = {
    "sportingclubedeportugal": "sportingcp", "sportingdeportugal": "sportingcp",
    "sportinglisboa": "sportingcp", "inter": "intermilan", "internazionale": "intermilan",
    "psv": "psveindhoven", "steauabucuresti": "fcsb", "aek": "aekathens",
    "athlitikienosikonstantinoupoleos": "aekathens", "olympiakos": "olympiacos",
    "olympiakossyndesmosfilathlonpeiraios": "olympiacos", "dynamokyiv": "dynamokiev",
    "bayern": "bayernmunchen", "bayernmunich": "bayernmunchen", "ajaxamsterdam": "ajax",
    "redbullsalzburg": "salzburg", "fussballclubredbullsalzburg": "salzburg",
    "jeunessedesch": "jeunesseesch", "aofkzenitsanktpeterburg": "zenit",
    "pfkcskamoskva": "cskamoskva", "dynamoberlin": "berlinerfcdynamo", "gnkdinamozagreb": "dinamozagreb",
    "croatiazagreb": "dinamozagreb", "psg": "parissaintgermain", "associazionesportivaroma": "roma",
    "deportivodelacoruna": "deportivo", "olympiquemarseille": "marseille",
    "cskaseptemvriyskozname": "cskasofia", "olympiquelyon": "lyon", "ujpestidozsa": "ujpest",
    "redstarbelgrade": "crvenazvezda", "feyenoordrotterdam": "feyenoord",
    "besiktasjimnastikkulubu": "besiktas", "levskispartak": "levskisofia",
    "malmofotbollforening": "malmo", "skslaviaprague": "slaviapraha", "athleticbilbao": "athleticclub",
    "acspartaprague": "spartapraha", "celtadevigo": "celta", "austriavienna": "austriawien",
    "victoriadeguimaraes": "vitoriaguimaraes", "vitoriadeguimaraes": "vitoriaguimaraes",
    "fotballklubbenbodoglimt": "bodoglimt", "aiksolna": "aik", "apoelnicosia": "apoel",
    "grasshopper": "grasshoppers", "lillestrom": "lillestromsk", "dynamomoskva": "dynamomoscow",
}
TM_LINEUPS = "https://github.com/dcaribou/transfermarkt-datasets"
OUTSTANDING_REVIEW = {
    "no_detailed_position", "conflicting_identity", "possible_alias", "ambiguous_name",
    "ambiguous_identity", "ambiguous_career", "conflicting_birth_date", "no_stable_identity",
    "domestic_goal_conflict",
}
TRANSLITERATION = str.maketrans({"æ": "ae", "œ": "oe", "ø": "o", "ł": "l", "ð": "d", "þ": "th", "ı": "i"})
NAME_PARTICLES = {"da", "das", "de", "del", "della", "di", "do", "dos", "du", "la", "le", "van", "von"}


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def names_of(person):
    return (person["player_name"], *json.loads(person["aliases"]))


def unique(values):
    return next(iter(values)) if len(values) == 1 else None


def valid_birth(value):
    return value if value and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) else ""


def name_words(name):
    plain = unicodedata.normalize("NFKD", name.casefold().translate(TRANSLITERATION))
    plain = "".join(c for c in plain if not unicodedata.combining(c))
    return tuple(part for part in re.findall(r"[^\W_]+", plain) if part not in NAME_PARTICLES)


def person_key(name):
    return "".join(name_words(name))


def possible_alias(a, b):
    if not a or not b:
        return False
    shared = set(a) & set(b)
    if len(shared) >= 2 and len(shared) == min(len(a), len(b)):
        return True
    return (len(a) >= 2 and len(b) >= 2 and a[-1] == b[-1]
            and len(a[0]) >= 3 and len(b[0]) >= 3 and a[0][:3] == b[0][:3])


def similar_transliteration(a, b):
    return min(len(a), len(b)) >= 6 and SequenceMatcher(None, a, b).ratio() >= 0.8


def source_ids(person):
    ids = json.loads(person["source_ids"])
    for prefix, source in (("tm:", "transfermarkt"), ("bdfutbol:", "bdfutbol")):
        if person["player_id"].startswith(prefix):
            ids.setdefault(source, person["player_id"].removeprefix(prefix))
    return {key: str(value) for key, value in ids.items() if value}


def club_aliases(name):
    result = set()
    for key in (normalized(name), club_key(name)):
        if key:
            result.add(CLUB_NAMES.get(key, key))
    return result


class Catalog:
    def __init__(self, db, code):
        self.db, self.code = db, code
        self.people = {}
        self.identities, self.born, self.names = defaultdict(set), defaultdict(set), defaultdict(set)
        self.words = {}
        for player in db.execute("SELECT * FROM players"):
            self.index_player(dict(player))
        if code == "ucl":
            for source, (pid, birth) in UCL_PLAYER_IDS.items():
                if self.people.get(pid, {}).get("date_of_birth") == birth:
                    self.identities["transfermarkt", source].add(pid)
        self.teams = {}
        self.eligible = defaultdict(set)
        self.team_names = defaultdict(set)
        self.rosters = defaultdict(dict)
        self.history = defaultdict(list)
        self.departed = set()
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='draft_roster_departures'").fetchone():
            self.departed = {tuple(row) for row in db.execute("SELECT edition_year,team_id,player_id FROM draft_roster_departures")}
        if code != "worldcup":
            for row in db.execute("SELECT team_id,team_name,country_code,aliases FROM teams"):
                self.teams[row["team_id"]] = (row["team_name"], row["country_code"])
                for name in (row["team_name"], *json.loads(row["aliases"])):
                    for alias in club_aliases(name):
                        self.team_names[alias].add(row["team_id"])
            query = """SELECT edition_year,team_id,played_matches FROM edition_teams
                       WHERE played_matches>0"""
            for year, team_id, _ in db.execute(query):
                self.eligible[year].add(team_id)
            self.match_counts = {(r[0], r[1]): r[2] for r in db.execute(query)}

        for row in db.execute("""
            SELECT e.edition_year,e.team_id,e.player_id,e.position,e.position_source,e.detailed_positions,
                   e.appearances,e.starts,e.ovr,e.goals,e.roster_sources,p.positions,p.position_basis,p.position_evidence,
                   p.game_ovr,p.tier,p.tier_min,p.tier_max,p.rating_provisional
            FROM player_editions e LEFT JOIN game_card_profiles p USING(edition_year,team_id,player_id)
        """):
            self.rosters[row["edition_year"], row["team_id"]][row["player_id"]] = row
            self.history[row["player_id"]].append(row)

    def index_player(self, player):
        pid, birth = player["player_id"], valid_birth(player["date_of_birth"])
        self.people[pid] = player
        self.words[pid] = tuple(name_words(name) for name in names_of(player))
        for kind, value in source_ids(player).items():
            if kind in {"transfermarkt", "bdfutbol", "wikidata", "ucl_squads"}:
                self.identities[kind, value].add(pid)
        for name in map(person_key, names_of(player)):
            if not name:
                continue
            self.names[name].add(pid)
            if birth:
                self.born[name, birth].add(pid)

    def club(self, year, names, tm_id, country):
        teams = self.eligible[year]
        if tm_id and f"tm:{tm_id}" in teams:
            return f"tm:{tm_id}"
        for name in names:
            matches = set().union(*(self.team_names[k] for k in club_aliases(name))) & teams
            if country:
                matches = {cid for cid in matches if self.teams[cid][1] == country}
            if len(matches) == 1:
                return next(iter(matches))
        return None

    def resolve(self, member, roster, year, team, reviewed_id=None):
        names = {person_key(name) for name in member["names"] if name}
        birth = member["birth"]
        ids = set().union(*(self.identities[kind, value] for kind, value in member["ids"].items()))
        dated = set().union(*(self.born[name, birth] for name in names)) if birth else set()
        exact_team = set().union(*(self.names[name] for name in names)) & roster.keys()
        local = exact_team & (ids | dated)
        if not local:
            local = {pid for pid in exact_team if not birth or not valid_birth(self.people[pid]["date_of_birth"])
                     or self.people[pid]["date_of_birth"] == birth}
        if len(local) > 1 or (exact_team and not local and not ids & roster.keys()):
            return None, "ambiguous_name"
        if local:
            return unique(local), None
        if ids & roster.keys():
            return (unique(ids & roster.keys()), None) if len(ids & roster.keys()) == 1 else (None, "ambiguous_identity")
        if birth:
            transliterations = self.transliterated_peers(names, birth, roster)
            if transliterations:
                return (unique(transliterations), None) if len(transliterations) == 1 else (None, "ambiguous_name")

        # Flag spelling and middle-name variants before accepting an ID from a
        # different season. That ID may itself come from an older duplicate.
        words = [name_words(name) for name in member["names"]]
        if any(possible_alias(a, b) for pid in roster for a in words for b in self.words[pid]):
            return None, "possible_alias"
        # Reuse the reviewed catalog identity across seasons only when its
        # verified birth date or source ID confirms the same person.
        if reviewed_id in self.people:
            person = self.people[reviewed_id]
            same_birth = birth and valid_birth(person["date_of_birth"]) == birth
            stable_ids = source_ids(person)
            same_source = any(stable_ids.get(k) == v for k, v in member["ids"].items())
            known_name = bool(names & set(map(person_key, names_of(person))))
            if (known_name or reviewed_id in ids | dated) and (same_birth or same_source):
                return self.check_roster_aliases(reviewed_id, roster)
        if len(ids | dated) > 1:
            return None, "conflicting_identity"
        if ids or dated:
            pid = unique(ids | dated)
            return self.check_roster_aliases(pid, roster)

        # Same club and neighbouring editions can identify an undated historical
        # player. An exact name here still requires a name used by just one person.
        close = set()
        if not birth:
            for name in names:
                if len(name) < 5 or len(self.names[name]) != 1:
                    continue
                pid = unique(self.names[name])
                if any(row["team_id"] == team and abs(row["edition_year"] - year) <= 2
                       for row in self.history[pid]):
                    close.add(pid)
        if len(close) > 1:
            return None, "ambiguous_career"
        if close:
            return self.check_roster_aliases(unique(close), roster)

        return None, None

    def check_roster_aliases(self, pid, roster):
        if pid in roster:
            return pid, None
        person_names = {person_key(n) for n in names_of(self.people[pid])}
        peers = set().union(*(self.names[name] for name in person_names)) & roster.keys()
        dob = valid_birth(self.people[pid]["date_of_birth"])
        same_date = {peer for peer in peers if dob and self.people[peer]["date_of_birth"] == dob}
        if dob and not same_date:
            same_date = self.transliterated_peers(person_names, dob, roster)
        if len(same_date) == 1:
            return unique(same_date), None
        if peers or any(possible_alias(a, b) for peer in roster for a in self.words[pid] for b in self.words[peer]):
            return None, "possible_alias"
        return pid, None

    def transliterated_peers(self, names, date, roster):
        return {pid for pid in roster if self.people[pid]["date_of_birth"] == date
                and any(similar_transliteration(n, person_key(peer))
                        for n in names for peer in names_of(self.people[pid]))}


def read_rows(source):
    with sqlite3.connect(source.as_uri() + "?mode=ro&immutable=1", uri=True) as db:
        db.row_factory = sqlite3.Row
        if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("The attached roster database failed its integrity check.")
        return [dict(row) for row in db.execute("""
            SELECT s.end_year year, c.club_id, c.canonical_name club, c.country_code, c.tm_club_id, c.bdf_club_id,
                   p.player_id, p.canonical_name player, p.dob, p.nationality,
                   p.primary_position, p.tm_player_id, m.position_in_season,m.shirt_number,
                   m.ucl_apps,m.ucl_starts,m.ucl_unused_bench,m.source_flags
            FROM squad_members m JOIN players p USING(player_id) JOIN club_seasons cs USING(club_season_id)
            JOIN clubs c USING(club_id) JOIN seasons s USING(season_id)
            ORDER BY s.end_year,c.club_id,p.player_id
        """)]


def tm_club(value, target):
    if value:
        return str(value)
    return target.removeprefix("tm:") if target and target.startswith("tm:") else None


def archived_position(catalog, member, year, known_id=None):
    matches = set().union(*(catalog.identities[k, v] for k, v in member["ids"].items()))
    if member["birth"]:
        matches.update(set().union(*(catalog.born[person_key(name), member["birth"]] for name in member["names"])))
    if known_id:
        matches.add(known_id)
    pid = unique(matches)
    if not pid:
        return None
    options = []
    for row in catalog.history[pid]:
        distance = abs(row["edition_year"] - year)
        if distance > 3 or not row["positions"]:
            continue
        basis = row["position_basis"]
        if basis not in {"match_starting_roles", "verified_season_squad", "recorded_career_role",
                         "archive", "curated_history", "career_position", "archive_profile"}:
            continue
        if basis == "archive" and row["position_source"].startswith("modeled_"):
            continue
        roles = [item if item != "CF" else "ST" for item in json.loads(row["positions"])]
        roles = [item for item in roles if item in LINE]
        source = row["position_evidence"]
        if basis == "archive_profile" and (not source or source == "{}" or "position_group" in source):
            continue
        if basis in {"match_starting_roles", "recorded_career_role", "archive_profile"}:
            roles = roles[:1]
        if roles:
            options.append((distance, -row["appearances"], roles, source, row["edition_year"]))
    if not options:
        return None
    _, _, roles, source, observed_year = min(options)
    return roles, f"FCa32 {catalog.code} {observed_year} position record ({source})"


def person_record(row, bdf, profiles, tm_names, fs, nations, reviewed):
    names = [row["player"], *reviewed.get("aliases", [])]
    for entry in bdf:
        names.extend(entry["names"])
    names = list(dict.fromkeys(names))
    birth = valid_birth(row["dob"]) or valid_birth(reviewed.get("birth"))
    fs_matches = set().union(*(fs.get((row["year"], normalized(row["club"]), normalized(n)), set()) for n in names))
    fs_person = unique(fs_matches)
    if not birth and fs_person:
        birth = fs_person[0]
    verified_ids = reviewed.get("ids", {})
    attached_tm = str(row["tm_player_id"]) if row["tm_player_id"] else None
    if attached_tm and verified_ids.get("transfermarkt", attached_tm) != attached_tm:
        return None
    tm = attached_tm or verified_ids.get("transfermarkt")
    if not tm and birth:
        tm = unique(set().union(*(tm_names[person_key(n), birth] for n in names)))
    if not tm and not birth:
        ages = {entry["age"] for entry in bdf if entry["age"]}
        possible = {tm_id for age in ages for name in names for offset in (-1, 0, 1)
                    for tm_id in tm_names[person_key(name), row["year"] - 1 - age + offset]}
        tm = unique(possible)
    profile = profiles.get(tm, {})
    profile_birth = valid_birth(profile.get("date_of_birth", "")[:10])
    if birth and profile_birth and birth != profile_birth:
        return None
    if not birth:
        birth = profile_birth
    if profile.get("name"):
        names.append(profile["name"])
    nationality = str(row["nationality"] or profile.get("country_of_citizenship") or "")
    country = next((entry["country"] for entry in bdf if entry["country"]), "")
    if fs_person and len(fs_person[1]) == 3 and fs_person[1].isupper():
        country = country or fs_person[1]
    if not country:
        country = nationality if len(nationality) == 3 and nationality.isupper() else nations.get(normalized(nationality), "UNK")
    ids = {**verified_ids, "ucl_squads": row["player_id"]}
    bdf_id = unique({entry["id"] for entry in bdf})
    if bdf_id:
        if verified_ids.get("bdfutbol", bdf_id) != bdf_id:
            return None
        ids["bdfutbol"] = bdf_id
    if tm:
        ids["transfermarkt"] = tm
    return {"names": names, "birth": birth, "nationality": nationality, "country": country,
            "input_group": row["position_in_season"] if row["position_in_season"] != "UNK" else row["primary_position"],
            "ids": ids, "tm": tm, "profile": profile}


def select_roles(member, key, stats_key, bdf, archive_roles, positions, references, reviewed):
    if reviewed.get("roles") and "basis" not in reviewed:
        return reviewed["roles"], "verified_season_squad", reviewed["source"]
    observed = positions.get(key, Counter()) + positions.get(stats_key, Counter()) if key != stats_key else positions.get(key, Counter())
    if observed:
        ranked = observed.most_common()
        keeper = ranked[0][0] == "GK"
        source_roles = [r for r, _ in ranked if (r == "GK") == keeper]
        links = list(dict.fromkeys(references.get((k, r), TM_LINEUPS) for r in source_roles
                                    for k in dict.fromkeys((key, stats_key)) if r in positions.get(k, {})))
        roles = list(dict.fromkeys("ST" if r == "CF" else r for r in source_roles))
        return roles, "match_starting_roles", " · ".join(links)
    if reviewed.get("roles"):
        return reviewed["roles"], reviewed.get("basis", "verified_season_squad"), reviewed["source"]
    roles = list(dict.fromkeys(entry["role"] for entry in bdf if entry["role"]
                              and keeper_compatible(entry["role"], member["input_group"])))
    if roles:
        return roles, "verified_season_squad", " · ".join(dict.fromkeys(entry["url"] for entry in bdf if entry["role"]))
    if archive_roles and keeper_compatible(archive_roles[0][0], member["input_group"]):
        return archive_roles[0], "recorded_career_role", archive_roles[1]
    career_role = role(member["profile"].get("sub_position", ""))
    if career_role and keeper_compatible(career_role, member["input_group"]):
        career_role = "ST" if career_role == "CF" else career_role
        return [career_role], "recorded_career_role", member["profile"]["url"]
    return None


def keeper_compatible(detailed, broad):
    return broad not in {"GK", "DF", "MF", "FW"} or (detailed == "GK") == (broad == "GK")


def bdf_stats(entries, matches):
    credible = [entry for entry in entries if entry["apps"] is not None and 0 <= entry["apps"] <= matches
                and 0 <= (entry["starts"] or 0) <= entry["apps"]
                and 0 <= (entry["minutes"] or 0) <= 130 * entry["apps"]]
    if not credible:
        return None
    most = max(credible, key=lambda entry: (entry["apps"], entry["minutes"] or 0))
    return {**most, "assists": None, "goals": most["goals"] if (most["goals"] or 0) >= 0 else None,
            "unknown_minutes": 0 if most["minutes"] is not None else most["apps"]}


def tm_stats(tally, matches):
    if not tally or tally["apps"] > matches:
        return None
    apps = tally["apps"]
    return {"apps": apps, "starts": tally["starts"] if tally["known_starts"] == apps else None,
            "minutes": tally["minutes"] if tally["minutes_records"] else None,
            "goals": tally["goals"] if tally["goals_records"] == apps else None,
            "assists": tally["assists"] if tally["assists_records"] == apps else None,
            "reds": tally["reds"] if tally["reds_records"] == apps else None,
            "unknown_minutes": apps - tally["minutes_records"], "url": TM_LINEUPS}


def choose_stats(bdf, tm, matches):
    known = [s for s in (bdf_stats(bdf, matches), tm_stats(tm, matches)) if s is not None]
    return max(known, key=lambda s: (s["apps"], -s["unknown_minutes"], s["starts"] is not None), default=None)


def new_identity(catalog, member, prefix="ucl-squad"):
    ids = member["ids"]
    if member["tm"]:
        pid = "tm:" + member["tm"]
    elif ids.get("bdfutbol"):
        pid = "bdfutbol:" + ids["bdfutbol"]
    elif re.fullmatch(r"Q[0-9]+", ids.get("wikidata", "")):
        pid = "wd:" + ids["wikidata"]
    elif member["birth"]:
        token = sha256(f'{member["birth"]}|{normalized(member["names"][0])}'.encode()).hexdigest()[:18]
        pid = f"{prefix}:{token}"
    else:
        return None
    if pid in catalog.people:
        return pid
    player = {
        "player_id": pid, "player_name": member["names"][0], "date_of_birth": member["birth"] or "unknown",
        "nationality_code": member["country"], "nationality_names": dump([member["nationality"]] if member["nationality"] else []),
        "aliases": dump(sorted(set(member["names"]) - {member["names"][0]})), "source_ids": dump(ids),
        "chemistry": "[]" if catalog.code == "ucl" else "{}",
    }
    catalog.db.execute(f"INSERT INTO players ({','.join(player)}) VALUES ({','.join('?' for _ in player)})",
                       tuple(player.values()))
    catalog.index_player(player)
    return pid


def write_card(catalog, year, team, pid, member, position, stats, shirt, row):
    db = catalog.db
    roles, basis, role_source = position
    group = LINE[roles[0]]
    lineup_source = stats.get("url") or role_source
    roster_sources = [lineup_source]
    proof = {"source": "ucl_squads_1970_2026",
             "input_player_id": member["ids"]["ucl_squads"], "input_club_id": row["club_id"],
             "input_source_flags": row["source_flags"], "position_source": role_source,
             "apps": stats["apps"], "starts": stats.get("starts"), "minutes": stats.get("minutes"),
             "goals": stats.get("goals"), "assists": stats.get("assists")}
    serial = (year, team, pid)
    existing = catalog.rosters[year, team].get(pid)
    if existing is not None:
        db.execute("""UPDATE player_editions SET position=?,position_source=?,detailed_positions=?
                      WHERE edition_year=? AND team_id=? AND player_id=?""", (group, basis, dump(roles), *serial))
        overall = min(86, existing["ovr"])
    else:
        # The competition model rates the new card once the season cohort is complete.
        overall = UCL_BASE if catalog.code == "ucl" else 71
        attributes = [max(12, min(99, overall + delta)) for delta in ATTR_OFFSETS[group]]
        goals = max(0, stats.get("goals") or 0)
        if catalog.code != "ucl":
            catalog.goals_remaining[year, team] -= goals
        values = (*serial, group, basis, dump(roles), dump(shirt), catalog.teams[team][0], dump(roster_sources),
             stats["apps"], stats.get("starts") or 0, stats.get("minutes") or 0, stats["unknown_minutes"],
             goals, stats.get("assists") or 0, stats.get("reds") or 0, "[]", overall, *attributes,
             "performance_estimate", SOURCE, 0, "", member["names"][0],
             lineup_source, dump(proof), dump(ATTRIBUTES), "[]" if catalog.code == "ucl" else "{}")
        db.execute(f"INSERT INTO player_editions VALUES ({','.join('?' for _ in values)})", values)
        if catalog.code != "ucl":
            db.execute("INSERT INTO historical_player_evidence VALUES (?,?,?,?,?,?,?)",
                       (*serial, int(proof["goals"] is not None), int(stats.get("assists") is not None),
                        int(stats.get("minutes") is not None and stats["unknown_minutes"] == 0),
                        int(stats.get("starts") is not None)))

    tier = "standard"
    low, high = BOUNDS[tier]
    if existing is not None and catalog.code == "ucl":
        historical = [row for row in catalog.history[pid] if row["game_ovr"] is not None]
        previous = min(historical, key=lambda r: (abs(r["edition_year"] - year), -r["appearances"]), default=None)
        if previous and previous["tier"] != "standard":
            tier = previous["tier"]
            low = min(previous["game_ovr"], CARD_FLOORS[tier])
            high = min(previous["tier_max"], 97)
            overall = min(high, max(low, overall))
    db.execute("""INSERT INTO game_card_profiles VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
                  ON CONFLICT(edition_year,team_id,player_id) DO UPDATE SET
                  positions=excluded.positions,position_basis=excluded.position_basis,
                  position_evidence=excluded.position_evidence""",
               (*serial, dump(roles), basis, role_source, tier, overall, low, high,
                "provisional_squad_supplement", lineup_source, 1))
    catalog.rosters[year, team][pid] = True


def was_verified(bdf, tally, stats):
    return bool(tally and tally["bench"]) or bool(stats and stats["apps"]) or any(entry["apps"] == 0 for entry in bdf)


def refresh_counts(catalog, changes):
    db = catalog.db
    for year, team in changes:
        if catalog.code == "ucl":
            db.execute("""UPDATE edition_teams SET
                squad_players=(SELECT count(*) FROM player_editions WHERE edition_year=? AND team_id=?),
                players_with_appearance=(SELECT count(*) FROM player_editions WHERE edition_year=? AND team_id=? AND appearances>0)
                WHERE edition_year=? AND team_id=?""", (year, team, year, team, year, team))
        else:
            db.execute("""UPDATE edition_teams SET
                squad_players=(SELECT count(*) FROM player_editions WHERE edition_year=? AND team_id=?)
                WHERE edition_year=? AND team_id=?""", (year, team, year, team))
    if catalog.code != "ucl":
        for year in {year for year, _ in changes}:
            db.execute("""UPDATE historical_editions SET club_draft_count=(
                SELECT count(*) FROM game_draft_squads WHERE edition_year=? AND draft_cards>=11 AND goalkeepers>0)
                WHERE edition_year=?""", (year, year))


def build_targets(rows, catalogs, bdf_name):
    targets, tm_seasons = {}, set()
    club_ids = defaultdict(set)
    source_clubs = {}
    row_groups = defaultdict(list)
    for row in rows:
        year, club_id = row["year"], row["club_id"]
        row_groups[year, club_id].append(row)
        if (year, club_id) in targets:
            continue
        country = LEAGUE_COUNTRY.get(row["country_code"])
        labels = (row["club"], club_id.replace("-", " "))
        # League membership must exist in the same season as the European record.
        leagues = [(code, cid) for code, (_, nation, _) in LEAGUES.items()
                   if not country or nation == country
                   if (cid := catalogs[code].club(year, labels, row["tm_club_id"], nation))]
        league = leagues[0] if len(leagues) == 1 else (None, None)
        country = country or (LEAGUES[league[0]][1] if league[0] else None)
        ucl = catalogs["ucl"].club(year, labels, row["tm_club_id"], country)
        tm = tm_club(row["tm_club_id"], league[1])
        if tm:
            tm_seasons.add((year, tm))
        bdf = str(row["bdf_club_id"]) if row["bdf_club_id"] else unique(bdf_name.get((year, normalized(row["club"])), set()))
        if BDF_UCL_CLUBS.get(bdf) in catalogs["ucl"].eligible[year]:
            ucl = BDF_UCL_CLUBS[bdf]
        targets[year, club_id] = (ucl, *league, tm, bdf)
        ids = [("attachment", club_id)]
        ids.extend((kind, value) for kind, value in (("tm", tm), ("bdf", bdf)) if value)
        source_clubs[year, club_id] = ids
        if ucl:
            for identity in ids:
                club_ids[identity].add(ucl)

    ucl_catalog = catalogs["ucl"]
    for (year, club_id), target in targets.items():
        if target[0]:
            continue
        candidates = set().union(*(club_ids[ident] for ident in source_clubs[year, club_id]))
        if len(candidates) == 1 and unique(candidates) in ucl_catalog.eligible[year]:
            targets[year, club_id] = (unique(candidates), *target[1:])
        elif not candidates:
            roster_votes = Counter()
            source = row_groups[year, club_id]
            nation = LEAGUE_COUNTRY.get(source[0]["country_code"])
            season_teams = {t for t in ucl_catalog.eligible[year] if not nation or ucl_catalog.teams[t][1] == nation}
            # Many historical clubs changed names. Compare the European match
            # squads using distinct full player names unique to one club that year.
            for name in {person_key(r["player"]) for r in source if len(name_words(r["player"])) > 1}:
                people = ucl_catalog.names[name]
                found = {team for team in season_teams if people & ucl_catalog.rosters[year, team].keys()}
                if found and len(found) == 1:
                    roster_votes.update(found)
            ranked = roster_votes.most_common(2)
            if ranked and ranked[0][1] >= 6 and (len(ranked) == 1 or ranked[0][1] >= 3 * ranked[1][1]):
                targets[year, club_id] = (ranked[0][0], *target[1:])
    return targets, tm_seasons


def learn_identifiers(contexts, catalogs):
    """Link stable source IDs to existing people using exact club-season records."""
    proposals = defaultdict(set)
    for row, member, _, ucl, league, domestic, _ in contexts:
        exact = {person_key(n) for n in member["names"] if len(name_words(n)) > 1}
        if not exact:
            continue
        for code, team in (("ucl", ucl), (league, domestic)):
            if not code:
                continue
            catalog = catalogs[code]
            roster = catalog.rosters[row["year"], team]
            matches = set().union(*(catalog.names[name] for name in exact)) & roster.keys()
            if member["birth"]:
                matches = {pid for pid in matches if valid_birth(catalog.people[pid]["date_of_birth"]) in ("", member["birth"])}
            if len(matches) == 1:
                for kind, value in member["ids"].items():
                    proposals[code, kind, value].update(matches)
    for (code, kind, value), candidates in proposals.items():
        catalogs[code].identities[kind, value].update(candidates)


def stage_copy(original, dest):
    if dest.exists():
        raise FileExistsError(dest)
    if sys.platform == "darwin" and not original.with_name(original.name + "-wal").exists():
        copied = subprocess.run(["/bin/cp", "-c", str(original), str(dest)], capture_output=True)
        if copied.returncode == 0:
            return
    with sqlite3.connect(original.as_uri() + "?mode=ro", uri=True) as source, sqlite3.connect(dest) as dest_db:
        source.backup(dest_db)
    shutil.copystat(original, dest)


def verify_catalog(db, code):
    checks = [tuple(row) for row in db.execute("PRAGMA integrity_check")]
    if checks != [("ok",)] or db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError(f"Integrity checks failed on staged {code}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, nargs="?")
    parser.add_argument("--cache", type=Path, help="Read-only cache of the attachment's source pages")
    parser.add_argument("--out", type=Path, required=True, help="Directory for draft catalog copies and an audit")
    parser.add_argument("--ratings-only", action="store_true", help="Rerate the previously imported squad cards on staged copies")
    parser.add_argument("--campaign-ratings", action="store_true", help="Use the current 78–93 cup and 80–93 league scales for new cards")
    parser.add_argument("--roles", type=Path, default=DATABASES / "reference/ucl-squad-positions.json",
                        help="Reviewed position evidence keyed by attachment player ID and season")
    parser.add_argument("--review-audit", type=Path, help="Limit additions to unresolved entries in an earlier audit")
    args = parser.parse_args()
    if not args.ratings_only and (args.source is None or args.cache is None):
        parser.error("source and --cache are required for roster imports")
    args.out.mkdir(parents=True, exist_ok=True)
    if args.ratings_only:
        for code in ("ucl", *LEAGUES):
            name = UCL if code == "ucl" else code + ".sqlite"
            dest = args.out / name
            stage_copy(DATABASES / name, dest)
            with ExitStack() as stack:
                db = sqlite3.connect(dest)
                stack.callback(db.close)
                db.row_factory = sqlite3.Row
                db.execute("PRAGMA foreign_keys=ON")
                count = rate_supplements(db, code)
                verify_catalog(db, code)
                db.commit()
                print(f"{code}: rated {count:,} imported cards", flush=True)
        return
    overrides = {}
    if args.roles.is_file():
        for entry in json.loads(args.roles.read_text()):
            roles = entry.get("roles", [])
            if (any(r not in LINE or r == "CF" for r in roles) or (not roles and not entry.get("ids"))
                    or not entry["source"].startswith("https://")):
                raise ValueError("Invalid reviewed role entry")
            for year in entry["years"]:
                overrides[year, entry["player"], entry.get("club_id")] = entry
    review_targets = None
    if args.review_audit:
        review_targets = {tuple(entry[:3]) + (entry[4],) for entry in json.loads(args.review_audit.read_text())["details"]
                          if entry[5] in OUTSTANDING_REVIEW}
    rows = read_rows(args.source.resolve())
    print(f"Reading source evidence for {len(rows):,} input squad records", flush=True)
    bdf_rows, bdf_name = bdf_evidence(args.cache)
    fs = footballsquads_evidence(args.cache)
    profiles, tm_names = transfermarkt_profiles(), defaultdict(set)
    for tm_id, p in profiles.items():
        dob = valid_birth(p["date_of_birth"][:10])
        if dob:
            for name in (p["name"], f'{p["first_name"]} {p["last_name"]}'):
                if person_key(name):
                    tm_names[person_key(name), dob].add(tm_id)
                    tm_names[person_key(name), int(dob[:4])].add(tm_id)

    with ExitStack() as stack:
        catalogs = {}
        for code in ("ucl", *LEAGUES, "worldcup"):
            name = UCL if code == "ucl" else "WorldCup_Player_Dataset.sqlite" if code == "worldcup" else code + ".sqlite"
            original = DATABASES / name
            if code == "worldcup":
                db = sqlite3.connect(original.as_uri() + "?mode=ro", uri=True)
            else:
                dest = args.out / name
                stage_copy(original, dest)
                db = sqlite3.connect(dest)
            stack.callback(db.close)
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            catalog = Catalog(db, code)
            if code in LEAGUES:
                catalog.goals_remaining = {(year, team): max(0, gf - scored)
                    for year, team, gf, scored in db.execute("""SELECT t.edition_year,t.team_id,t.goals_for,coalesce(sum(p.goals),0)
                        FROM edition_teams t LEFT JOIN player_editions p USING(edition_year,team_id)
                        GROUP BY t.edition_year,t.team_id""")}
            catalogs[code] = catalog

        targets, tm_seasons = build_targets(rows, catalogs, bdf_name)
        eligible = sum(bool(target[0]) for target in targets.values())
        print(f"Matched {eligible:,} of {len(targets):,} European club-seasons", flush=True)
        print(f"Checking Transfermarkt starting lineups for {len(tm_seasons):,} club-seasons", flush=True)
        records, positions, references = transfermarkt_seasons(tm_seasons, profiles)
        nations = {normalized(name): row[0] for row in catalogs["worldcup"].db.execute(
            "SELECT nationality_code,nationality_names FROM players WHERE nationality_code NOT IN ('','UNK','FIFA')"
        ) for name in json.loads(row[1])}
        audit = defaultdict(Counter)
        detail = []
        changes = defaultdict(set)
        additions = defaultdict(set)
        bdf_index, bdf_career = {}, defaultdict(list)
        for key, entries in bdf_rows.items():
            matches = defaultdict(list)
            for entry in entries:
                for n in {normalized(n) for n in entry["names"]}:
                    matches[n].append(entry)
                if entry["role"] and entry["apps"]:
                    bdf_career[entry["id"]].append((key[0], entry["role"], entry["url"]))
            bdf_index[key] = matches
        contexts = []
        review_players = {entry[3] for entry in review_targets} if review_targets is not None else None
        for row in rows:
            if review_players is not None and row["player_id"] not in review_players:
                continue
            year, club_id = row["year"], row["club_id"]
            ucl_team, league, domestic_team, tm, bdf_id = targets[year, club_id]
            if not ucl_team:
                audit["ucl"]["unmatched_club_season"] += 1
                continue
            bdf = bdf_index.get((year, bdf_id), {}).get(normalized(row["player"]), [])
            if len({entry["id"] for entry in bdf}) > 1:
                bdf = []
            review = overrides.get((year, row["player_id"], club_id), overrides.get((year, row["player_id"], None), {}))
            member = person_record(row, bdf, profiles, tm_names, fs, nations, review)
            if not member:
                affected_codes = ["ucl"] if review_targets is None else [
                    code for code in ("ucl", league) if (code, year, row["club"], row["player_id"]) in review_targets
                ]
                for code in affected_codes:
                    audit[code]["conflicting_birth_date"] += 1
                    detail.append([code, year, row["club"], row["player"], row["player_id"], "conflicting_birth_date"])
                continue
            contexts.append((row, member, bdf, ucl_team, league, domestic_team, tm))

        learn_identifiers(contexts, catalogs)
        for row, member, bdf, ucl_team, league, domestic_team, tm in contexts:
            year = row["year"]
            bdf_ucl = [entry for entry in bdf if entry["competition"] in BDF_EUROPE]
            league_code = LEAGUES[league][0] if league else ""
            bdf_league = [entry for entry in bdf if league and entry["competition"] in LEAGUES[league][2]]
            ucl_key = (year, tm, member["tm"], "ucl")
            league_key = (year, tm, member["tm"], league_code)
            ucl_games = catalogs["ucl"].match_counts[year, ucl_team]
            ucl_stats = choose_stats(bdf_ucl, records.get(ucl_key), ucl_games)
            domestic_stats = (choose_stats(bdf_league, records.get(league_key), catalogs[league].match_counts[year, domestic_team])
                              if league else None)
            if not ucl_stats and 0 < row["ucl_apps"] <= ucl_games and "transfermarkt_kaggle" in row["source_flags"]:
                ucl_stats = {"apps": row["ucl_apps"], "starts": min(row["ucl_starts"], row["ucl_apps"]),
                             "unknown_minutes": row["ucl_apps"], "url": TM_LINEUPS}
            registered = was_verified(bdf_ucl, records.get(ucl_key), ucl_stats) or (
                row["ucl_unused_bench"] > 0 and row["source_flags"] == "transfermarkt_kaggle")
            domestic_ok = bool(domestic_stats and domestic_stats["apps"] > 0)
            candidates = [("ucl", ucl_team, ucl_stats, ucl_key, registered)]
            if league:
                candidates.append((league, domestic_team, domestic_stats, league_key, domestic_ok))

            for code, team, stats, key, verified in candidates:
                if review_targets is not None and (code, year, row["club"], row["player_id"]) not in review_targets:
                    continue
                catalog = catalogs[code]
                roster = catalog.rosters[year, team]
                review = overrides.get((year, row["player_id"], row["club_id"]), overrides.get((year, row["player_id"], None), {}))
                pid, blocker = catalog.resolve(member, roster, year, team, review.get("catalog_ids", {}).get(code))
                if pid in roster and (roster[pid] is True or roster[pid]["position"] in LINE.values()):
                    audit[code]["already_present"] += 1
                    if review_targets is not None:
                        detail.append([code, year, row["club"], row["player"], row["player_id"], "already_present", pid])
                    continue
                if blocker or not verified:
                    audit[code][blocker or "no_competition_roster_evidence"] += 1
                    if blocker or row["ucl_apps"] or row["ucl_unused_bench"]:
                        detail.append([code, year, row["club"], row["player"], row["player_id"], blocker or "no_competition_roster_evidence"])
                    continue
                if pid and (year, team, pid) in catalog.departed:
                    audit[code]["departed"] += 1
                    if review_targets is not None:
                        detail.append([code, year, row["club"], row["player"], row["player_id"], "departed", pid])
                    continue
                if code != "ucl" and max(0, stats.get("goals") or 0) > catalog.goals_remaining[year, team]:
                    audit[code]["domestic_goal_conflict"] += 1
                    detail.append([code, year, row["club"], row["player"], row["player_id"], "domestic_goal_conflict"])
                    continue
                historical = archived_position(catalog, member, year, pid)
                if not historical:
                    for other_code in dict.fromkeys(("ucl", league, "worldcup")):
                        if other_code and other_code != code:
                            historical = archived_position(catalogs[other_code], member, year)
                            if historical:
                                break
                if not historical:
                    career = bdf_career.get(member["ids"].get("bdfutbol"), ())
                    nearby = [(abs(y - year), role, link) for y, role, link in career if abs(y - year) <= 3]
                    if nearby:
                        closest = min(distance for distance, _, _ in nearby)
                        choices = [(role, link) for distance, role, link in nearby if distance == closest]
                        if len({role for role, _ in choices}) == 1:
                            historical = [choices[0][0]], choices[0][1]
                # Both same-club competition lineups are valid positional evidence.
                bdf_positions = [*(bdf_ucl if code == "ucl" else bdf_league),
                                 *(bdf_league if code == "ucl" else bdf_ucl)]
                position = select_roles(member, key, league_key if code == "ucl" else ucl_key,
                                        bdf_positions, historical, positions, references, review)
                if not position and row["position_in_season"] == "GK" and row["primary_position"] in ("GK", "UNK"):
                    position = ["GK"], "verified_season_squad", (stats or {}).get("url", TM_LINEUPS)
                if not position:
                    audit[code]["no_detailed_position"] += 1
                    detail.append([code, year, row["club"], row["player"], row["player_id"], "no_detailed_position"])
                    continue
                if not pid:
                    pid = new_identity(catalog, member)
                if not pid:
                    audit[code]["no_stable_identity"] += 1
                    detail.append([code, year, row["club"], row["player"], row["player_id"], "no_stable_identity"])
                    continue
                if pid in roster and (roster[pid] is True or roster[pid]["position"] in LINE.values()):
                    audit[code]["already_present"] += 1
                    if review_targets is not None:
                        detail.append([code, year, row["club"], row["player"], row["player_id"], "already_present", pid])
                    continue
                shirt = sorted({n for n in [number(row["shirt_number"]),
                                            *(entry["number"] for entry in (bdf_ucl if code == "ucl" else bdf_league))]
                                if n is not None and 1 <= n <= 99})
                existed = pid in roster
                write_card(catalog, year, team, pid, member, position,
                           stats or {"apps": 0, "unknown_minutes": 0}, shirt, row)
                if not existed:
                    additions[code].add((year, team, pid))
                changes[code].add((year, team))
                audit[code]["resolved_existing_role" if existed else "added"] += 1
                audit[code]["roles:" + position[1]] += 1
                detail.append([code, year, row["club"], row["player"], row["player_id"],
                               "resolved_existing_role" if existed else "added", pid, position[0], position[2]])

        for code, catalog in catalogs.items():
            if code == "worldcup":
                continue
            refresh_counts(catalog, changes[code])
            if additions[code]:
                if args.campaign_ratings:
                    rate_additions(catalog.db, code, SOURCE, dict.fromkeys(additions[code]))
                else:
                    rate_supplements(catalog.db, code, additions[code])
            verify_catalog(catalog.db, code)
            catalog.db.commit()
        for code, counts in audit.items():
            print(code, dict(counts), flush=True)
        (args.out / "import-audit.json").write_text(json.dumps(
            {"totals": audit, "details": detail, "unmatched_clubs": sorted(
                (year, club) for (year, club), target in targets.items() if not target[0]
            )}, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
