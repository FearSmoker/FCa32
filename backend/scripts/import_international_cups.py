"""Build the EURO and Copa América catalogs from roster and match exports.

Pass the roster export directory, the international_results CSV directory, and
the saved UEFA winning-squads page. The match-sheet directory contains UEFA
finals match, lineup, and event JSON in uefa/, Martín Tabeira's match reports
from the RSSSF Copa América Archive in rsssf/, and the CC BY-NC 4.0 nations.db
and players.db files from the 11footy release cited in international_cup_evidence.
Existing catalog ratings inform the model when a name and birth date identify
the same player. Reviewed Copa América positions are stored with their source
links in db/reference/copa-position-evidence.json.
"""
import argparse
import collections
import csv
import hashlib
import itertools
import json
import math
from pathlib import Path
import re
import sqlite3
import unicodedata

from bs4 import BeautifulSoup
from international_cup_evidence import (
    collect_stats, copa_round_robin_finishes, footy_sheets, missing_players, read_south_american_reports,
    sheet_for, uefa_sheets,
)

DB = Path(__file__).resolve().parents[1] / "db"
RESULTS = "https://github.com/martj42/international_results"
UEFA = "https://www.uefa.com/uefaeuro/history/news/025f-0ff0bba775e3-451a9527dcbf-1000--winning-players/"
CONMEBOL = "https://copaamerica.com/en/news/all-of-the-conmebol-copa-america-champions"
UEFA_2024_TACTICS = "https://www.uefa.com/uefaeuro/history/news/028e-1b3f9d965e00-3ec1a6f8adb9-1000--euro-2024-group-stage-uefa-technical-observers-tactical-r/"
UEFA_2012_TACTICS = "https://www.uefa.com/news-media/news/0253-0d7ed4ed802b-8b119d682b94-1000--uefa-uefaeuro2012-technical-report/"
UEFA_2016_REPORT = "https://www.uefa.com/MultimediaFiles/Download/TechnicalReport/competitions/EURO/02/40/26/69/2402669_DOWNLOAD.pdf#page=46"
COPA_2024_TACTICS = "https://cdn.conmebol.com/wp-content/uploads/2025/02/GET-CONMEBOL-Copa-America-USA-2024-ENG.pdf#page=78"
EURO_SCORERS = "https://www.uefa.com/uefaeuro/history/news/0259-0e6c1891bd10-d54f17cfd501-1000--every-euro-finals-top-scorer-from-1960-to-2016/"
COPA_SCORERS = "https://copaamerica.com/en/news/top-scorer-every-edition-conmebol-copa-america"
TACTICAL_EVIDENCE = {
    ("euro", "2012", "Spain"): (["Tiki-Taka","False Nine Build-Up"],UEFA_2012_TACTICS),
    ("euro", "2024", "Austria"): (["High Pressing","Counter-Pressing"],UEFA_2024_TACTICS),
    ("euro", "2024", "Spain"): (["Wing Play","High Pressing"],UEFA_2024_TACTICS),
    ("euro", "2024", "Serbia"): (["Man-Marking System"],UEFA_2024_TACTICS),
    ("copa", "2024", "Uruguay"): (["High Pressing","Man-Marking System"],COPA_2024_TACTICS),
    ("copa", "2024", "Jamaica"): (["Low Block / Defensive"],COPA_2024_TACTICS),
    ("copa", "2024", "Panama"): (["Low Block / Defensive"],COPA_2024_TACTICS),
    ("copa", "2024", "Costa Rica"): (["Low Block / Defensive"],COPA_2024_TACTICS),
}
MATCH_ROLES = {
    ("Jamaica", 2024, "damion lowe"): (["CDM", "CM"],
        "https://copaamerica.com/en/news/groups-venezuela-jamaica-when-where-to-see-lineups-copa-america-2024"),
    ("Jamaica", 2024, "kasey palmer"): (["CM"],
        "https://copaamerica.com/en/news/groups-venezuela-jamaica-when-where-to-see-lineups-copa-america-2024"),
    ("Jamaica", 2024, "joel latibeaudiere"): (["CM"],
        "https://totalfootballanalysis.com/article/copa-america-2024-tactical-preview-jamaica-tactical-analysis-tactics"),
    ("Uruguay", 1917, "alfredo foglino"): (["RB"],
        "https://ftp.auf.org.uy/copa-america-1917/"),
}
IDENTITY_CORRECTIONS = {
    ("euro","2016","Russia","Fyodor Smolov","1990-02-05"):("1990-02-09","Fedor Smolov",UEFA_2016_REPORT),
}
NATIONS = dict(zip(
    ("Albania|Austria|Belgium|Bulgaria|CIS|Croatia|Czech Republic|Czechoslovakia|Denmark|England|FR Yugoslavia|Finland|France|Georgia|Germany|Greece|Hungary|Iceland|Italy|Latvia|Netherlands|North Macedonia|Northern Ireland|Norway|Poland|Portugal|Republic of Ireland|Romania|Russia|Scotland|Serbia|Slovakia|Slovenia|Soviet Union|Spain|Sweden|Switzerland|Turkey|Ukraine|Wales|West Germany|Yugoslavia|Argentina|Bolivia|Brazil|Canada|Chile|Colombia|Costa Rica|Ecuador|Haiti|Honduras|Jamaica|Japan|Mexico|Panama|Paraguay|Peru|Qatar|United States|Uruguay|Venezuela").split("|"),
    "ALB AUT BEL BUL CIS CRO CZE CSK DEN ENG YUG FIN FRA GEO GER GRE HUN ISL ITA LVA NLD MKD NIR NOR POL POR IRL ROU RUS SCO SRB SVK SVN SUN ESP SWE SUI TUR UKR WAL GER YUG ARG BOL BRA CAN CHI COL CRC ECU HAI HON JAM JPN MEX PAN PAR PER QAT USA URU VEN".split(),
))
COPA_WINNERS = {
    year: nation for nation, years in {
        "Uruguay": "1916 1917 1920 1923 1924 1926 1935 1942 1956 1959-ECU 1967 1983 1987 1995 2011",
        "Argentina": "1921 1925 1927 1929 1937 1941 1945 1946 1947 1955 1957 1959-ARG 1991 1993 2021 2024",
        "Brazil": "1919 1922 1949 1989 1997 1999 2004 2007 2019",
        "Peru": "1939 1975", "Paraguay": "1953 1979", "Bolivia": "1963",
        "Colombia": "2001", "Chile": "2015 2016",
    }.items() for year in years.split()
}
PLAYSTYLES = {
    "Mid-Block Compact": ("balanced", "mid_block"),
    "Short-Ball Counter": ("balanced", "short_ball_counter"),
    "Wide Build-Up": ("balanced", "wide_build_up"),
    "Low Block / Defensive": ("defensive", "low_block"),
    "Long-Ball Counter": ("defensive", "long_ball_counter"),
    "Wing Play": ("attacking", "wing_play"),
    "Tiki-Taka": ("attacking", "tiki_taka"),
    "Catenaccio": ("ultra_defensive", "catenaccio"),
    "Gegenpressing": ("ultra_attacking", "gegenpress"),
    "High Pressing": ("ultra_attacking", "high_pressing"),
    "Total Football": ("ultra_attacking", "total_football"),
    "Physical / Pressing": ("attacking", "physical_pressing"),
    "Direct / Long Ball": ("balanced", "direct_long_ball"),
}
# Edition anchors use independently documented awards or standout title runs.
AWARDS = {
    "euro": {
        1984: {"michel platini": 98}, 1988: {"marco van basten": 97},
        1996: {"matthias sammer": 95}, 2000: {"zinedine zidane": 97},
        2004: {"theodoros zagorakis": 92}, 2008: {"xavi": 96, "xavi hernandez": 96},
        2012: {"andres iniesta": 97}, 2016: {"antoine griezmann": 95},
        2020: {"gianluigi donnarumma": 94}, 2024: {"rodri": 95},
    },
    "copa": {2021: {"lionel messi": 97}, 2024: {"james rodriguez": 95}},
}
# Manually reviewed finals performances. Values are game ratings; the source
# establishes the result or the award used as evidence.
REVIEWED_RATINGS = {
    ("euro",1960,"Soviet Union","lev yashin"):(96,UEFA,"Title-winning goalkeeper"),
    ("euro",1972,"West Germany","gerd muller"):(97,EURO_SCORERS,"Finals top scorer"),
    ("euro",2016,"Portugal","cristiano ronaldo"):(96,
        "https://www.uefa.com/uefaeuro/history/news/0253-0d7e2e625399-3637c1584e8e-1000--uefa-euro-2016-team-of-the-tournament/",
        "Team of the Tournament"),
    ("euro",2024,"Portugal","cristiano ronaldo"):(88,
        "https://www.uefa.com/uefaeuro/history/news/029d-1ea26cbbd142-eb93419779ba-1000--uefaeuro2024-all-you-need-to-know/",""),
    ("copa",1939,"Peru","teodoro fernandez"):(96,COPA_SCORERS,"Tournament top scorer"),
    ("copa",1945,"Argentina","norberto mendez"):(95,COPA_SCORERS,"Joint tournament top scorer"),
    ("copa",1947,"Argentina","norberto mendez"):(94,
        "https://copaamerica.com/en/news/the-all-time-top-goalscorers-in-conmebol-copa-america","Title-winning campaign"),
    ("copa",1949,"Brazil","zizinho"):(95,
        "https://copaamerica.com/en/news/the-all-time-top-goalscorers-in-conmebol-copa-america","Title-winning campaign"),
    ("copa",1959,"Brazil","pele"):(97,COPA_SCORERS,"Tournament top scorer"),
}
DETAIL = {
    "GK": (-26,-40,-13,-28,-35,3), "CB": (-9,-23,-6,-10,4,5),
    "LB": (5,-20,0,2,1,0), "RB": (5,-20,0,2,1,0),
    "LWB": (7,-17,2,4,-2,0), "RWB": (7,-17,2,4,-2,0),
    "CDM": (-3,-11,4,1,2,3), "CM": (-2,-8,4,3,-4,0),
    "CAM": (2,-3,5,6,-20,-4), "LM": (6,-5,2,5,-16,-3),
    "RM": (6,-5,2,5,-16,-3), "LW": (8,0,1,6,-25,-3),
    "RW": (8,0,1,6,-25,-3), "ST": (3,4,-9,2,-28,2), "CF": (3,3,0,5,-25,0),
}
ATTRS = ("pace", "shooting", "passing", "dribbling", "defending", "physicality")
LINES = {role: ("GK" if role == "GK" else "DF" if role in ("CB","LB","RB","LWB","RWB")
                else "FW" if role in ("LW","RW","ST","CF") else "MF") for role in DETAIL}
