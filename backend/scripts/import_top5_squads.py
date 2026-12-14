"""Stage the 1990/91–2011/12 and 2026/27 top-flight squad supplement."""

import argparse
import json
import sqlite3
from collections import Counter, defaultdict
from contextlib import ExitStack
from difflib import SequenceMatcher
from pathlib import Path

from import_ucl_squads import (
    Catalog, UCL as UCL_DATABASE, archived_position, bdf_stats, club_aliases, dump, learn_identifiers,
    name_words, names_of, new_identity, person_key, person_record, refresh_counts, source_ids,
    stage_copy, tm_stats, unique, valid_birth, verify_catalog,
)
from domestic.profiles import LINE, POSITIONS, normalized
from enrich_cards import DATABASES
from top5_squad_evidence import (
    FS_ARCHIVE, club_rosters, find_reference, open_football, read_only, reference_profiles,
    role_list, supporting_record, year_coverage_stats,
)
from ucl_squad_ratings import ATTR_OFFSETS, ATTRIBUTES, UCL_BASE, rate_additions
from ucl_squad_sources import (
    BDF_EUROPE, LEAGUES, bdf_evidence, number, transfermarkt_profiles, transfermarkt_seasons,
)


LEAGUE_CODES = dict(ENG="premier-league", ESP="la-liga", ITA="serie-a", GER="bundesliga", FRA="ligue-1")
YEARS = {*range(1991, 2013), 2027}
SOURCE = "Top-five squad supplement"
SOURCE_ID = "top5_squads_1990_2026"
GROUP_DEFAULTS = {"DF": "CB", "MF": "CM", "FW": "ST"}
POSITION_FAMILIES = {"G": "GK", "D": "DF", "M": "MF", "F": "FW"}
COUNTRY_ISO = dict(ENG="GB", ESP="ES", FRA="FR", GER="DE", ITA="IT")
CLUB_NAMES = {
    "ENG": {"newcastle": ("Newcastle United",), "leicester": ("Leicester City",)},
    "ESP": {
        "betis": ("Real Betis", "Real Betis Balompié"), "zaragoza": ("Real Zaragoza",),
        "sportingdegijon": ("Sporting Gijón",), "oviedo": ("Real Oviedo",),
        "celtadevigo": ("Celta Vigo",), "racingdesantander": ("Racing Santander",),
        "valladolid": ("Real Valladolid CF",), "mallorca": ("RCD Mallorca",),
        "deportivodelacoruna": ("Deportivo La Coruna", "Deportivo"), "espanol": ("Espanyol", "RCD Espanyol Barcelona"),
        "recreativodehuelva": ("Recreativo Huelva",), "osasuna": ("CA Osasuna",), "merida": ("CP Merida",),
        "lleida": ("UE Lleida",),
    },
    "FRA": {
        "olympiquelyonnais": ("Olympique Lyon",), "rennes": ("Stade Rennais FC",),
        "auxerre": ("AJ Auxerre",), "girondinsdebordeaux": ("FC Girondins Bordeaux", "Bordeaux"),
        "montpellier": ("Montpellier HSC",), "olympiquedemarseille": ("Olympique Marseille",),
        "lille": ("LOSC Lille", "OSC Lille"), "caen": ("SM Caen",), "nice": ("OGC Nice",),
        "guingamp": ("EA Guingamp",), "toulon": ("Sporting Toulon Var",), "troyes": ("ESTAC Troyes", "ATAC Troyes"),
        "chateauroux": ("LB Chateauroux",), "nimes": ("Nîmes Olympique", "Sporting Club Nîmois"),
        "angers": ("Angers SCO",), "brest": ("Stade Brestois", "Stade Brestois 29"),
    },
    "GER": {
        "bayernmunchen": ("Bayern Munich",), "hamburger": ("Hamburger SV", "Hamburg SV"),
        "stuttgart": ("VfB Stuttgart",), "werderbremen": ("SV Werder Bremen",),
        "bayerleverkusen": ("Bayer 04 Leverkusen",), "schalke04": ("FC Schalke 04",),
        "koln": ("1.FC Köln", "FC Cologne"), "kaiserslautern": ("1. FC Kaiserslautern",),
        "wolfsburg": ("VfL Wolfsburg",), "herthaberliner": ("Hertha BSC",),
        "bochum": ("VfL Bochum",), "freiburg": ("SC Freiburg",), "nurnberg": ("1. FC Nürnberg", "1.FC Nuremberg"),
        "1860munchen": ("TSV 1860 Munchen",), "karlsruher": ("Karlsruher SC",), "duisburg": ("MSV Duisburg",),
        "mainz05": ("1.FSV Mainz 05", "Mainz"), "hoffenheim": ("1899 Hoffenheim", "TSG 1899 Hoffenheim"),
        "stpauli": ("FC St. Pauli",), "wattenscheid": ("SG Wattenscheid 09",),
        "bayeruerdingen": ("Bayer 05 Uerdingen",), "uerdingen": ("Bayer 05 Uerdingen",),
        "augsburg": ("FC Augsburg",), "unterhaching": ("SpVgg Unterhaching",), "paderborn": ("SC Paderborn 07",),
        "unionberlin": ("1.FC Union Berlin",), "ulm": ("SSV Ulm 1846",), "elversberg": ("SV Elversberg",),
        "leipzig": ("RB Leipzig", "VfB Leipzig"), "vfbleipzig": ("VfB Leipzig",),
    },
}
GIVEN_NAMES = {
    "andy": "andrew", "bob": "robert", "bobby": "robert", "jim": "james", "jimmy": "james",
    "steve": "stephen", "steven": "stephen", "tony": "anthony", "mick": "michael",
    "mike": "michael", "dave": "david", "ned": "edward", "rick": "richard", "billy": "william",
    "bill": "william", "rob": "robert", "danny": "daniel", "chris": "christopher",
    "toni": "antonio", "patxi": "francisco", "javi": "javier",
    "nacho": "ignacio", "pepe": "jose", "quique": "enrique", "mikel": "miguel",
}
# Same-player checks for historical aliases with incomplete or conflicting archive metadata.
# The provider IDs are scoped to the competition that owns the existing card.
EUROPEAN_IDENTITIES = {
    ("bdfutbol", "95999"): "uefa:51475",   # Andrés Guglielminpietro / Guly, Bologna and UEFA
    ("bdfutbol", "432"): "uefa:55003",     # Cristian Leónel Díaz, 2001/02 Mallorca
    ("bdfutbol", "2041"): "uefa:54739",    # Miquel / Miki Garro, Mallorca
    ("bdfutbol", "94812"): "uefa:60771",   # Benjamin / Benjani Mwaruwari, UEFA Auxerre archive
    ("transfermarkt", "57808"): "uefa:105913",  # Ignacio / Nacho Insa, Valencia
}
ENGLISH_ROSTER_ALIASES = {
    "courtney-huw-fairclough__unk": "hist-p:72c7ba03fa0ea00421",
    "david-lloyd-wallace__unk": "hist-p:9855d40f1ae18a74f4",
    "zbigniew-kruszynski__unk": "hist-p:77267317d7d22633c1",
}
TM_SOURCE = "https://github.com/dcaribou/transfermarkt-datasets"


