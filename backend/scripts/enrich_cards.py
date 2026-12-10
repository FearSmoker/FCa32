"""Build both playable-card profile tables from the bundled sources."""
import csv
import json
import re
import sqlite3
import unicodedata
from collections import defaultdict
from datetime import datetime
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
DATABASES = BACKEND / "db"
DOWNLOADS = DATABASES / "sources"
MESSI = "https://www.fifa.com/en/articles/lionel-messi-argentina-wins-golden-ball-award-best-player-fifa-world-cup-qatar-2022"
MESSI_ROLES = "https://www.uefa.com/news-media/news/0220-0e9b167587c2-9a1afcb18f2f-1000--in-focus-messi-s-changing-role/"
PELE = "https://www.fifa.com/en/articles/a-tribute-to-pele-brazil-santos-new-york-cosmos-legend-fifa-world-cup"
BRAZIL = "https://www.fifa.com/en/tournaments/mens/worldcup/articles/top-brazil-goalscorers-history"
UCL_SCORERS = "https://www.uefa.com/uefachampionsleague/news/0252-0cd2c6a4864d-6fcf927ecffc--neymar-messi-and-ronaldo-top-scoring-charts/"
RONALDO = "https://www.uefa.com/uefachampionsleague/news/02a7-2136b8f054ea-76a61b3f9d24-1000--cristiano-ronaldo-in-the-champions-league-records-stats-wh/"
MALDINI = "https://www.uefa.com/uefachampionsleague/news/01a5-0ea77f28e319-8666a1c99047-1000--two-decades-of-brilliance/"
RAMOS = "https://editorial.uefa.com/resources/02/56/86/48/2568648_DOWNLOAD.pdf#page=42"
RONALDINHO = "https://www.uefa.com/uefachampionsleague/news/01b5-0e10a5cf03fb-af9966fa957b-1000--2005-06-ronaldinho-delivers-for-barca/"
KAKA = "https://www.uefa.com/MultimediaFiles/Download/Publications/uefa/UEFAMedia/93/88/12/938812_DOWNLOAD.pdf#page=14"
BECKENBAUER = "https://inside.fifa.com/organisation/news/a-tribute-to-franz-beckenbauer-1945-2024"
MARADONA = "https://www.fifa.com/en/tournaments/mens/worldcup/articles/remembering-maradona-golden-moments-argentina-mexico-1986"
WC_HISTORY = "https://www.fifa.com/es/articles/todos-los-mundiales-de-la-historia-campeones-sedes-y-mejores-jugadores"
WC_SCORERS = "https://www.fifa.com/en/articles/fontaine-mbappe-ronaldo-and-more-every-world-cup-top-scorer"
WC_GLOVES = "https://www.fifa.com/fr/tournaments/mens/worldcup/articles/gants-or-coupe-du-monde"
EUROPEAN_FINALS = "https://www.uefa.com/MultimediaFiles/Download/competitions/Statistics/01/85/99/80/1859980_DOWNLOAD.pdf"
MADRID_1960 = "https://www.uefa.com/uefachampionsleague/news/0253-0d7b1dc17e3e-c896eaba1732-1000--1959-60-dazzling-madrid-crush-frankfurt/"
MILAN_1989 = "https://www.uefa.com/uefachampionsleague/news/0252-0cda61ca82aa-10643d9167f1-1000/"
MBAPPE_UCL = "https://www.uefa.com/news/0266-1199ef3658d5-145c6798f795-1000--mbappe-haaland-who-is-better/"
# Tier bounds are game design. The evidence describes the footballer and the era.
BOUNDS = {"standard": (1, 86), "hero": (87, 89), "legend": (90, 92),
          "ultra_legend": (93, 95), "god": (96, 99)}