TIER = [("god",96,99),("ultra_legend",93,95),("legend",90,92),("hero",87,89),("standard",1,86)]
POSITION_WORDS = {
    "CB": r"cent(?:re|er) back|central defender|defensa central|zagueiro",
    "LB": r"left back|lateral izquierd[oa]|lateral esquerd[oa]",
    "RB": r"right back|lateral derech[oa]|lateral direit[oa]",
    "CDM": r"defensive midfielder|mediocentro defensivo|volante de contenci[oó]n",
    "CM": r"central midfielder|box.to.box midfielder|mediocentro",
    "CAM": r"attacking midfielder|enganche|mediapunta|meia atacante",
    "LW": r"left winger|left wing|extremo izquierd[oa]|ponta esquerdo",
    "RW": r"right winger|right wing|extremo derech[oa]|ponta direito",
    "ST": r"striker|cent(?:re|er) forward|delantero centro|centroavante",
}
SCHEMA = """
CREATE TABLE teams(team_id TEXT PRIMARY KEY,team_name TEXT,team_code TEXT,country_code TEXT,aliases TEXT);
CREATE TABLE editions(edition_year INTEGER PRIMARY KEY,edition TEXT,status TEXT,champion_id TEXT);
CREATE TABLE edition_teams(edition_year INTEGER,team_id TEXT,played_matches INTEGER,complete_timelines INTEGER,
  wins INTEGER,finish_stage INTEGER,champion_stage INTEGER,finish_position INTEGER,PRIMARY KEY(edition_year,team_id));
CREATE TABLE players(player_id TEXT PRIMARY KEY,player_name TEXT,date_of_birth TEXT,nationality_code TEXT,aliases TEXT);
CREATE TABLE player_editions(edition_year INTEGER,team_id TEXT,player_id TEXT,appearances INTEGER,starts INTEGER,
  roster_verified INTEGER,PRIMARY KEY(edition_year,team_id,player_id));
CREATE TABLE matches(match_id TEXT PRIMARY KEY,edition_year INTEGER,match_date TEXT,stage TEXT,phase TEXT,
  home_team_id TEXT,away_team_id TEXT,home_goals INTEGER,away_goals INTEGER,nominal_duration INTEGER,
  status TEXT,neutral INTEGER,source_url TEXT,regulation_home INTEGER,regulation_away INTEGER,shootout_winner TEXT);
CREATE TABLE match_sides(match_id TEXT,team_id TEXT,timeline_coverage TEXT);
CREATE TABLE appearances(match_id TEXT,team_id TEXT,player_id TEXT,started INTEGER,duration_seconds INTEGER,
  interval_start INTEGER,interval_end INTEGER,goals INTEGER);
CREATE INDEX appearance_player ON appearances(team_id,player_id,match_id);
CREATE INDEX appearance_match ON appearances(match_id,team_id,player_id);
CREATE UNIQUE INDEX match_side ON match_sides(match_id,team_id);
CREATE TABLE chemistry_links(player_a TEXT,player_b TEXT,shared_matches INTEGER,
  same_match_appearances INTEGER,overlap_unresolved_matches INTEGER,PRIMARY KEY(player_a,player_b));
CREATE TABLE edition_chemistry_links(edition_year INTEGER,team_id TEXT,player_a TEXT,player_b TEXT,shared_matches INTEGER,
  same_match_appearances INTEGER,overlap_unresolved_matches INTEGER,PRIMARY KEY(edition_year,team_id,player_a,player_b));
CREATE TABLE national_tactics(edition_year INTEGER,team_id TEXT,formation_counts TEXT,playstyles TEXT,
  mindset TEXT,playstyle TEXT,evidence_type TEXT,manager TEXT,shot_share REAL,formation_matches INTEGER,
  sources TEXT,source_url TEXT,fallback_formations TEXT,PRIMARY KEY(edition_year,team_id));
CREATE TABLE match_player_evidence(match_id TEXT,team_id TEXT,player_id TEXT,position TEXT,source TEXT,
  PRIMARY KEY(match_id,team_id,player_id));
"""