def roster_input(path):
    with read_only(path, immutable=True) as db:
        db.row_factory = sqlite3.Row
        verify_catalog(db, "attached top-five roster")
        return [dict(row) for row in db.execute("""
            SELECT s.end_year AS year,c.club_id,c.canonical_name AS club,c.bdf_club_id,c.tm_club_id,
                cs.league_id,p.player_id,p.canonical_name AS player,p.dob,p.nationality,
                p.tm_player_id,p.primary_position,p.primary_sub_position AS career_position,
                p.playable_positions AS career_roles,m.position_in_season,m.primary_sub_position,m.playable_positions,
                m.shirt_number,m.league_apps,m.league_starts,m.league_unused_bench,m.source_flags
            FROM squad_members m JOIN players p USING(player_id) JOIN club_seasons cs USING(club_season_id)
            JOIN clubs c USING(club_id) JOIN seasons s USING(season_id)
            WHERE (s.start_year BETWEEN 1990 AND 2011 AND s.end_year=s.start_year+1)
               OR (s.start_year=2026 AND s.end_year=2027)
            ORDER BY year,cs.league_id,c.club_id,m.league_apps DESC,p.player_id
        """)]


def map_clubs(rows, catalogs, provider_names):
    source = defaultdict(list)
    for row in rows:
        source[row["league_id"], row["year"], row["club_id"]].append(row)
    resolved = {}
    domestic_history, europe_history = defaultdict(set), defaultdict(set)
    for key, players in source.items():
        code, year, _ = key
        row = players[0]
        domestic = catalogs[LEAGUE_CODES[code]]
        ucl = catalogs["ucl"]
        labels = (row["club"], row["club_id"].replace("-", " "),
                  *CLUB_NAMES.get(code, {}).get(normalized(row["club"]), ()))
        ids = set().union(*(provider_names[year, normalized(label)] for label in labels))
        bdf_id = str(row["bdf_club_id"] or unique(ids) or "")
        team = domestic.club(year, labels, row["tm_club_id"], "DEU" if code == "GER" else code)
        euro = ucl.club(year, labels, row["tm_club_id"], code)
        if team:
            domestic_history[code, row["club_id"]].add(team)
        if euro:
            europe_history[code, row["club_id"]].add(euro)
        resolved[key] = team, euro, bdf_id

    for (code, year, club), players in source.items():
        key = code, year, club
        team, euro, bdf_id = resolved[key]
        domestic = catalogs[LEAGUE_CODES[code]]
        if not team:
            match = unique(domestic_history[code, club] & domestic.eligible[year])
            team = match or roster_vote(domestic, year, "DEU" if code == "GER" else code, players)
        if not euro:
            ucl = catalogs["ucl"]
            match = unique(europe_history[code, club] & ucl.eligible[year])
            euro = match or roster_vote(ucl, year, code, players)
        resolved[key] = team, euro, bdf_id
    return resolved


