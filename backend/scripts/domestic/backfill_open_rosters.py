"""Compile open historical squad supplements from local copies of the source material."""

import argparse
import csv
import re
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import quote, unquote

from extend_history import ROOT, alias_table, lookup, stable
from historical_players import birthdate, roster_positions
from profiles import normalized

OPEN_RELEASE = "https://github.com/florentfougeres/OpenFootballBase-Data/releases/tag/data-1.43.2"
WIKIPEDIA = "https://en.wikipedia.org/wiki/"
FRENCH_WIKI = "https://fr.wikipedia.org/wiki/"
ENGLISH_CLUBS = {
    "accrington": ("Accrington F.C.", "Accrington F.C."),
    "blackburn": ("Blackburn Rovers", "Blackburn Rovers F.C."),
    "bolton": ("Bolton Wanderers", "Bolton Wanderers F.C."),
    "derby": ("Derby County", "Derby County F.C."),
    "notts": ("Notts County", "Notts County F.C."),
    "stoke": ("Stoke City", "Stoke F.C."),
    "villa": ("Aston Villa", "Aston Villa F.C."),
    "west-brom": ("West Bromwich Albion", "West Bromwich Albion F.C."),
}
FOUNDING_ALIASES = {
    ("Blackburn Rovers", "William Townley"): "Billy Townley",
    ("Blackburn Rovers", "James Brown"): "Jimmy Brown",
    ("Bolton Wanderers", "David Weir"): "Davie Weir",
    ("West Bromwich Albion", "George Woodhall"): "Spry Woodhall",
}
LEAGUES = {
    "premier-league": ("england", "GB", ("First Division", "Premier League")),
    "la-liga": ("spain", "ES", ("La Liga", "Primera División")),
    "serie-a": ("italy", "IT", ("Serie A",)),
    "bundesliga": ("germany", "DE", ("Bundesliga",)),
    "ligue-1": ("france", "FR", ("Ligue 1", "Division 1")),
}
CLUB_ALIASES = {
    "Deportivo Alavés": "CD Alaves", "CD Numancia Soria": "CD Numancia",
    "Rayo Vallecano Madrid": "Rayo Vallecano", "CE Sabadell FC": "Sabadell",
    "Olympique Lyonnais": "Olympique Lyon", "Girondins de Bordeaux": "Girondins Bordeaux",
}
FIELDS = "year club player birth role apps goals source source_id full country starts assists raw_position role_basis wikidata_id transfermarkt_id role_source".split()


def reviewed_page(path):
    from bs4 import BeautifulSoup

    page = BeautifulSoup(path.read_bytes(), "html.parser")
    for ref in page.select("sup.reference"):
        ref.decompose()
    return page


def page_tables(page):
    for table in page.select("table.wikitable"):
        yield [[cell.get_text(" ", strip=True) for cell in row.find_all(["td", "th"], recursive=False)]
               for row in table.find_all("tr")]


def source_row(year, club, player, role, apps, goals, source, **evidence):
    return dict(year=year, club=club, player=player, role=role, raw_position=evidence.pop("raw_position", role),
                apps=apps, goals=goals, source=source, full=evidence.pop("full", player), **evidence)


def english_founding(raw):
    for file, (club, title) in ENGLISH_CLUBS.items():
        page = reviewed_page(raw / f"{file}-1888.html")
        table = next(rows for rows in page_tables(page) if rows[0][:3] == ["Pos.", "Name", "League"])
        source = WIKIPEDIA + quote(f"1888–89 {title} season".replace(" ", "_")) + "#Appearances"
        for row in table[2:]:
            if len(row) == 8 and row[2].isdigit() and int(row[2]) and roster_positions(row[0], 1888):
                role, player, apps, goals = row[:4]
                yield source_row(1888, club, player, role, int(apps), int(goals), source, starts=int(apps),
                                 full=FOUNDING_ALIASES.get((club,player),player))


def french_founding(raw):
    page = reviewed_page(raw / "france-early-wiki.html")
    table = next(rows for rows in page_tables(page) if rows[0][:3] == ["Joueur", "Nationalité", "Poste"])
    source = FRENCH_WIKI + "Championnat_de_France_de_football_1932-1933#Champions_de_France"
    for player, nation, role, apps, goals in table[1:]:
        if apps.isdigit() and int(apps) <= 19 and roster_positions(role,1932):
            player = re.sub(r"\s*\([^)]*\)$", "", player)
            yield source_row(1932, "Olympique Lillois", player, role, int(apps), int(goals) if goals.isdigit() else None,
                             source, country=nation, starts=int(apps))
    page = reviewed_page(raw / "club-francais-1932.html")
    table = next(rows for rows in page_tables(page) if len(rows[0])==4 and rows[0][-1]=="Championnat")
    source = FRENCH_WIKI + "Saison_1932-1933_du_Club_fran%C3%A7ais#Effectif_de_la_saison"
    roles = {"G":"Gardien", "D":"Défenseur", "M":"Milieu", "A":"Attaquant"}
    for role, nation, player, record in (row for row in table[1:] if len(row) == 4):
        stats = re.fullmatch(r"(\d+) match(?:e?s)?(?:, (\d+) buts?)?", record)
        if stats and role in roles and int(stats[1]) > 0:
            yield source_row(1932, "Club Français", player, roles[role], int(stats[1]), int(stats[2] or 0),
                             source, raw_position=role, country=nation, starts=int(stats[1]))