CARD_FLOORS = {"hero": 85, "legend": 90, "ultra_legend": 90, "god": 90}
EDITION_FLOORS = {
    ("worldcup", "lionel messi"): 94,
    ("worldcup", "marquinhos"): 86,
    ("ucl", "marquinhos"): 89,
}
EDITION_OVERRIDES = {
    ("worldcup", "cristiano ronaldo"): {2006: 92, 2010: 91, 2014: 91, 2022: 90, 2026: 92},
    ("worldcup", "lionel messi"): {2006: 94, 2018: 95, 2026: 96},
    ("worldcup", "zinedine zidane"): {2002: 91},
    ("worldcup", "marquinhos"): {2018: 86, 2026: 89},
}
# Reviewed championship performances are pinned to player, club or country, and edition.
TITLE_RUN_RATINGS = {
    "worldcup/1962/wc:T-09/wc:P-75955": (94, "https://www.fifa.com/en/tournaments/mens/worldcup/articles/oldest-winning-players"),
    "worldcup/1974/wc:T-86/wc:P-60896": (92, "https://www.fifa.com/en/tournaments/mens/worldcup/articles/gunter-netzer-wolfgang-overath-west-germany-rivalry"),
    "worldcup/2002/wc:T-09/wc:P-74261": (94, "https://www.fifa.com/pt/news/articles/copa-2002-brasil-campeao-penta"),
    "worldcup/2014/wc:T-31/wc:P-27787": (94, "https://www.fifa.com/en/articles/watch-miroslav-klose-goals-record"),
    "ucl/1961/uefa:50147/uefa:85751": (92, "https://www.uefa.com/uefachampionsleague/news/0258-0e6a042cfa38-475e753cca44-1000--1960-61-eagles-soar-to-end-madrid-monopoly/"),
    "ucl/1976/uefa:50037/uefa:9674": (94, "https://www.uefa.com/uefachampionsleague/match/63332--bayern-munchen-vs-st-etienne/"),
    "ucl/1976/uefa:50037/uefa:9682": (97, "https://www.uefa.com/uefachampionsleague/news/0252-0cda61c4e92c-4a5416e93b00-1000--1975-76-roth-completes-bayern-hat-trick/"),
    "ucl/1995/uefa:50143/uefa:412": (95, "https://www.uefa.com/uefachampionsleague/news/0250-0e99a1320258-062bdd128088-1000--snap-shot-ajax-s-1995-champions-league-winners/"),
    "ucl/2002/uefa:50051/uefa:5678": (93, "https://www.uefa.com/newsfiles/461370.pdf#page=117"),
    "ucl/2005/uefa:7889/uefa:33860": (89, "https://www.uefa.com/uefachampionsleague/news/0253-0d045053cc3e-58573aba544d-1000--2005-liverpool-vs-milan-the-story-of-the-miracle-of-istanbul/"),
    "ucl/2006/uefa:50080/uefa:19587": (88, "https://www.uefa.com/uefachampionsleague/news/0245-0e98d9a21e9a-535a6472da2d-1000--bale-larsson-kluivert-the-champions-league-final-super-subs/"),
    "ucl/2007/uefa:50058/uefa:428": (98, "https://www.uefa.com/newsfiles/614019.pdf#page=73"),
    "ucl/2008/uefa:52682/uefa:14681": (94, "https://www.uefa.com/uefachampionsleague/news/0254-0d7bd506230e-59183c065910-1000--scholes-goal-sends-united-to-moscow/"),
    "ucl/2012/uefa:52914/uefa:31609": (92, "https://www.uefa.com/uefachampionsleague/news/025a-0e9f81caa5d1-1a8286386318-1000/"),
    "ucl/2012/uefa:52914/uefa:49029": (93, "https://www.uefa.com/uefachampionsleague/news/0250-0c50fb78a384-1434bbcadbcb-1000--shoot-out-win-ends-chelsea-s-long-wait-for-glory/"),
    "ucl/2020/uefa:50037/uefa:97923": (96, "https://www.uefa.com/news/0260-1033da956c7d-dcfbd2e1da5c-1000--where-the-final-was-won-and-lost/"),
    "ucl/2022/uefa:50051/uefa:74699": (97, "https://www.uefa.com/news/0274-14e4d0f0f820-0ebe4b5ae427-1000--madrid-rally-to-quell-chelsea-comeback/"),
}