def roster_vote(catalog, year, country, players):
    national = [cid for cid in catalog.eligible[year] if catalog.teams[cid][1] == country]
    names = {person_key(row["player"]) for row in players if len(row["player"].split()) > 1}
    votes = Counter()
    for name in names:
        people = catalog.names[name]
        found = [team for team in national if people & catalog.rosters[year, team].keys()]
        if len(found) == 1:
            votes.update(found)
    ranked = votes.most_common(2)
    if ranked and ranked[0][1] >= 5 and (len(ranked) == 1 or ranked[0][1] >= 3 * ranked[1][1]):
        return ranked[0][0]
    return None


def indexed_bdf(records):
    index, careers = defaultdict(list), defaultdict(list)
    for (year, club), entries in records.items():
        for entry in entries:
            competition = entry["competition"]
            for name in {person_key(n) for n in entry["names"]}:
                index[year, club, competition, name].append(entry)
            if entry["role"] and entry["apps"]:
                careers[entry["id"]].append((year, entry["role"], entry["url"]))
    return index, careers


def provider_matches(index, year, club, competitions, names, apps=None, identity=None):
    entries = [entry for name in {person_key(n) for n in names} for competition in competitions
               for entry in index.get((year, club, competition, name), ()) if not identity or entry["id"] == identity]
    if len({entry["id"] for entry in entries}) > 1 and apps:
        entries = [entry for entry in entries if entry["apps"] == apps]
    if len({entry["id"] for entry in entries}) != 1:
        return []
    return list({(entry["url"], entry["id"]): entry for entry in entries}.values())


def role_evidence(row, member, domestic, european, careers, season_entries, known):
    direct = role_list(row["primary_sub_position"], row["playable_positions"])
    source = row["bdf_url"] or FS_ARCHIVE
    if direct:
        return direct, "verified_season_squad", source
    roles = {entry["role"] for entry in season_entries if entry["role"]}
    if len(roles) == 1:
        return [unique(roles)], "verified_season_squad", source
    for catalog, pid in ((domestic, known), (european, None)):
        prior = archived_position(catalog, member, row["year"], pid)
        if prior:
            positions, link = prior
            return positions, "recorded_career_role", link
    career = role_list(row["career_position"], row["career_roles"])
    if career:
        return career, "recorded_career_role", source
    nearby = [(role, link) for year, role, link in careers.get(member["ids"].get("bdfutbol"), ())
              if abs(year - row["year"]) <= 3]
    if len({entry[0] for entry in nearby}) == 1:
        return [nearby[0][0]], "recorded_career_role", nearby[0][1]
    profile_role = role_list(POSITIONS.get(normalized(member["profile"].get("sub_position", ""))), None)
    if profile_role:
        return profile_role, "recorded_career_role", member["profile"]["url"]
    group = member["input_group"]
    if group == "GK":
        return ["GK"], "verified_season_squad", source
    if group in GROUP_DEFAULTS:
        return [GROUP_DEFAULTS[group]], "modeled_position_group", source
    return None