def open_players(release, db, code):
    import duckdb

    country, country_code, divisions = LEAGUES[code]
    with duckdb.connect() as source:
        for name in ("stat_club", "club", "birth", "entity_wiki", "squad", "player_external_id"):
            files = str(release / name / "*.parquet").replace("'", "''")
            source.execute(f"CREATE VIEW {name} AS SELECT * FROM read_parquet('{files}')")
        rows = source.execute("""
            WITH roles AS (
              SELECT player_qid, CASE WHEN COUNT(DISTINCT position)=1 THEN MIN(position) END role,
                     CASE WHEN COUNT(DISTINCT nationality)=1 THEN MIN(nationality) END nation
              FROM squad WHERE COALESCE(position,'')<>'' AND COALESCE(player_qid,'')<>'' GROUP BY player_qid
            ), ids AS (
              SELECT transfermarkt_id, MIN(player_qid) player_qid FROM player_external_id
              WHERE regexp_full_match(transfermarkt_id,'[0-9]+') GROUP BY transfermarkt_id HAVING COUNT(*)=1
            )
            SELECT s.season,s.player,s.player_qid,s.division,s.apps,s.goals,s.assists,r.role,r.nation,
                   date.birth_date,id.transfermarkt_id,wiki.title,c.name_local,c.name_en,c.wikipedia_title,
                   c.transfermarkt_id,s.club
            FROM stat_club s JOIN club c ON c.wikidata_qid=s.club_qid
            JOIN roles r USING(player_qid)
            LEFT JOIN birth date ON date.player_qid=s.player_qid AND date.precision=11
            LEFT JOIN ids id ON id.player_qid=s.player_qid
            LEFT JOIN entity_wiki wiki ON wiki.qid=s.player_qid AND wiki.lang='en'
            WHERE c.country_iso=? AND s.division IN (SELECT unnest(?)) AND s.competition_group='League'
              AND regexp_full_match(s.season,'[0-9]{4}[-–/][0-9]{2,4}') AND left(s.season,4)<'2001'
              AND s.apps>0 AND r.role IS NOT NULL
            ORDER BY s.season,s.club,s.player_qid,s.seq
        """, [country_code,list(divisions)]).fetchall()
    per_edition = defaultdict(dict)
    for year, cid, name, games in db.execute("SELECT edition_year, team_id, team_name, played_matches FROM edition_teams WHERE edition_year<=2001"):
        per_edition[year-1][cid] = (name, games)
    aliases = {year:alias_table([dict(team_id=cid,team_name=club) for cid,(club,_) in teams.items()],country)
               for year,teams in per_edition.items()}
    for season,player,qid,division,apps,goals,assists,role,nation,born,tm,title,local,english,wiki,cid,label in rows:
        year = int(season[:4])
        if year not in per_edition or (division=="First Division" and year>=1992):
            continue
        teams = per_edition[year]
        matched = "tm:"+(cid or "")
        if matched not in teams:
            matches = {lookup(aliases[year],country,CLUB_ALIASES.get(n,n)) for n in (local,english,wiki,label) if n}
            matches.discard(None)
            if len(matches)!=1:
                continue
            matched = next(iter(matches))
        club, games = teams[matched]
        if 0<apps<=games:
            url = WIKIPEDIA+quote(title.replace(" ","_"))+"#Career_statistics" if title else OPEN_RELEASE
            yield source_row(year,club,player,role,apps,goals,url,assists=assists,birth=birthdate(born),
                             country=nation or "",role_basis="recorded_career_role",wikidata_id=qid,
                             transfermarkt_id=tm or "",source_id="wd:"+qid)


def write_rows(path, rows):
    groups = defaultdict(list)
    for row in rows:
        key = (row["year"],row["club"],row.get("wikidata_id") or normalized(row["player"]))
        groups[key].append(row)
    final = []
    for key, candidates in sorted(groups.items()):
        # A conflicting stat table does not establish a reliable club-season total.
        if len({(r["apps"],r["goals"],r.get("assists")) for r in candidates})!=1:
            continue
        row = candidates[0]
        row.setdefault("source_id",stable("open:",row["source"],normalized(row["player"])))
        final.append(row)
    if final:
        with path.open("w",encoding="utf-8",newline="") as f:
            writer=csv.DictWriter(f,fieldnames=FIELDS,lineterminator="\n")
            writer.writeheader()
            writer.writerows(final)
    print(path.name,len(final),"records",len({(r['year'],r['club']) for r in final}),"club seasons")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw",type=Path)
    parser.add_argument("release",type=Path,help="Unpacked OpenFootballBase release")
    parser.add_argument("--out",type=Path,default=ROOT/"db/reference/league-squad-supplements")
    parser.add_argument("--league",choices=LEAGUES)
    args=parser.parse_args()
    for code in ([args.league] if args.league else LEAGUES):
        with sqlite3.connect(f"file:{ROOT/'db'/(code+'.sqlite')}?mode=ro",uri=True) as db:
            rows=list(open_players(args.release,db,code))
        if code=="premier-league":
            rows.extend(english_founding(args.raw))
        if code=="ligue-1":
            rows.extend(french_founding(args.raw))
        write_rows(args.out/(code+".open.csv"),rows)


if __name__=="__main__":
    main()