HISTORICAL_IDENTITIES = {
    "lionel messi": "1987",
    "cristiano ronaldo": "1985",
    "pele": "1940",
    "diego maradona": "1960",
    "ronaldo": "1976",
    "johan cruyff": "1947",
    "michel platini": "1955",
    "franz beckenbauer": "1945",
    "alfredo di stefano": "1926",
    "zinedine zidane": "1972",
    "marco van basten": "1964-10-31",
    "ronaldinho": "1980-03-21",
    "kaka": "1982-04-22",
    "neymar": "1992",
    "garrincha": "1933",
    "ferenc puskas": "1927",
    "paolo maldini": "1968",
    "xavi": "1980",
    "andres iniesta": "1984",
    "sergio ramos": "1986",
    "roberto carlos": "1973",
    "cafu": "1970",
    "franco baresi": "1960",
    "thierry henry": "1977",
    "bobby moore": "1941",
    "romario": "1966",
    "zico": "1953",
    "eusebio": "1942-01-25",
    "gerd muller": "1945-11-03",
    "luka modric": "1985-09-09",
    "kylian mbappe": "1998-12-20",
    "oliver kahn": "1969-06-15",
    "gianluigi buffon": "1978-01-28",
    "luis suarez": "1987-01-24",
    "marquinhos": "1994-05-14",
    "didi": "1928",
}
# UEFA editions use the ending year. World Cup adjustments are edition-specific.
PEAKS = {
    "lionel messi": {"ucl": {2009: 96, 2011: 97, 2012: 97, 2015: 97, 2019: 97}, "worldcup": {2010: 97, 2014: 97, 2022: 97}},
    "cristiano ronaldo": {"ucl": {2008: 96, 2014: 97, 2016: 97, 2017: 97, 2018: 97}},
    "pele": {"worldcup": {1958: 98, 1970: 99}},
    "diego maradona": {"ucl": {1988: 97, 1991: 95}, "worldcup": {1982: 96, 1986: 99, 1990: 96}},
    "ronaldo": {"ucl": {1999: 97, 2003: 98}, "worldcup": {1998: 98, 2002: 99}},
    "johan cruyff": {"ucl": {1971: 97, 1972: 98, 1973: 98}, "worldcup": {1974: 98}},
    "michel platini": {"ucl": {1983: 97, 1985: 97}, "worldcup": {1982: 96, 1986: 96}},
    "marco van basten": {"ucl": {1989: 98, 1990: 97, 1993: 97}, "worldcup": {1990: 94}},
    "zinedine zidane": {"ucl": {1997: 96, 1998: 97, 2002: 98, 2003: 96},
                       "worldcup": {1998: 98, 2006: 98}},
    "franz beckenbauer": {"ucl": {1974: 98, 1975: 98, 1976: 99}, "worldcup": {1966: 97, 1970: 97, 1974: 99}},
    "ronaldinho": {"ucl": {2005: 97, 2006: 98}, "worldcup": {2002: 96, 2006: 95}},
    "kaka": {"ucl": {2007: 98}, "worldcup": {2006: 95}},
    "neymar": {"ucl": {2015: 97, 2017: 96, 2020: 97}, "worldcup": {2014: 96, 2018: 96, 2022: 95}},
    "sergio ramos": {"ucl": {2014: 93, 2017: 94, 2018: 94}, "worldcup": {2010: 92}},
    "paolo maldini": {"ucl": {1989: 96, 1994: 98, 2003: 97}, "worldcup": {1990: 96, 1994: 97}},
    "alfredo di stefano": {"ucl": {1957: 98, 1959: 98, 1960: 99}},
    "ferenc puskas": {"ucl": {1960: 98, 1962: 97}, "worldcup": {1954: 97}},
    "eusebio": {"ucl": {1962: 97, 1965: 98, 1968: 96}, "worldcup": {1966: 98}},
    "gerd muller": {"ucl": {1974: 98, 1975: 96, 1976: 97}, "worldcup": {1970: 98, 1974: 97}},
    "bobby charlton": {"ucl": {1968: 96}, "worldcup": {1966: 96}},
    "lothar matthaus": {"worldcup": {1990: 96}},
    "romario": {"ucl": {1990: 96, 1993: 97}, "worldcup": {1994: 98}},
    "garrincha": {"worldcup": {1958: 95, 1962: 98}},
    "oliver kahn": {"ucl": {2001: 97}, "worldcup": {2002: 98}},
    "gianluigi buffon": {"ucl": {2003: 97, 2017: 96}, "worldcup": {2006: 97}},
    "luka modric": {"ucl": {2017: 96, 2018: 97, 2022: 96}, "worldcup": {2018: 97, 2022: 95}},
    "kylian mbappe": {"ucl": {2017: 92, 2021: 96, 2024: 96, 2026: 97},
                     "worldcup": {2018: 95, 2022: 97, 2026: 97}},
    "luis suarez": {"ucl": {2015: 96, 2016: 97}, "worldcup": {2010: 95, 2014: 96, 2022: 91}},
}
PROFILE_LINKS = {
    "lionel messi": {"ucl": UCL_SCORERS, "worldcup": MESSI},
    "cristiano ronaldo": {
        "ucl": RONALDO,
        "worldcup": "https://www.fifa.com/en/articles/cristiano-ronaldo-portugal-goal-record",
    },
    "pele": {"worldcup": PELE}, "ronaldo": {"worldcup": BRAZIL},
    "neymar": {"ucl": UCL_SCORERS, "worldcup": BRAZIL}, "sergio ramos": {"ucl": RAMOS},
    "paolo maldini": {"ucl": MALDINI, "worldcup": MALDINI},
    "diego maradona": {"ucl": "https://www.uefa.com/news/0253-0d7bc9881aaf-ce043045587c-1000--when-milan-and-napoli-ruled-italy/",
                       "worldcup": MARADONA},
    "johan cruyff": {
        "ucl": "https://www.uefa.com/uefachampionsleague/news/001d-0e6a061e6948-a884b1c6a734-1000--1971-72-cruyff-double-keeps-ajax-in-command/",
        "worldcup": "https://www.fifa.com/en/archive/johan-cruyff",
    },
    "michel platini": {"ucl": "https://www.uefa.com/uefachampionsleague/match/63928/", "worldcup": WC_HISTORY},
    "marco van basten": {"ucl": MILAN_1989, "worldcup": "https://www.fifa.com/en/tournaments/mens/worldcup/italy1990"},
    "zinedine zidane": {"ucl": "https://www.uefa.com/uefachampionsleague/news/01e8-0e7502634b7d-f2f809914477-1000/",
                       "worldcup": "https://www.fifa.com/fr/tournaments/mens/worldcup/articles/cinq-matches-memorables-zinedine-zidane-coupe-du-monde"},
    "franz beckenbauer": {"ucl": BECKENBAUER, "worldcup": BECKENBAUER},
    "ronaldinho": {"ucl": RONALDINHO}, "kaka": {"ucl": KAKA},
    "alfredo di stefano": {"ucl": MADRID_1960}, "ferenc puskas": {
        "ucl": MADRID_1960, "worldcup": "https://www.fifa.com/en/tournaments/mens/worldcup/articles/hungary-most-goals-in-one-edition"},
    "eusebio": {"ucl": EUROPEAN_FINALS, "worldcup": WC_SCORERS},
    "gerd muller": {
        "ucl": "https://www.uefa.com/uefachampionsleague/news/0035-0e6a06cf32ec-449321a41353-1000--1973-74-muller-ends-bayern-wait/",
        "worldcup": WC_SCORERS,
    },
    "bobby charlton": {"ucl": "https://www.uefa.com/uefachampionsleague/news/0219-0e8c05b11d55-ede9f0220e99-1000/",
                       "worldcup": WC_HISTORY},
    "lothar matthaus": {"worldcup": WC_HISTORY}, "romario": {"ucl": EUROPEAN_FINALS, "worldcup": WC_HISTORY},
    "garrincha": {"worldcup": WC_HISTORY}, "oliver kahn": {"ucl": EUROPEAN_FINALS, "worldcup": WC_GLOVES},
    "gianluigi buffon": {"ucl": EUROPEAN_FINALS, "worldcup": WC_GLOVES},
    "luka modric": {"ucl": EUROPEAN_FINALS, "worldcup": "https://inside.fifa.com/news/modric-s-epic-year-in-numbers"},
    "kylian mbappe": {"ucl": MBAPPE_UCL, "worldcup": WC_SCORERS},
    "luis suarez": {
        "ucl": "https://www.uefa.com/uefachampionsleague/news/0234-0e95ea53e163-dea3e7de3c49-1000--value-for-money-suarez-the-real-deal-for-barca/",
        "worldcup": "https://www.fifa.com/es/tournaments/mens/worldcup/articles/luis-suarez-despedida-uruguay-fin-de-una-era",
    },
}
# A season-specific source supersedes the career or competition reference above.
EDITION_LINKS = {
    ("marco van basten", "ucl", 1993): "https://www.uefa.com/uefachampionsleague/match/6901--milan-vs-ifk-goteborg/",
    ("zinedine zidane", "worldcup", 2006): "https://inside.fifa.com/en/tournaments/mens/worldcup/2006germany/news/italy-conquer-the-world-as-germany-wins-friends",
    ("marquinhos", "worldcup", 2018): "https://img.fifa.com/image/upload/evdvpfdkueqrdlbbrrus.pdf#page=133",
    ("marquinhos", "worldcup", 2022): "https://www.fifa.com/en/articles/world-cup-2022-brazil-croatia-match-preview",
    ("marquinhos", "worldcup", 2026): "https://www.fifa.com/en/tournaments/mens/worldcup/2026/articles/final-tournament-standings",
    ("marquinhos", "ucl", 2025): "https://www.uefa.com/uefachampionsleague/news/02a5-20c02e59f219-15e92acdc717-1000/",
    ("marquinhos", "ucl", 2026): "https://www.uefa.com/newsfiles/UCL/2026/2047742_FR.pdf",
}
ROLE_MAP = {
    "GK": ["GK"], "GOALKEEPER": ["GK"], "CB": ["CB"], "CENTRE_BACK": ["CB"],
    "LB": ["LB"], "RB": ["RB"], "LWB": ["LWB"], "RWB": ["RWB"], "LB/RB": ["LB", "RB"],
    "CDM": ["DM"], "DM": ["DM"], "DEFENSIVE_MIDFIELDER": ["DM"], "CM": ["CM"],
    "CENTRAL_MIDFIELDER": ["CM"], "LM": ["LM"], "RM": ["RM"], "CAM": ["AM"], "AM": ["AM"],
    "ATTACKING_MIDFIELDER": ["AM"], "LW": ["LW"], "RW": ["RW"], "ST": ["ST"], "STRIKER": ["ST"],
    "CF": ["ST"], "LF": ["LW"], "RF": ["RW"], "SW": ["CB"], "LIBERO": ["CB"],
    "LEFT_BACK": ["LB"], "RIGHT_BACK": ["RB"], "LEFT_WINGER": ["LW"], "RIGHT_WINGER": ["RW"],
}
UNSIDED = {"FULL_BACK": ["LB", "RB"], "WINGER": ["LW", "RW"]}
POSITION_PROFILES = {
    "zinedine zidane": (["AM", "CM"], "https://www.uefa.com/uefachampionsleague/news/0191-0e6aab9ed308-444fc7863e72-1000--madrid-maestro-faces-czech-mate/"),
    "pele": (["ST", "AM"], PELE),
    "ronaldo": (["ST"], BRAZIL),
    "paolo maldini": (["LB", "CB"], MALDINI),
    "sergio ramos": (["CB", "RB"], RAMOS),
}
TRANSFER_ROLES = {
    "Centre-Back": "CB", "Centre-Forward": "ST", "Goalkeeper": "GK", "Central Midfield": "CM",
    "Defensive Midfield": "DM", "Right-Back": "RB", "Left-Back": "LB", "Attacking Midfield": "AM",
    "Left Winger": "LW", "Right Winger": "RW", "Left Midfield": "LM", "Right Midfield": "RM",
    "Second Striker": "ST",
}