def load_members(rows, clubs, bdf, footballsquads, profiles, nations, supplement):
    tm_names, tm_full = defaultdict(set), defaultdict(set)
    for identity, person in profiles.items():
        birth = valid_birth(person["date_of_birth"][:10])
        if not birth:
            continue
        for name in (person["name"], f'{person["first_name"]} {person["last_name"]}'):
            key = person_key(name)
            if not key:
                continue
            tm_names[key, birth].add(identity)
            tm_names[key, int(birth[:4])].add(identity)
            if len(name_words(name)) > 1:
                tm_full[key].add(identity)

    for row in rows:
        year, league, club = row["year"], row["league_id"], row["club_id"]
        team, euro, bdf_club = clubs[league, year, club]
        code = LEAGUE_CODES[league]
        entries = provider_matches(bdf, year, bdf_club, LEAGUES[code][2], [row["player"]], row["league_apps"])
        names = [row["player"], *(name for entry in entries for name in entry["names"])]
        labels = set().union(*(club_aliases(n) for n in (row["club"], *CLUB_NAMES.get(league, {}).get(normalized(row["club"]), ()))))
        identities = set().union(*(footballsquads.get((year, label, person_key(name)), set())
                                   for label in labels for name in names))
        births = {match[1] for match in identities if match[1]}
        original = valid_birth(row["dob"])
        if original and births and original not in births:
            yield row, None, entries, euro, code, team, bdf_club, "conflicting_birth_date"
            continue
        birth = original or unique(births)
        if len(births) > 1 and not original:
            yield row, None, entries, euro, code, team, bdf_club, "conflicting_birth_date"
            continue
        ids = {}
        independent = supporting_record(supplement, year, COUNTRY_ISO[league], labels, names, row["league_apps"],
                                        birth, str(row["tm_player_id"]) if row["tm_player_id"] else None)
        if independent:
            birth = birth or independent["birth"]
            if independent["tm"]:
                ids["transfermarkt"] = independent["tm"]
            if independent["qid"]:
                ids["wikidata"] = independent["qid"]
        if not birth and not row["tm_player_id"]:
            candidates = {pid for name in names for pid in tm_full[person_key(name)]
                          if 14 <= year - int(profiles[pid]["date_of_birth"][:4]) <= 44}
            # A common modern name alone is insufficient. Require an evidenced season age.
            if len(candidates) == 1 and any(entry["age"] for entry in entries):
                identity = unique(candidates)
                age = year - 1 - int(profiles[identity]["date_of_birth"][:4])
                if all(not entry["age"] or abs(entry["age"]-age) <= 1 for entry in entries):
                    ids["transfermarkt"] = identity
        aliases = {match[0] for match in identities}
        if independent:
            aliases.update(independent["names"])
        supplements = dict(aliases=sorted(aliases), birth=birth or "", ids=ids)
        member = person_record(row, entries, profiles, tm_names, {}, nations, supplements)
        row["bdf_url"] = next((entry["url"] for entry in entries), None)
        if not row["bdf_url"] and bdf_club and "bdfutbol" in row["source_flags"]:
            row["bdf_url"] = f"https://www.bdfutbol.com/en/t/t{year-1}-{str(year)[-2:]}{bdf_club}.html"
        if member:
            member["ids"].pop("ucl_squads", None)
            if next(iter(identities), None):
                country = unique({data[2] for data in identities if len(data[2]) == 3 and data[2].isupper()})
                group = unique({POSITION_FAMILIES.get(entry[3], entry[3]) for entry in identities})
                if country and member["country"] == "UNK":
                    member["country"] = country
                if member["input_group"] in {"UNK", "", None} and group:
                    member["input_group"] = group
            member["fs_evidence"] = bool(identities)
            member["provider_ages"] = {entry["age"] for entry in entries if entry["age"]}
            member["open_evidence"] = independent
            if member["input_group"] in {"UNK", "", None} and independent and independent["position"] in LINE.values():
                member["input_group"] = independent["position"]
        yield row, member, entries, euro, code, team, bdf_club, None if member else "conflicting_identity"


def load_european_index(path, ucl):
    matches = defaultdict(list)
    if not path:
        return matches
    with read_only(path, immutable=True) as db:
        db.row_factory = sqlite3.Row
        for row in db.execute("""
            SELECT s.end_year AS year,c.canonical_name AS club,c.country_code,c.tm_club_id,c.bdf_club_id,
                p.canonical_name AS name,p.dob,p.tm_player_id,m.ucl_apps,m.ucl_starts,m.ucl_unused_bench,m.source_flags
            FROM squad_members m JOIN players p USING(player_id) JOIN club_seasons cs USING(club_season_id)
            JOIN clubs c USING(club_id) JOIN seasons s USING(season_id)
            WHERE s.end_year BETWEEN 1991 AND 2012 OR s.end_year=2027
        """):
            year, club, source = row["year"], row["club"], row["source_flags"]
            nation = next((info[1] for info in LEAGUES.values() if info[0] == row["country_code"]), None)
            team = ucl.club(year, (club,), row["tm_club_id"], nation)
            if team and source == "transfermarkt_kaggle" and (row["ucl_apps"] or row["ucl_unused_bench"]):
                for identity in (person_key(row["name"]), row["tm_player_id"]):
                    if identity:
                        matches[year, team, str(identity)].append(row)
    return matches