def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", "".join(c for c in unicodedata.normalize("NFKD", s.casefold())
                    if not unicodedata.combining(c))).strip()

def ident(s):
    return hashlib.sha256(s.encode()).hexdigest()[:18]

def number(s):
    return int(s) if str(s).isdigit() else None

def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))

def key(m):
    return m["date"], m["home_team"], m["away_team"]

def result_edition(cup, date):
    y, m, _ = map(int, date.split("-"))
    if cup == "euro":
        return str(2020 if y == 2021 else y)
    if y == 1959:
        return "1959-ARG" if m < 6 else "1959-ECU"
    return str(1937 if y == 1936 else y)

def database_year(edition):
    # The public catalog uses numeric range IDs. The March tournament occupies
    # the unused 1958 ID, and both cards and selectors show the real edition label.
    return 1958 if edition == "1959-ARG" else int(edition[:4])

def edition_label(edition):
    return {"1959-ARG":"1959 (Argentina)", "1959-ECU":"1959 (Ecuador)"}.get(edition, edition)

def canonical(team, edition):
    if team == "Germany" and int(edition[:4]) < 1990:
        return "West Germany"
    if team == "Russia" and int(edition[:4]) < 1992:
        return "Soviet Union"
    if team == "Russia" and edition == "1992":
        return "CIS"
    if team in ("Yugoslavia","Serbia") and edition == "2000":
        return "FR Yugoslavia"
    return team

def role_list(role, subpositions):
    names = {"DM":"CDM", "AM":"CAM", "SS":"CF"}
    positions = list(dict.fromkeys(names.get(item,item) for item in [role,*subpositions] if names.get(item,item) in DETAIL))
    if positions and positions[0] == "GK":
        return ["GK"]
    positions = [p for p in positions if p != "GK"]
    for back, wingback in (("LB","LWB"),("RB","RWB")):
        if back in positions and wingback not in positions:
            positions.append(wingback)
    return positions

def corroborate_positions(row, cache):
    if row["position_source"] != "base_fallback":
        return [], row["position_source"]
    for label, lead in cache.get(row["wiki_title"], []):
        description=lead.split(". ",1)[0].replace("-", " ")
        # First biography sentence or structured position only. Later prose can
        # refer to opponents, teammates and tactical positions they did not play.
        for evidence in (label.replace("-", " "),description):
            matches=[role for role,pattern in POSITION_WORDS.items()
                     if re.search(r"\b(?:" + pattern + r")\b",evidence,re.I)]
            if matches:
                return role_list(matches[0],matches[1:]), "corroborated_biographical_position"
    return [], row["position_source"]