def norm(value):
    latin = unicodedata.normalize("NFKD", value.lower())
    return " ".join(re.findall(r"[a-z0-9]+", "".join(c for c in latin if not unicodedata.combining(c))))

def evidence(raw, mapping=ROLE_MAP):
    return list(dict.fromkeys(role for value in raw for role in mapping.get(value.strip().upper(), [])))

def modern_profiles():
    result = defaultdict(dict)
    for filename, modern in [("archive (11)/male_players.csv", False), ("archive (9)/ea_fc26_players.csv", True)]:
        with (DOWNLOADS / filename).open(encoding="utf-8-sig", newline="") as source:
            for row in csv.DictReader(source):
                if modern:
                    year = 2026
                    try:
                        dob = datetime.strptime(row["birthdate"].split()[0], "%m/%d/%Y").date().isoformat()
                    except (ValueError, IndexError):
                        continue
                    names = [row["commonName"], f'{row["firstName"]} {row["lastName"]}']
                    raw = re.findall(r"[A-Za-z]+", row["position"] + " " + (row["alternatePositions"] or ""))
                else:
                    year, dob = int(float(row["fifa_version"])) + 2000, row["dob"]
                    names = [row["short_name"], row["long_name"]]
                    full, short = row["long_name"].split(), row["short_name"].split()
                    if len(full) > 1 and len(short) > 1:
                        names.append(full[0] + " " + " ".join(short[1:]))
                    raw = (row["player_positions"] or "").split(",")
                positions = evidence(raw)
                if not positions or len(dob) != 10:
                    continue
                for name in names:
                    key = (norm(name), dob)
                    if key[0]:
                        result[key].setdefault(year, set()).add(tuple(positions))
    return result