def european_stats(row, member, club, entries, index, tally, limit):
    stats = bdf_stats(entries, limit) or tm_stats(tally, limit)
    if stats:
        # BDFutbol and Transfermarkt totals can include UEFA qualifying rounds.
        source = stats["url"]
        minutes = stats.get("minutes")
        if stats.get("unknown_minutes"):
            minutes = None
        return dict(apps=stats["apps"], starts=stats.get("starts"), minutes=minutes,
                    goals=stats.get("goals"), assists=stats.get("assists"), reds=stats.get("reds"),
                    url=source, apps_known=True)
    if tally and tally["bench"] and not tally["apps"]:
        return dict(apps=0, starts=0, minutes=0, goals=0, assists=0, reds=0, url=TM_SOURCE, apps_known=True)
    matched = {}
    for name in {*map(person_key, member["names"]), member["tm"]} - {None}:
        for candidate in index.get((row["year"], club, name), ()):
            same_tm = member["tm"] and str(candidate["tm_player_id"]) == member["tm"]
            same_birth = member["birth"] and candidate["dob"] == member["birth"]
            if same_tm or same_birth:
                matched[tuple(candidate)] = candidate
    verified = unique(list(matched.values()))
    if verified and 0 <= verified["ucl_apps"] <= limit:
        apps = verified["ucl_apps"]
        return dict(apps=apps, starts=min(apps, verified["ucl_starts"]), minutes=None if apps else 0,
                    goals=None, assists=None, reds=None, url=TM_SOURCE, apps_known=True)
    return None


def domestic_stats_with_supplement(stats, source, limit):
    if not source or not source["apps"] or source["apps"] > limit:
        return stats
    if not stats["apps_known"]:
        return {**stats, "apps": source["apps"], "goals": source["goals"], "assists": source["assists"],
                "url": source["url"], "apps_known": True}
    if source["apps"] != stats["apps"]:
        return stats
    extra = {key: source[key] for key in ("goals", "assists")
             if stats[key] is None and source[key] is not None and source[key] >= 0}
    return {**stats, **extra, "supplemental_stats_url": source["url"]} if extra else stats


def safe_identity(catalog, row, team, member):
    roster = catalog.rosters[row["year"], team]
    if catalog.code == "ucl":
        reviewed = {EUROPEAN_IDENTITIES[key] for key in member["ids"].items() if key in EUROPEAN_IDENTITIES}
        if len(reviewed) == 1 and unique(reviewed) in roster:
            return unique(reviewed), None
    if catalog.code == "premier-league":
        reviewed = ENGLISH_ROSTER_ALIASES.get(row["player_id"])
        if reviewed in roster:
            return reviewed, None
    verified = roster_identity(catalog, row, roster, member)
    if verified:
        return verified, None
    pid, blocker = catalog.resolve(member, roster, row["year"], team)
    if not blocker and pid:
        active = catalog.people[pid]
        known = source_ids(active)
        person_birth = valid_birth(active["date_of_birth"])
        if any(known.get(k, value) != value for k, value in member["ids"].items()):
            return None, "conflicting_identity"
        if person_birth and member["birth"] and person_birth != member["birth"]:
            return None, "conflicting_birth_date"
    return pid, blocker


def share_career_id(contexts):
    """Join adjacent records for the same supplied identity and club when they agree."""
    known = defaultdict(list)
    for row, member, _, _, _, _, _, _ in contexts:
        if member and (member["birth"] or member["ids"]):
            key = row["league_id"], row["club_id"], row["player_id"]
            known[key].append((row["year"], member["birth"], member["ids"], member["names"]))
    for row, member, _, _, _, _, _, _ in contexts:
        if not member:
            continue
        key = row["league_id"], row["club_id"], row["player_id"]
        peers = [(birth, ids, names) for year, birth, ids, names in known[key] if abs(year-row["year"]) <= 3]
        births = {birth for birth, _, _ in peers if birth}
        if len(births) > 1:
            continue
        member["birth"] = member["birth"] or unique(births)
        by_issuer = defaultdict(set)
        for _, ids, _ in peers:
            for kind, value in ids.items():
                by_issuer[kind].add(value)
        if all(len(values) == 1 for values in by_issuer.values()):
            for kind, values in by_issuer.items():
                member["ids"].setdefault(kind, unique(values))
            member["names"] = list(dict.fromkeys([*member["names"], *(name for _, _, names in peers for name in names)]))