def position_style(label):
    if label in PLAYSTYLES:
        return PLAYSTYLES[label]
    mindset = {
        "Fast Combination":"attacking","Fluid Attacking":"attacking","Man-Marking System":"defensive",
        "Offside Trap":"attacking","Sweeper Build-Up":"balanced","Possession-Based":"balanced",
        "Set-Piece Dominance":"balanced","Positional Play":"attacking","Zona Mista":"defensive",
        "Vertical Transition":"attacking","Zonal Pressing":"balanced","Deep Playmaker Build-Up":"balanced",
        "Counter-Pressing":"attacking","Vertical Tiki-Taka":"attacking","Short Build-Up":"balanced",
        "False Nine Build-Up":"attacking","Overlapping Full-Backs":"attacking",
    }[label]
    return mindset, norm(label).replace(" ", "_")

def verified_euro(path):
    soup = BeautifulSoup(path.read_text(), "html.parser")
    winners, apps = {}, {}
    for table in soup.find_all("table"):
        heading = table.find_previous(["h2","h3","h4"]).get_text(" ",strip=True)
        match = re.fullmatch(r"(\d{4}) (.+?)(?: \(played in 2021\))?", heading)
        if not match:
            continue
        year, team = match.groups()
        winners[year] = team
        for tr in table.find_all("tr"):
            cols = [td.get_text(" ",strip=True) for td in tr.find_all("td")]
            if len(cols) == 5 and cols[3].isdigit() and cols[4].isdigit():
                name = re.sub(r"\s*\(c\)|[¹²³]", "", cols[0])
                apps[year,team,norm(name)] = (int(cols[3]),int(cols[4]))
    if len(winners) != 17:
        raise ValueError("UEFA winning-squads page does not contain all 17 editions")
    return winners, apps

def previous_cards():
    profiles = collections.defaultdict(list)
    for filename in ["WorldCup_Player_Dataset.sqlite","UCL_Player_Dataset.sqlite",
                     "premier-league.sqlite","la-liga.sqlite","bundesliga.sqlite","serie-a.sqlite","ligue-1.sqlite"]:
        with sqlite3.connect(f"file:{DB / filename}?mode=ro",uri=True) as db:
            db.row_factory = sqlite3.Row
            for p in db.execute(f"""SELECT edition_year,c.player_name,c.date_of_birth,game_ovr,positions,
                appearances,aliases,{','.join(ATTRS)} FROM game_enriched_cards c JOIN players USING(player_id)
                WHERE length(c.date_of_birth)=10 AND (appearances>0 OR game_ovr>=86)"""):
                record = (p["edition_year"],p["game_ovr"],tuple(json.loads(p["positions"])),tuple(p[a] for a in ATTRS),
                          p["appearances"],filename)
                for name in [p["player_name"],*json.loads(p["aliases"])]:
                    profiles[norm(name),p["date_of_birth"]].append(record)
    return profiles

def load_rosters(root, stem, prefix):
    with sqlite3.connect(f"file:{root / (stem+'.db')}?mode=ro",uri=True) as db:
        db.row_factory = sqlite3.Row
        teams = list(db.execute(f"SELECT * FROM {prefix}_teams ORDER BY edition,team"))
        players = list(db.execute(f"SELECT * FROM {prefix}_squad_players ORDER BY edition,team,player_name"))
        cache=collections.defaultdict(list)
        for title,position,lead in db.execute("SELECT wiki_title,infobox_position,lead_snippet FROM player_wiki_cache"):
            cache[title].append((position or "",lead or ""))
        if prefix=="copa":
            for key,title,position,lead in db.execute(
                "SELECT lookup_key,resolved_title,infobox_position,lead_snippet FROM es_pt_wiki_cache"):
                cache[key.removeprefix("en:")].append((position or "",lead or ""))
    squads = json.loads((root/(stem+"_complete.json")).read_text())
    exported = rows(root/(stem+"_players.csv"))
    reference = collections.Counter((str(p["edition"]),p["team"],p["player_name"],p["dob"],p["primary_subposition"]) for p in players)
    for export in (exported,[{**p,"edition":year,"team":team} for year, teams_in_year in squads.items()
                             for team,entry in teams_in_year.items() for p in entry["squad"]]):
        assert collections.Counter((str(p["edition"]),p["team"],p["player_name"],p["dob"],p["primary_subposition"])
                                   for p in export) == reference, f"{stem}: roster exports disagree"
    for team in teams:
        export=squads[str(team["edition"])][team["team"]]
        assert json.loads(team["formations_json"])==export["formations_tried"]
        assert json.loads(team["playstyles_json"])==export["playstyles_tried"]
    return teams,players,cache

def create_tables(db, cards, squads):
    db.executescript(SCHEMA)
    for table, sample, primary in (("game_draft_cards",cards[0],"card_id"),("game_draft_squads",squads[0],"squad_id")):
        names = list(sample)
        db.execute(f"CREATE TABLE {table} ({','.join(n+' PRIMARY KEY' if n==primary else n for n in names)})")
        if table == "game_draft_cards":
            db.execute("CREATE INDEX cup_card_roster ON game_draft_cards(edition_year,team_id,player_id)")
    db.execute("CREATE VIEW game_enriched_cards AS SELECT * FROM game_draft_cards")
    db.execute("CREATE VIEW game_card_profiles AS SELECT edition_year,team_id,player_id,positions FROM game_draft_cards")

def pack(db, table, records):
    db.executemany(f"INSERT INTO {table} VALUES({','.join('?' for _ in records[0])})", records)