def transfer_profiles():
    result = defaultdict(set)
    with (DOWNLOADS / "archive (5)/players.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            position = TRANSFER_ROLES.get(row["sub_position"])
            if not position or not row["date_of_birth"] or not row["last_season"].isdigit():
                continue
            result[(norm(row["name"]), row["date_of_birth"][:10])].add(
                (position, int(row["last_season"])+1, row["url"]))
    return result

PREVIEW_COLUMNS = (
    "card_id", "player_id", "player_name", "date_of_birth", "nationality_code", "position",
    "detailed_positions", "shirt_numbers", "club_at_tournament", "appearances", "starts",
    "minutes_played", "goals", "recorded_assists", "recorded_red_cards", "awards", "ovr",
    "pace", "shooting", "passing", "dribbling", "defending", "physicality", "goalkeeping",
    "rating_method", "rating_source", "rating_source_edition", "rating_snapshot",
    "estimated_attributes", "played_in_edition", "ovr_is_modeled", "card_timeline_status",
    "position_is_estimated", "historical_position", "draft_roster_status",
)
PREVIEW_JSON_COLUMNS = {"detailed_positions", "shirt_numbers", "awards", "estimated_attributes"}
PROFILE_COLUMNS = (
    "positions", "position_basis", "position_evidence", "tier", "game_ovr", "tier_min",
    "tier_max", "game_rating_basis", "game_rating_evidence", "rating_provisional",
)

def infer(row):
    if row["position"] == "GK":
        return ["GK"]
    if row["position"] == "DF":
        return ["CB", "LB", "RB", "LWB", "RWB"] if row["pace"] >= row["defending"] - 4 else ["CB"]
    if row["position"] == "MF":
        if row["defending"] >= row["shooting"] - 3:
            return ["DM", "CM"]
        if row["pace"] >= row["defending"] + 8:
            return ["AM", "CM", "LM", "RM"]
        return ["AM", "CM"]
    if row["pace"] >= row["shooting"] - 4:
        return ["ST", "LW", "RW"] if row["shooting"] >= row["dribbling"] else ["LW", "RW", "ST"]
    return ["ST"]

def resolve_positions(row, names, identity, modern, transfer, archive_positions):
    year = row["edition_year"]
    if identity == "franz beckenbauer":
        return (["DM", "CM"] if year <= 1972 else ["CB", "DM"]), "curated_history", BECKENBAUER
    if identity == "lionel messi" and row["competition"] == "ucl":
        roles = ["RW"] if year <= 2008 else ["ST", "RW"] if year <= 2014 else ["RW", "ST", "AM"]
        return roles, "curated_history", MESSI_ROLES
    if identity in POSITION_PROFILES:
        roles, source = POSITION_PROFILES[identity]
        if identity == "sergio ramos" and year < 2012:
            roles = ["RB", "CB"]
        return roles, "curated_history", source
    source = json.loads(row["detailed_positions"])
    precise = evidence(source)
    if row["position"] == "GK":
        basis = "estimated" if row["position_source"].startswith("modeled_") else "archive"
        return ["GK"], basis, row["position_source"]
    matched = defaultdict(set)
    for name in names:
        for game_year, roles in modern.get((name, row["date_of_birth"]), {}).items():
            if abs(game_year - year) <= 4:
                matched[game_year].update(roles)
    nearest = next((y for y in sorted(matched, key=lambda y: (abs(y-year), y > year)) if len(matched[y]) == 1), None)
    if identity == "andres iniesta":
        dated = next(iter(matched[nearest])) if nearest is not None else ()
        wide_roles = [role for role in (*precise, *dated) if role in ("LM", "RM", "LW", "RW")]
        return list(dict.fromkeys(["CM", "AM", *wide_roles])), "curated_history", "https://www.fcbarcelona.com/en/ficha/856380/andres-iniesta"
    if nearest is not None:
        roles = list(next(iter(matched[nearest])))
        return list(dict.fromkeys(precise + roles)), "game_snapshot" if nearest == year else "adjacent_game_snapshot", f"EA player position snapshot {nearest} · matched name and birth date"
    if precise:
        return precise, "archive", row["position_source"]
    profiles = set().union(*(transfer.get((name, row["date_of_birth"]), set()) for name in names))
    if len(profiles) == 1:
        role, last_year, link = next(iter(profiles))
        if abs(last_year-year) <= 2:
            return [role], "career_position", link
    if archive_positions:
        historical_year, roles = min(archive_positions, key=lambda pair: abs(pair[0] - year))
        if abs(historical_year - year) <= 5:
            return roles, "adjacent_archive", f"same player in archive edition {historical_year}"
    broad = evidence(source, UNSIDED)
    return broad or infer(row), "estimated", "archive role and attributes; exact positions unavailable"

# Competition examples with a clearly documented peak when the archive OVR alone
# would favor a different season. UEFA seasons are identified by ending year.
PEAK_EDITIONS = {
    "worldcup": {
        "giuseppe meazza": (1934, 1938), "miroslav klose": (2006,), "cafu": (2002,),
        "jairzinho": (1970,), "xavi": (2010,), "xavi hernandez": (2010,),
        "andres iniesta": (2010,), "rodri": (2026,), "didi": (1958,),
        "manuel neuer": (2014,), "cristiano ronaldo": (2018,),
        "oliver kahn": (2002,), "fabio cannavaro": (2006,), "thomas muller": (2010, 2014),
        "marquinhos": (2022,),
    },
    "ucl": {
        "toni kroos": (2017, 2024), "paolo maldini": (1994,), "francisco gento": (1958, 1966),
        "karim benzema": (2022,), "xavi": (2009, 2011), "xavi hernandez": (2009, 2011),
        "andres iniesta": (2009, 2015), "sergio ramos": (2014, 2016), "dani carvajal": (2024,),
        "michel platini": (1985,), "eusebio": (1962,), "didier drogba": (2012,),
        "robert lewandowski": (2020,), "rodrigo hernandez": (2023,), "rodri": (2023,),
        "kylian mbappe": (2026,), "luka modric": (2018,),
        "marquinhos": (2025, 2026),
    },
}
SOURCE_BY_COMPETITION = {"worldcup": WC_HISTORY, "ucl": EUROPEAN_FINALS}
ADDITIONAL_PROFILES = {
    "worldcup": {
        "wc:P-10601": (88, 1954, "https://www.fifa.com/es/articles/uruguay-en-las-copas-mundiales-planteles-entrenadores-y-resultados"),
    },
    "ucl": {
        "uefa:25879": (92, 2003, "https://www.uefa.com/uefachampionsleague/news/025a-0eaae578b071-3f2001de8325-1000--united-rocked-by-ronaldo/"),
        "uefa:37700": (90, 1962, "https://www.uefa.com/uefachampionsleague/news/0258-0e6a045944ea-75ee25be6a88-1000--1961-62-eusebio-strikes-gold-for-benfica/"),
        "uefa:36651": (94, 1965, "https://www.uefa.com/news-media/news/025e-0fb60f3e6222-15da9f88277d-1000--inter-mourn-long-serving-eternal-champion-corso/"),
    },
}

def competition_records(db):
    records = {}
    for row in db.execute("""SELECT m.edition_year, a.team_id, a.player_id,
            count(*) AS appearances, sum(a.started) AS starts, sum(a.goals) AS goals,
            max(lower(m.stage) IN ('semi-finals', 'final', 'final round')) AS reached_last_four,
            max(lower(m.stage) = 'final' AND a.started) AS final_start,
            max(lower(m.stage) = 'final' AND a.started AND
                ((a.team_id = m.home_team_id AND m.home_goals > m.away_goals) OR
                 (a.team_id = m.away_team_id AND m.away_goals > m.home_goals))) AS final_win
        FROM appearances a JOIN matches m USING(match_id)
        WHERE m.phase != 'qualifying' AND m.status != 'not_played'
        GROUP BY m.edition_year, a.team_id, a.player_id"""):
        records[tuple(row)[:3]] = row
    return records

def edition_key(card):
    return card["edition_year"], card["team_id"], card["player_id"]

def edition_signal(card, record):
    if record is None:
        return card["ovr"] - 5
    awards = set(json.loads(card["awards"]))
    major_award = bool(awards & {"Golden Ball", "Golden Boot", "Golden Glove"})
    return (card["ovr"] + 4 * major_award + 2 * record["final_win"] + record["final_start"]
            + min(2, record["goals"] / 3) + min(2, record["starts"] / 4))

def archive_peak(played, records):
    strong = set()
    winning_runs = set()
    awards = set()
    heroes = set()
    for card in played:
        year = card["edition_year"]
        record = records[edition_key(card)]
        honors = set(json.loads(card["awards"]))
        if honors & {"Golden Ball", "Golden Boot", "Golden Glove"}:
            awards.add(year)
        if record["final_win"]:
            winning_runs.add(year)
        if card["ovr"] >= 87 and record["starts"] >= 3:
            strong.add(year)
        if (record["goals"] >= 4 or (record["final_start"] and card["ovr"] >= 83)
                or (record["reached_last_four"] and record["starts"] >= 3 and card["ovr"] >= 86)):
            heroes.add(year)
    if (len(awards) >= 2 or len(winning_runs) >= 3
            or (len(strong) >= 3 and (awards or len(winning_runs) >= 2))):
        return 93
    standout = heroes | awards
    supporting_runs = strong | standout
    if standout and len(supporting_runs) >= 2:
        return min(92, 88 + len(supporting_runs))
    if awards or len(strong) >= 2:
        return 89
    if heroes:
        return 88
    return 86

def competition_ratings(rows, db, competition, lists):
    records = competition_records(db)
    by_player = defaultdict(list)
    for row in rows:
        by_player[row["player_id"]].append(row)
    out = {}
    for player_id, cards in by_player.items():
        listed = lists[competition].get(player_id)
        extra = ADDITIONAL_PROFILES[competition].get(player_id)
        observed = [card for card in cards if edition_key(card) in records]
        played = [card for card in observed if card["edition_status"] == "completed"]
        first = cards[0]
        names = [first["player_name"], *json.loads(first["aliases"])]
        provisional = any((norm(name), first["date_of_birth"]) in lists["provisional"] for name in names)
        if not listed:
            provisional = provisional or any(card["edition_status"] == "in_progress" for card in observed)
        if listed:
            birth, name, peak, active = listed
            if birth != cards[0]["date_of_birth"]:
                raise ValueError(f"Wrong rating identity for {competition}/{player_id}")
            provisional = provisional or active
            basis = "competition_list"
            source = SOURCE_BY_COMPETITION[competition]
        elif extra:
            peak, year, source = extra
            name = cards[0]["player_name"]
            basis = "researched_addition"
        else:
            name = cards[0]["player_name"]
            peak = archive_peak(played, records)
            basis = "competition_record" if peak > 86 else "archive_rating"
            source = SOURCE_BY_COMPETITION[competition]

        if played and competition == "worldcup" and max(card["edition_year"] for card in played) < 1950:
            peak = min(peak, 95)
        if len({card["edition_year"] for card in played}) < 2:
            peak = min(peak, 95)
        if provisional:
            peak = min(peak, 97)

        tier = next(tier for tier, (low, high) in BOUNDS.items() if low <= peak <= high)
        if tier == "standard":
            for card in cards:
                out[edition_key(card)] = (tier, min(card["ovr"], 86), 1, 86, basis, card["rating_source"], provisional)
            continue

        identity = norm(name)
        if identity == "ronaldo nazario":
            identity = "ronaldo"
        # Match hand-reviewed edition ratings by identity, including namesakes.
        known = first["date_of_birth"].startswith(HISTORICAL_IDENTITIES.get(identity, "!"))
        anchors = PEAKS.get(identity, {}).get(competition, {}) if known else {}
        overrides = EDITION_OVERRIDES.get((competition, identity), {}) if known else {}
        low = EDITION_FLOORS.get((competition, identity), CARD_FLOORS[tier]) if known else CARD_FLOORS[tier]
        forced_years = PEAK_EDITIONS[competition].get(identity, ()) if listed else ()
        if extra:
            forced_years = (year,)
        signals = {edition_key(card): edition_signal(card, records.get(edition_key(card))) for card in cards}
        eligible = played or [card for card in cards if card["appearances"]] or cards
        anchor_peak = max(anchors.values(), default=0)
        prime_years = forced_years or tuple(year for year, value in anchors.items() if value == anchor_peak)
        prime_cards = [card for card in eligible if card["edition_year"] in prime_years]
        if not prime_cards:
            prime_cards = [max(eligible, key=lambda c: (signals[edition_key(c)], c["edition_year"]))]
        prime_keys = {edition_key(card) for card in prime_cards}
        reference = max(signals[key] for key in prime_keys)
        for card in cards:
            key = edition_key(card)
            year = card["edition_year"]
            if key in prime_keys:
                ovr = peak
            else:
                if year in overrides:
                    adjusted = overrides[year]
                elif not forced_years and year in anchors:
                    adjusted = peak - (anchor_peak - anchors[year])
                else:
                    adjusted = peak - round((reference - signals[key]) / 2)
                ovr = max(low, min(peak - 1, adjusted))
            edition_source = EDITION_LINKS.get((identity, competition, year),
                                              PROFILE_LINKS.get(identity, {}).get(competition, source))
            card_basis = basis
            reviewed = TITLE_RUN_RATINGS.get(card["card_id"])
            record = records.get(key)
            if (key not in prime_keys and year not in overrides and year not in anchors
                    and not reviewed and card["edition_status"] == "completed"):
                # Overalls above the edition floor require involvement in this competition.
                limited_run = record is None and not card["appearances"]
                if record is not None:
                    limited_run = (record["starts"] < 2 and record["appearances"] <= 2
                                   and not record["goals"] and not json.loads(card["awards"]))
                if limited_run and ovr > low:
                    ovr = low
                    card_basis = "competition_participation"
            if reviewed and key in records and card["edition_status"] == "completed":
                reviewed_ovr, reviewed_source = reviewed
                if ovr < min(peak, reviewed_ovr):
                    ovr = min(peak, reviewed_ovr)
                    edition_source = reviewed_source
                    card_basis = "title_run_review"
            out[key] = (tier, ovr, low, peak, card_basis, edition_source, provisional)
    missing = lists[competition].keys() - by_player.keys()
    if missing:
        raise ValueError(f"Ranked players missing from {competition}: {sorted(missing)}")
    return out

def write_json(path, value):
    data = json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if path.exists() and path.read_bytes() == data:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".json.tmp")
    temp.write_bytes(data)
    temp.replace(path)