def more_than_surname(left, right):
    if len(left) < 2 or len(right) < 2:
        return False
    shared = set(left) & set(right)
    if len(shared) >= 2 and (set(left) <= set(right) or set(right) <= set(left)):
        return True
    if left[-1] not in right[1:] and right[-1] not in left[1:]:
        return False
    first = [GIVEN_NAMES.get(words[0], words[0]) for words in (left, right)]
    return first[0] == first[1] or min(map(len, first)) >= 4 and SequenceMatcher(None, *first).ratio() >= .8


def roster_identity(catalog, row, roster, member):
    words = [name_words(name) for name in member["names"] if name_words(name)]
    matches = set()
    raw_group = member["input_group"]
    for pid, card in roster.items():
        person = catalog.people[pid]
        known = source_ids(person)
        birth = valid_birth(person["date_of_birth"])
        if any(known.get(key, value) != value for key, value in member["ids"].items()):
            continue
        if member["birth"] and birth and member["birth"] != birth:
            continue
        if card is not True and raw_group in LINE.values() and raw_group != "UNK":
            if (raw_group == "GK") != (card["position"] == "GK"):
                continue
        same_birth = bool(birth and member["birth"] == birth)
        same_id = any(known.get(k) == v for k, v in member["ids"].items())
        credible_apps = (catalog.code != "ucl" and card is not True and row["league_apps"] > 0
                         and card["appearances"] == row["league_apps"])
        same_starts = card is not True and row["league_starts"] > 0 and card["starts"] == row["league_starts"]
        correct_age = (birth and any(abs(age - (row["year"]-1-int(birth[:4]))) <= 1
                                    for age in member["provider_ages"]))
        if not (same_birth or same_id or credible_apps):
            continue
        similar = any(more_than_surname(a, b) for a in words for b in catalog.words[pid])
        nickname = same_birth and any(
            (len(a) == 1 and len(a[0]) >= 3 and a[0] in b) or
            (len(b) == 1 and len(b[0]) >= 3 and b[0] in a)
            for a in words for b in catalog.words[pid] if a and b)
        season_name_overlap = any(set(a) & set(b) for a in words for b in catalog.words[pid])
        same_season = same_birth and credible_apps and (same_starts or season_name_overlap)
        spelling = credible_apps and similar and not (birth and member["birth"])
        if nickname or same_season or spelling or similar and (same_birth or same_id or (credible_apps and (correct_age or same_starts))):
            matches.add(pid)
    return unique(matches)


def fill_positions(roles):
    extra = {"LB": "LWB", "RB": "RWB"}
    return list(dict.fromkeys([*roles, *(extra[role] for role in roles if role in extra)]))


def write_addition(catalog, row, team, player, member, position, stats, ref):
    year = row["year"]
    roles, basis, role_source = position
    roles = fill_positions(roles)
    group = LINE[roles[0]]
    shirt = number(row["shirt_number"])
    serial = year, team, player
    source = stats["url"]
    unknown_minutes = 0 if stats["minutes"] is not None else stats["apps"]
    proof = dict(source=SOURCE_ID, input_player_id=row["player_id"], input_club_id=row["club_id"],
                 input_source_flags=row["source_flags"], original_position=row["primary_sub_position"],
                 position_source=role_source, apps=stats["apps"], apps_known=stats["apps_known"],
                 starts=stats["starts"], minutes=stats["minutes"], goals=stats["goals"], assists=stats["assists"])
    if catalog.code != "ucl" and row["league_apps"] != stats["apps"]:
        proof["input_appearances"] = row["league_apps"]
    if stats.get("supplemental_stats_url"):
        proof["supplemental_stats_url"] = stats["supplemental_stats_url"]
    if ref:
        proof["reference_rating"] = {k: v for k, v in ref.items() if k != "attributes"}
    baseline = UCL_BASE if catalog.code == "ucl" else 80
    attrs = [max(12, min(99, baseline + offset)) for offset in ATTR_OFFSETS[group]]
    values = (*serial, group, basis, dump(roles), dump([shirt] if shirt and 1 <= shirt <= 99 else []),
              catalog.teams[team][0], dump(list(dict.fromkeys([source, role_source]))), stats["apps"],
              stats["starts"] or 0, stats["minutes"] or 0, unknown_minutes, stats["goals"] or 0, stats["assists"] or 0,
              stats["reds"] or 0, "[]", baseline, *attrs, "performance_estimate", SOURCE, year,
              f"{year-1}/{str(year)[-2:]}", member["names"][0], source, dump(proof), dump(ATTRIBUTES),
              "[]" if catalog.code == "ucl" else "{}")
    catalog.db.execute(f"INSERT INTO player_editions VALUES ({','.join('?' for _ in values)})", values)
    catalog.db.execute("INSERT INTO game_card_profiles VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (*serial, dump(roles), basis, role_source, "standard", baseline, 1, 86,
                        "top5_squad_performance_v1", dump(proof), 1))
    if catalog.code != "ucl":
        catalog.db.execute("INSERT INTO historical_player_evidence VALUES (?,?,?,?,?,?,?)",
                           (*serial, int(stats["goals"] is not None), int(stats["assists"] is not None),
                            int(stats["minutes"] is not None), int(stats["starts"] is not None)))
    catalog.rosters[year, team][player] = True
    return serial