def rate(p, year, verified, goals, matches, finish, styles, refs, cache, match_stats, observed_roles,
         reviewed_position):
    positions = role_list(p["primary_subposition"],json.loads(p["subpositions_json"]))
    if not positions:
        raise ValueError(f"No position for {year} {p['team']} {p['player_name']}")
    name, dob = norm(p["player_name"]), p["dob"]
    matches_ref = sorted(set(r for alias in {name, norm(p["wiki_title"].split(" (")[0])}
                             for r in refs.get((alias,dob),[])),
                         key=lambda r:(abs(r[0]-year)+int(r[4]<3),r[5]!="WorldCup_Player_Dataset.sqlite",-r[1],r))
    near = matches_ref[0] if matches_ref and abs(matches_ref[0][0]-year)<=5 else None
    corroborated,basis=corroborate_positions(p,cache)
    if corroborated and positions[0]!="GK":
        positions=corroborated
    elif near and p["position_source"]=="base_fallback":
        recovered = role_list(near[2][0],near[2][1:])
        if recovered and (positions[0]=="GK")== (recovered[0]=="GK"):
            positions = recovered
            basis="identity_matched_catalog_position"
    evidence=p["wiki_title"]
    if observed_roles:
        reported=[role for role,_ in observed_roles.most_common()]
        if p["position_source"]=="base_fallback":
            positions=role_list(reported[0],[*reported[1:],*(positions if basis!="base_fallback" else [])])
        else:
            positions=role_list(positions[0],[*positions[1:],*reported])
        basis="match_sheet_position"
    documented=MATCH_ROLES.get((p["team"],year,name))
    if documented:
        extra,evidence=documented
        positions=role_list(positions[0],[*positions[1:],*extra])
        basis="documented_match_position"
    if p["position_source"]=="verified_match_addition":
        evidence=p["evidence_url"]
    # A role correction changes the attribute profile. The edition OVR still
    # reflects the existing performance evidence.
    rating_position = positions[0]
    if basis=="base_fallback" and reviewed_position:
        reported,evidence=reviewed_position
        positions=role_list(reported[0],reported[1:])
        basis="reviewed_historical_position"
    age = year-int(dob[:4]) if dob[:4].isdigit() else 27
    caps = number(p["caps"])
    base = 73 + min(10, 2.55*math.log1p((caps or 0)/5)) if caps is not None else 75
    if near:
        base=.73*(near[1]-.6*abs(near[0]-year))+.27*base
    prime = max(-3, .7-abs(age-(29 if rating_position=="GK" else 27))*.27)
    games=max(1,matches)
    involvement=verified[0]/games if verified else max(match_stats["starts"]/games,min(.75,goals/games))
    if match_stats["time_rows"] and match_stats["time_rows"]==match_stats["apps"]:
        involvement=.60*involvement+.40*min(1,match_stats["minutes"]/(90*games))
    performance=min(4.7,(.8 if rating_position in ("ST","CF") else 1.0)*goals+.65*match_stats["assists"])
    finish_credit={5:2.5,4:1.5,3:1.0,2:.5}.get(finish,0)
    ovr=round(max(62,min(94,base+prime+performance+finish_credit*involvement+(involvement-.3)*2)))
    if verified and verified[0]==0:
        ovr=min(ovr,86)
    award = AWARDS[styles].get(year,{}).get(name)
    if award:
        ovr=max(ovr,award)
    if not award and not near and not goals and not verified:
        ovr=min(ovr,86)
    review=REVIEWED_RATINGS.get((styles,year,p["team"],name))
    if review:
        ovr=review[0]
    bounds=next((t,l,h) for t,l,h in TIER if l<=ovr<=h)
    if near:
        stats=[max(1,min(99,round(v+.58*(ovr-near[1])))) for v in near[3]]
    else:
        h=int(ident(name+dob),16)
        stats=[max(1,min(99,ovr+offset+(h>>(3*i))%7-3)) for i,offset in enumerate(DETAIL[positions[0]])]
    return positions,ovr,bounds,stats, bool(near),award,basis,evidence,review