def export_preview(db, competition, meta, directory):
    edition_shards = defaultdict(lambda: defaultdict(list))
    showcase = {entry["card"]["card_id"]: entry["card"] for entry in meta["showcase"]}
    for row in db.execute("""SELECT * FROM game_enriched_cards
        ORDER BY edition_year, squad_id, game_ovr DESC, player_id"""):
        packed = [json.loads(row[key]) if key in PREVIEW_JSON_COLUMNS else row[key] for key in PREVIEW_COLUMNS]
        profile = [json.loads(row["positions"]), *(row[key] for key in PROFILE_COLUMNS[1:])]
        edition_shards[row["edition_year"]][row["squad_id"]].append([*packed, profile])
        if card := showcase.get(row["card_id"]):
            card.update(zip(PROFILE_COLUMNS, profile))
            card.update(ovr=row["game_ovr"], archive_ovr=row["ovr"], legend=row["tier"] != "standard",
                        rating_provisional=bool(row["rating_provisional"]))
    for year, shard in edition_shards.items():
        write_json(directory / competition / "cards" / f"{year}.json", shard)

def load(db, modern, transfer, competition, lists):
    rows = db.execute("SELECT c.*, p.aliases FROM game_draft_cards c JOIN players p USING(player_id)").fetchall()
    archive = defaultdict(list)
    for row in rows:
        if roles := evidence(json.loads(row["detailed_positions"])):
            archive[row["player_id"]].append((row["edition_year"], roles))
    ratings = competition_ratings(rows, db, competition, lists)
    profiles = []
    for row in rows:
        names = set(map(norm, [row["player_name"], *json.loads(row["aliases"])]))
        identity = next((key for key in HISTORICAL_IDENTITIES if key in names and row["date_of_birth"].startswith(HISTORICAL_IDENTITIES[key])), None)
        positions = resolve_positions(row, names, identity, modern, transfer, archive.get(row["player_id"], []))
        encoded = (json.dumps(positions[0], separators=(",", ":")), *positions[1:])
        profiles.append((row["edition_year"], row["team_id"], row["player_id"], *encoded,
                         *ratings[edition_key(row)]))
    with db:
        db.execute("""CREATE TABLE IF NOT EXISTS game_card_profiles (
            edition_year INTEGER NOT NULL, team_id TEXT NOT NULL, player_id TEXT NOT NULL,
            positions TEXT NOT NULL CHECK (json_valid(positions) AND json_array_length(positions)>0),
            position_basis TEXT NOT NULL, position_evidence TEXT NOT NULL, tier TEXT NOT NULL,
            game_ovr INTEGER NOT NULL CHECK(game_ovr BETWEEN 1 AND 99),
            tier_min INTEGER NOT NULL, tier_max INTEGER NOT NULL,
            game_rating_basis TEXT NOT NULL, game_rating_evidence TEXT NOT NULL,
            CHECK(game_ovr BETWEEN tier_min AND tier_max),
            PRIMARY KEY(edition_year,team_id,player_id)) WITHOUT ROWID""")
        columns = {row["name"] for row in db.execute("PRAGMA table_info(game_card_profiles)")}
        if "rating_provisional" not in columns:
            db.execute("""ALTER TABLE game_card_profiles ADD COLUMN rating_provisional INTEGER NOT NULL
                DEFAULT 0 CHECK(rating_provisional IN (0,1))""")
        db.execute("DELETE FROM game_card_profiles")
        db.executemany("INSERT INTO game_card_profiles VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", profiles)
        db.execute("DROP VIEW IF EXISTS game_enriched_cards")
        db.execute("""CREATE VIEW game_enriched_cards AS
            SELECT c.*,p.positions,p.position_basis,p.position_evidence,p.tier,p.game_ovr,p.tier_min,p.tier_max,
                   p.game_rating_basis,p.game_rating_evidence,p.rating_provisional
            FROM game_draft_cards c JOIN game_card_profiles p USING(edition_year,team_id,player_id)""")
    return len(profiles)

if __name__ == "__main__":
    modern = modern_profiles()
    transfer = transfer_profiles()
    inputs = json.loads((DATABASES / "reference" / "competition_ratings.json").read_text(encoding="utf-8"))
    lists = {competition: {row[0]: row[1:] for row in entries} for competition, entries in inputs.items()}
    lists["provisional"] = {(norm(name), birth) for entries in inputs.values()
                            for _, birth, name, _, active in entries if active}
    preview_dir = BACKEND.parent / "frontend" / "public" / "data"
    meta_path = preview_dir / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.is_file() else None
    for competition, name in (("ucl", "UCL"), ("worldcup", "WorldCup")):
        path = DATABASES / f"{name}_Player_Dataset.sqlite"
        db = sqlite3.connect(path)
        db.row_factory = sqlite3.Row
        print(path.name, load(db, modern, transfer, competition, lists))
        if meta is not None:
            export_preview(db, competition, meta[competition], preview_dir)
        db.close()
    if meta is not None:
        write_json(meta_path, meta)