def import_cards(rows, catalogs, caches, historical, europe_source, open_source, audit_path):
    print("Indexing season, player and match evidence", flush=True)
    bdf, labels = defaultdict(list), defaultdict(set)
    for cache in caches:
        seasons, names = bdf_evidence(cache, seasons=YEARS, include_embedded_ucl=True)
        for key, records in seasons.items():
            if key[0] in YEARS:
                bdf[key].extend(records)
        for key, identities in names.items():
            if key[0] in YEARS:
                labels[key].update(identities)
    clubs = map_clubs(rows, catalogs, labels)
    index, careers = indexed_bdf(bdf)
    del bdf
    fs = club_rosters(caches)
    profiles = transfermarkt_profiles()
    nations = {normalized(name): code for code, raw in catalogs["worldcup"].db.execute(
        "SELECT nationality_code,nationality_names FROM players WHERE nationality_code NOT IN ('','UNK','FIFA')"
    ) for name in json.loads(raw)}
    supplement = open_football(open_source)
    contexts = list(load_members(rows, clubs, index, fs, profiles, nations, supplement))
    share_career_id(contexts)
    del supplement
    del fs
    anchors = [(row, member, entries, euro, code if team else None, team, None)
               for row, member, entries, euro, code, team, _, _ in contexts if member]
    learn_identifiers(anchors, catalogs)
    verified_ids = defaultdict(set)
    for row, member, entries, _, code, club, _, _ in contexts:
        if not member or not club:
            continue
        catalog = catalogs[code]
        roster = catalog.rosters[row["year"], club]
        player = roster_identity(catalog, row, roster, member)
        if player:
            if not member["birth"]:
                member["birth"] = valid_birth(catalog.people[player]["date_of_birth"])
            member["names"] = list(dict.fromkeys([*member["names"], *names_of(catalog.people[player])]))
            for kind, value in member["ids"].items():
                verified_ids[code, kind, value].add(player)
    for (code, kind, value), ids in verified_ids.items():
        catalogs[code].identities[kind, value].update(ids)
    del anchors
    european = catalogs["ucl"]
    europe_index = load_european_index(europe_source, european)
    tm_clubs = {str(row["tm_club_id"] or team.removeprefix("tm:"))
                for row, _, _, euro, _, team, _, _ in contexts if euro and team and row["year"] == 2027}
    tm_records, _, _ = transfermarkt_seasons({(2027, tm) for tm in tm_clubs}, profiles) if tm_clubs else ({}, {}, {})
    snapshots = reference_profiles(historical)
    totals, audit, changes, references = defaultdict(Counter), [], defaultdict(set), defaultdict(dict)

    def record(code, row, status, player=None, position=None, stats=None):
        totals[code][status] += 1
        if status != "already_present":
            audit.append([code, row["year"], row["club"], row["player"], row["player_id"],
                          status, player, position, stats])

    played_goals = {}
    for code in LEAGUES:
        played_goals[code] = {(year, team): max(0, gf-scored)
            for year, team, gf, scored in catalogs[code].db.execute("""
                SELECT t.edition_year,t.team_id,t.goals_for,coalesce(sum(p.goals),0)
                FROM edition_teams t LEFT JOIN player_editions p USING(edition_year,team_id)
                WHERE t.edition_year BETWEEN 1991 AND 2012 OR t.edition_year=2027
                GROUP BY t.edition_year,t.team_id
            """)}

    print(f"Reconciling {len(contexts):,} squad records with existing catalogs", flush=True)
    for row, member, entries, euro, code, team, bdf_club, blocker in contexts:
        year = row["year"]
        domestic = catalogs[code]
        if not team:
            record(code, row, "unmatched_club_season")
        elif blocker:
            record(code, row, blocker)
        if not member:
            continue
        known = None
        domestic_stats = None
        if team:
            known, issue = safe_identity(domestic, row, team, member)
            limit = domestic.match_counts[year, team]
            if not issue and known in domestic.rosters[year, team]:
                record(code, row, "already_present", known)
            elif issue:
                record(code, row, issue)
            else:
                tm = str(row["tm_club_id"] or team.removeprefix("tm:"))
                tm_tally = tm_records.get((year, tm, member["tm"], LEAGUES[code][0]))
                match_stats = tm_stats(tm_tally, limit)
                if match_stats and match_stats["apps"] and not match_stats["unknown_minutes"]:
                    domestic_stats = {**match_stats, "apps_known": True}
                else:
                    domestic_stats = year_coverage_stats(row, entries, limit)
                domestic_stats = domestic_stats_with_supplement(domestic_stats, member["open_evidence"], limit)
                if not (domestic_stats["apps_known"] or entries or member["fs_evidence"] or
                        member["open_evidence"] or
                        ("footballsquads" in row["source_flags"] and member["birth"])):
                    record(code, row, "insufficient_squad_evidence")
                    domestic_stats = None
        europe = None
        euro_player = None
        if euro:
            euro_player, issue = safe_identity(european, row, euro, member)
            if not issue and euro_player not in european.rosters[year, euro]:
                evidence = provider_matches(index, year, bdf_club, BDF_EUROPE, member["names"],
                                            identity=member["ids"].get("bdfutbol"))
                tm = str(row["tm_club_id"] or (team or "").removeprefix("tm:"))
                europe = european_stats(row, member, euro, evidence, europe_index,
                                         tm_records.get((year, tm, member["tm"], "ucl")),
                                         european.match_counts[year, euro])
                if europe:
                    totals["ucl"]["verified_candidates"] += 1
        if not (domestic_stats or europe):
            continue
        position = role_evidence(row, member, domestic, european, careers, entries, known)
        if not position:
            if domestic_stats:
                record(code, row, "unknown_position", known)
            if europe:
                record("ucl", row, "unknown_position", euro_player)
            continue
        for candidate, club, player, stats in ((domestic, team, known, domestic_stats),
                                                (european, euro, euro_player, europe)):
            if not stats:
                continue
            if player and (year, club, player) in candidate.departed:
                record(candidate.code, row, "already_transferred", player)
                continue
            player = player or new_identity(candidate, member, prefix="top5-squad")
            if not player:
                record(candidate.code, row, "no_stable_identity")
                continue
            if player in candidate.rosters[year, club]:
                record(candidate.code, row, "already_present", player)
                continue
            if candidate.code != "ucl":
                remaining = played_goals[code][year, club]
                if (stats.get("goals") or 0) > remaining:
                    stats = {**stats, "goals": None}
                    totals[code]["goal_total_conflicts"] += 1
                played_goals[code][year, club] -= stats.get("goals") or 0
            reference = find_reference(snapshots, (*member["names"], *names_of(candidate.people[player])),
                                       member["birth"] or candidate.people[player]["date_of_birth"], year)
            key = write_addition(candidate, row, club, player, member, position, stats, reference)
            references[candidate.code][key] = reference
            if reference:
                totals[candidate.code]["referenced_ratings"] += 1
            changes[candidate.code].add((year, club))
            record(candidate.code, row, "added", player, position,
                   dict(team=club, **stats))

    for code, catalog in catalogs.items():
        if code == "worldcup":
            continue
        refresh_counts(catalog, changes[code])
        rate_additions(catalog.db, code, SOURCE, references[code])
        verify_catalog(catalog.db, code)
        catalog.db.commit()
        print(code, dict(totals[code]), flush=True)
    audit_path.write_text(dump({"input_rows": len(rows), "totals": totals, "details": audit}) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--cache", action="append", required=True, type=Path)
    parser.add_argument("--historical-ratings", type=Path)
    parser.add_argument("--ucl-source", type=Path)
    parser.add_argument("--open-football", type=Path, help="Extracted OpenFootballBase evidence tables")
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    rows = roster_input(args.source)
    with ExitStack() as stack:
        catalogs = {}
        for code in ("worldcup", "ucl", *LEAGUES):
            file = UCL_DATABASE if code == "ucl" else "WorldCup_Player_Dataset.sqlite" if code == "worldcup" else f"{code}.sqlite"
            original = DATABASES / file
            if code == "worldcup":
                db = stack.enter_context(read_only(original))
            else:
                dest = args.out / file
                stage_copy(original, dest)
                db = sqlite3.connect(dest)
                stack.callback(db.close)
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            catalogs[code] = Catalog(db, code)
        import_cards(rows, catalogs, args.cache, args.historical_ratings, args.ucl_source, args.open_football,
                     args.out / "import-audit.json")


if __name__ == "__main__":
    main()