def build(cup,teams,raw,results,scorers,shootouts,winners,verified,refs,cache,sheets,formations_evidence,finishes,
          reviewed_positions):
    editions=collections.defaultdict(list)
    for team in teams: editions[str(team["edition"])].append(team)
    roster=collections.defaultdict(list)
    for p in raw: roster[str(p["edition"]),p["team"]].append(p)
    all_matches=collections.defaultdict(list)
    for m in results:
        if m["tournament"]==("UEFA Euro" if cup=="euro" else "Copa América"):
            all_matches[result_edition(cup,m["date"])].append(m)
    assert set(all_matches)==set(editions)==set(winners)
    cards,squads=[],[]
    records=collections.defaultdict(list)
    identities={}
    team_aliases=collections.defaultdict(set)
    shared=collections.defaultdict(collections.Counter)
    edition_shared=collections.defaultdict(collections.Counter)

    def team_id(team):
        return "nat:"+NATIONS[team]

    for edition, team_rows in editions.items():
        year=database_year(edition)
        label=edition_label(edition)
        champion=winners[edition]
        assert champion in {t["team"] for t in team_rows}
        matches=all_matches[edition]
        records["editions"].append((year,label,"completed",team_id(champion)))
        by_team=collections.defaultdict(list)
        podium={champion:1}
        recorded_goals=collections.defaultdict(collections.Counter)
        goal_coverage=collections.Counter()
        for i,m in enumerate(matches):
            h,a=(canonical(m[k],edition) for k in ["home_team","away_team"])
            assert h in {t["team"] for t in team_rows} and a in {t["team"] for t in team_rows}, (edition,h,a)
            goals=[int(m[k]) for k in ["home_score","away_score"]]
            events=scorers.get(key(m),[])
            complete=len(events)==sum(goals) and all(e["minute"].isdigit() for e in events)
            late=[sum(int(e["minute"])>90 and canonical(e["team"],edition)==team for e in events) for team in (h,a)] if complete else [0,0]
            regulation=[g-l for g,l in zip(goals,late)]
            winner=shootouts.get(key(m))
            match_id=f"{cup}:{year}:{i+1:02d}"
            stage="group stage"
            group_count=36 if cup=="euro" and year>=2016 else 24 if cup=="euro" and year>=1996 else (
                24 if year in (2016,2024) else 20 if year==2021 else 18 if cup=="copa" and year>=1993 else len(matches))
            if i>=group_count:
                left=len(matches)-i
                stage=("final" if left==1 else "third-place match" if cup=="copa" and left==2 else
                       "semi-finals" if left<=(4 if cup=="copa" else 3) else
                       "quarter-finals" if left<=(8 if cup=="copa" else 7) else "round of 16")
            elif cup=="euro" and year<=1980:
                stage="final" if i==len(matches)-1 else "group stage" if year==1980 else "third-place match" if i==2 else "semi-finals"
            sheet_keys=[(m["date"],NATIONS[h],*goals),(m["date"],NATIONS[a],*goals[::-1])]
            match_sheet=next((side for k in sheet_keys if (side:=sheet_for(sheets,k))),None)
            recorded_stage=next((side.stage for k in sheet_keys if (side:=sheet_for(formations_evidence,k)) and side.stage),"")
            stage=recorded_stage or (match_sheet.stage if match_sheet else "") or stage
            if stage=="final" and champion in (h,a):
                podium[a if champion==h else h]=2
            elif stage=="third-place match":
                third=canonical(winner,edition) if winner else h if goals[0]>goals[1] else a if goals[1]>goals[0] else None
                if third:
                    podium[third]=3
                    podium[a if third==h else h]=4
            records["matches"].append((match_id,year,m["date"],stage,"finals",team_id(h),team_id(a),*goals,
                max(match_sheet.duration if match_sheet else 90,120 if any(late) or (winner and cup=="euro") else 90),
                "played",int(m["neutral"]=="TRUE"),match_sheet.source if match_sheet else RESULTS,
                *(regulation if complete or winner or sum(goals)==0 else [None,None]),team_id(canonical(winner,edition)) if winner else None))
            for index,team in enumerate((h,a)):
                by_team[team].append((goals[index],goals[1-index],stage,match_id,sheet_keys[index]))
                known=[e for e in events if canonical(e["team"],edition)==team]
                goal_coverage[team]+=len(known)==goals[index]
                recorded_goals[team].update(norm(e["scorer"]) for e in known if e["own_goal"]!="TRUE")
        for t in team_rows:
            team=t["team"]
            tid=team_id(team)
            team_aliases[tid].add(team)
            players=roster[edition,team]
            fixtures=by_team[team]
            champ=team==champion
            stages={"round of 16":1,"quarter-finals":2,"semi-finals":3,"third-place match":3,"final":4}
            rank=podium.get(team,finishes.get((edition,NATIONS[team])))
            finish={1:5,2:4,3:3}.get(rank,max((stages.get(stage,0) for _,_,stage,_,_ in fixtures),default=0))
            source_roster={}
            names_by_id={}
            lineup_index=[(mid,k) for _,_,_,mid,k in fixtures]
            for p in players:
                name,dob=p["player_name"],p["dob"]
                aliases=list(dict.fromkeys([name,p["wiki_title"].split(" (")[0] or name]))
                identity=(norm(aliases[-1]),dob) if dob else (norm(p["wiki_title"] or name),tid)
                pid="intl:"+ident("|".join(identity))
                corrected=IDENTITY_CORRECTIONS.get((cup,edition,team,name,dob))
                if corrected:
                    # Keep existing card IDs stable for draft sessions and stickers.
                    birth,alias,source=corrected
                    p={**dict(p),"dob":birth,"identity_evidence":source}
                    aliases.append(alias)
                source_roster.setdefault(pid,p)
                names_by_id.setdefault(pid,aliases)
            additions=missing_players(lineup_index,sheets,source_roster)
            for row,source in additions:
                pid="intl:"+ident(norm(row.name)+"|"+row.born)
                source_roster[pid]=dict(player_name=row.name,wiki_title=row.name,dob=row.born,team=team,
                    primary_subposition=row.role,subpositions_json="[]",base_position=LINES[row.role],
                    position_source="verified_match_addition",evidence_url=source,shirt_number="",club="",caps="")
                names_by_id[pid]=list(dict.fromkeys([row.name,*row.aliases]))
            match_stats,match_roles,_,sources,appearances_recorded,covered=collect_stats(
                lineup_index,sheets,source_roster)
            # Joint appearance evidence is usable even if one other player in a match sheet is unmatched.
            timelines=collections.defaultdict(list)
            for mid,pid,row,source in appearances_recorded:
                start=row.entry*60 if row.entry is not None else None
                end=row.exit*60 if row.exit is not None else None
                duration=end-start if start is not None and end is not None else None
                records["appearances"].append((mid,tid,pid,int(row.started),duration,start,end,None))
                records["match_player_evidence"].append((mid,tid,pid,row.role or None,source))
                timelines[mid].append((pid,start,end))
            for mid,timeline in timelines.items():
                has_intervals=all(start is not None and end is not None for _,start,end in timeline)
                records["match_sides"].append((mid,tid,"timeline" if has_intervals else "lineup"))
                for a,b in itertools.combinations(timeline,2):
                    pair=tuple(sorted((a[0],b[0])))
                    unknown=any(v is None for v in (*a[1:],*b[1:]))
                    overlap=not unknown and min(a[2],b[2])>max(a[1],b[1])
                    for index,pair_key in [(shared,pair),(edition_shared,(year,tid,*pair))]:
                        index[pair_key].update(matches=1,overlap=int(overlap),unknown=int(unknown))
            records["edition_teams"].append((year,tid,len(fixtures),covered,sum(h>a for h,a,_,_,_ in fixtures),finish,5,rank))
            source_formations=list(dict.fromkeys("3-2-2-3" if f=="WM" else f for f in json.loads(t["formations_json"])))
            observed_formations=collections.Counter()
            formation_sources=set()
            for *_,k in fixtures:
                side=sheet_for(formations_evidence,k)
                if side and side.formation:
                    observed_formations[side.formation]+=1
                    formation_sources.add(side.source)
            documented=TACTICAL_EVIDENCE.get((cup,edition,team))
            styles=[position_style(s) for s in (documented[0] if documented else json.loads(t["playstyles_json"]))]
            manager=t["manager"]
            manager=manager if manager and not any(s in manager for s in (".mw-parser","unknown","Not available")) else None
            formation_counts=dict(observed_formations.most_common()) if observed_formations else dict.fromkeys(source_formations,1)
            tactical_sources={*formation_sources,*([documented[1]] if documented else [])}
            records["national_tactics"].append((year,tid,json.dumps(formation_counts),
                json.dumps([s[1] for s in styles]),*styles[0],
                "documented_tactical_profile" if documented else "roster_tactical_profile",manager,None,
                observed_formations.total(),json.dumps(sorted(tactical_sources)),
                documented[1] if documented else next(iter(sorted(formation_sources)),None),json.dumps(source_formations)))
            count=collections.Counter()
            local=set()
            squad_id=f"{cup}/{year}/{tid}"
            for pid,p in source_roster.items():
                card_id=f"{squad_id}/{pid}"
                name,dob=p["player_name"],p["dob"]
                aliases=names_by_id[pid]
                local.add(pid)
                identities.setdefault(pid,(pid,name,dob,NATIONS[team],json.dumps(aliases,ensure_ascii=False)))
                winner_stats=next((verified[edition,team,norm(alias)] for alias in aliases if (edition,team,norm(alias)) in verified),None)
                matched_goals=max(recorded_goals[team][norm(alias)] for alias in aliases)
                goals=winner_stats[1] if winner_stats else matched_goals
                stats=match_stats[pid]
                complete=bool(fixtures) and covered==len(fixtures)
                appearances=(stats["apps"],goals) if complete else winner_stats
                minute_total_known=(complete or bool(winner_stats and stats["apps"]==winner_stats[0])) and stats["time_rows"]==stats["apps"]
                pos,ovr,(tier,low,high),attributes,matched,award,position_basis,position_evidence,review=rate(
                    p,int(edition[:4]),appearances,goals,len(fixtures),finish,cup,refs,cache,stats,match_roles[pid],
                    reviewed_positions.get(card_id))
                player_position=LINES[pos[0]]
                # Preserve source grouping for wingers and wide midfielders when published as midfielders.
                if pos[0] in ("LW","RW","LM","RM") and p["base_position"] in ("MF","FW"):
                    player_position=p["base_position"]
                count[player_position]+=1
                apps=appearances[0] if appearances else stats["apps"]
                count["apps"]+=apps>0
                # A finals roster supports squad-level familiarity. No co-appearance
                # or minutes are inferred from call-ups.
                records["player_editions"].append((year,tid,pid,apps,stats["starts"],
                    int(bool(fixtures) and (appearances is None or apps>0))))
                coverage={"appearances":int(appearances is not None),"goals":int(winner_stats is not None or bool(fixtures)
                    and goal_coverage[team]==len(fixtures)),"assists":int(complete and stats["assist_rows"]==stats["apps"] and stats["apps"]>0),
                    "minutes":int(minute_total_known),
                    "starts":int(complete or bool(winner_stats and stats["apps"]==winner_stats[0]))}
                display_pos=[{"CDM":"DM","CAM":"AM"}.get(r,r) for r in pos]
                modeled=position_basis=="base_fallback"
                source=review[1] if review else next(iter(sorted(sources)),UEFA if winner_stats else RESULTS)
                if match_roles[pid]:
                    position_evidence=next(r[3] for r in appearances_recorded if r[1]==pid and r[2].role)
                cards.append(dict(
                    competition=cup,squad_id=squad_id,card_id=card_id,edition=label,edition_status="completed",
                    team_name=team,team_code=NATIONS[team],edition_year=year,team_id=tid,player_id=pid,player_name=name,
                    date_of_birth=dob,nationality_code=NATIONS[team],position=player_position,detailed_positions=json.dumps(display_pos),
                    shirt_numbers=json.dumps([int(p["shirt_number"])] if number(p["shirt_number"]) else []),
                    club_at_tournament=p["club"],appearances=apps,starts=stats["starts"],minutes_played=stats["minutes"],
                    goals=goals,recorded_assists=stats["assists"],recorded_red_cards=stats["reds"],
                    awards=json.dumps([review[2]] if review and review[2] else ["Edition distinction"] if award else []),
                    ovr=ovr,**dict(zip(ATTRS,attributes)),
                    goalkeeping=max(1,min(99,ovr+2)) if player_position=="GK" else 0,
                    rating_method="performance_estimate",rating_source=source,rating_source_edition=int(edition[:4]),
                    rating_snapshot=label,estimated_attributes=json.dumps([*ATTRS,*(["goalkeeping"] if player_position=="GK" else [])]),
                    roster_sources=json.dumps([p["evidence_url"]] if p["position_source"]=="verified_match_addition"
                                              else ["tournament_squad_export",*([p["identity_evidence"]]
                                                if "identity_evidence" in p.keys() else [])]),
                    played_in_edition=int(bool(apps or goals)),ovr_is_modeled=1,
                    card_timeline_status="known_timeline" if minute_total_known and apps else "partial_timeline" if apps or goals else "no_recorded_appearance",
                    position_is_estimated=int(modeled),historical_position="UNK" if modeled else player_position,
                    draft_roster_status="recorded_appearance" if apps or goals else "documented_roster",
                    historical_stat_coverage=json.dumps(coverage),positions=json.dumps(display_pos),
                    position_basis=position_basis,position_evidence=position_evidence,
                    tier=tier,game_ovr=ovr,tier_min=low,tier_max=high,
                    game_rating_basis="reviewed_edition_performance" if review else "documented_edition_distinction" if award
                                     else "identity_matched_catalog_and_edition" if matched else "career_and_edition_estimate",
                    game_rating_evidence=source,rating_provisional=int(not matched and not award and not review and appearances is None),
                ))
            squads.append(dict(competition=cup,squad_id=squad_id,edition_year=year,edition=label,edition_status="completed",
                team_id=tid,team_name=team,team_code=NATIONS[team],played_matches=len(fixtures),roster_coverage="documented_squad",
                stage_reached="finals" if fixtures else "withdrawn",documented_players=len(players)+len(additions),
                draft_cards=len(local),excluded_cards=len(players)+len(additions)-len(local),
                goalkeepers=count["GK"],defenders=count["DF"],midfielders=count["MF"],
                forwards=count["FW"],cards_with_appearance=count["apps"],sides_with_partial_timelines=len(fixtures)-covered))
    for tid,names in team_aliases.items():
        ordered=sorted(names)
        name="Germany" if "Germany" in names else "Yugoslavia" if "Yugoslavia" in names else ordered[0]
        records["teams"].append((tid,name,tid[4:],tid[4:],json.dumps(ordered)))
    records["players"]=list(identities.values())
    for table,index in [("chemistry_links",shared),("edition_chemistry_links",edition_shared)]:
        records[table]=[(*k,v["overlap"],v["matches"],v["unknown"]) for k,v in sorted(index.items())]
    records["game_draft_cards"]=[tuple(p.values()) for p in cards]
    records["game_draft_squads"]=[tuple(s.values()) for s in squads]
    if missing_ids := reviewed_positions.keys()-{p["card_id"] for p in cards}:
        raise ValueError(f"Historical positions reference unknown cards: {sorted(missing_ids)}")
    target=DB/(cup+".sqlite")
    temp=target.with_suffix(".sqlite.tmp")
    temp.unlink(missing_ok=True)
    with sqlite3.connect(temp) as db:
        create_tables(db,cards,squads)
        for table,values in records.items():
            pack(db,table,values)
        assert db.execute("PRAGMA quick_check").fetchone()[0]=="ok"
    temp.replace(target)
    print(cup,len(editions),"editions",len(squads),"squads",len(cards),"cards",len(records["matches"]),"matches",
          "unverified positions",sum(p["position_is_estimated"] for p in cards),
          "known appearance totals",sum(json.loads(p["historical_stat_coverage"])["appearances"] for p in cards))

def load_copa_position_evidence(path):
    reviewed = {}
    for card_id, positions, source in json.loads(path.read_text()):
        if (not positions or not set(positions) <= DETAIL.keys() | {"DM", "AM"}
                or ("GK" in positions and positions != ["GK"])
                or not source.startswith("https://") or card_id in reviewed):
            raise ValueError(f"Invalid historical position evidence for {card_id}")
        reviewed[card_id] = (positions, source)
    return reviewed

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rosters",type=Path)
    parser.add_argument("matches",type=Path)
    parser.add_argument("uefa_winners",type=Path)
    parser.add_argument("--match-sheets",type=Path,required=True,
        help="Directory of UEFA and RSSSF mirror caches and the two 11footy databases")
    parser.add_argument("--competition",choices=("euro","copa"),help="Rebuild just one cup catalog")
    args=parser.parse_args()
    results=rows(args.matches/"results.csv")
    scorers=collections.defaultdict(list)
    for row in rows(args.matches/"goalscorers.csv"): scorers[key(row)].append(row)
    shootouts={key(row):row["winner"] for row in rows(args.matches/"shootouts.csv")}
    refs=previous_cards()
    euro,verified=verified_euro(args.uefa_winners) if args.competition!="copa" else ({},{})
    for cup,stem,prefix,winners,apps in [
        ("euro","euros_1960_2024","euro",euro,verified),
        ("copa","copa_america_1916_2024","copa",COPA_WINNERS,{}),
    ]:
        if args.competition and cup!=args.competition:
            continue
        teams,players,cache=load_rosters(args.rosters,stem,prefix)
        final_sheets=dict(footy_sheets(args.match_sheets,"EURO" if cup=="euro" else "COPA",NATIONS))
        evidence=dict(uefa_sheets(args.match_sheets/"uefa") if cup=="euro" else
                      read_south_american_reports(args.match_sheets/"rsssf"))
        sheets={**final_sheets,**evidence} if cup=="euro" else {**evidence,**final_sheets}
        formation_sheets={**evidence,**{key:side for key,side in final_sheets.items() if side.formation}}
        finishes=dict(copa_round_robin_finishes(args.match_sheets/"rsssf")) if cup=="copa" else {}
        reviewed_positions=load_copa_position_evidence(DB/"reference/copa-position-evidence.json") if cup=="copa" else {}
        build(cup,teams,players,results,scorers,shootouts,winners,apps,refs,cache,sheets,formation_sheets,finishes,
              reviewed_positions)

if __name__=="__main__":
    main()
