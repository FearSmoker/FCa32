"""Normalize pre-2012 domestic results, keeping actual calendars and format exceptions."""
import csv
import re
from collections import Counter, defaultdict
from datetime import date, timedelta
from html import unescape
from pathlib import Path

from profiles import normalized

ENGSOCCER = "https://github.com/jalapic/engsoccerdata"
FRANCE_MATRIX = "https://www.rsssf.org/tablesf/franfullhist.html"
ITALY_RESULTS = "https://www.rsssf.org/tablesi/ital{}.html"
WARTIME = {
    "england": set(range(1915, 1919)) | set(range(1939, 1946)),
    "spain": {1936, 1937, 1938},
    "italy": {1943, 1944},
    "germany": set(),
    "france": set(range(1939, 1945)),
}
INAUGURAL = {"england":1888,"spain":1928,"italy":1929,"germany":1963,"france":1932}
THREE_POINTS = {"england":1981,"spain":1995,"italy":1994,"germany":1995,"france":1994}

# Display names supplement the matching keys without erasing distinct historical clubs.
FRANCE_NAMES = {
    "OL. LILLOIS":"Olympique Lillois","LILLOIS":"Olympique Lillois","MARSEILLE":"Olympique Marseille",
    "RC PARIS":"Racing Club de France","SETE":"FC Sète","SC NIMES":"Sporting Club Nîmois","NIMES":"Sporting Club Nîmois",
    "EXCELSIOR":"Excelsior Roubaix","NICE":"OGC Nice","CLUB FRANCAIS":"Club Français","HYERES":"Hyères FC",
    "MULHOUSE":"FC Mulhouse","ANTIBES":"FC Antibes","CANNES":"AS Cannes","SOCHAUX":"FC Sochaux",
    "MONTPELLIER":"SO Montpellier","CA PARIS":"CA Paris","RENNES":"Stade Rennais","FIVES":"SC Fives",
    "RED STAR":"Red Star","METZ":"FC Metz","ALES":"Olympique Alès","ST-ETIENNE":"AS Saint-Étienne",
    "STRASBOURG":"RC Strasbourg","LENS":"RC Lens","VALENCIENNES":"Valenciennes FC","ROUBAIX":"RC Roubaix","CO ROUBAIX":"CO Roubaix-Tourcoing","ROUBAIX-T.":"CO Roubaix-Tourcoing",
}
FRANCE_CSV_NAMES = {"Lille":"LOSC Lille","Bordeaux":"Girondins Bordeaux","PSG":"Paris Saint-Germain",
    "St Etienne":"AS Saint-Étienne","St Etienne ":"AS Saint-Étienne","Paris SG":"Paris Saint-Germain",
    "Le Havre":"Le Havre AC","Marseille":"Olympique Marseille","Lyon":"Olympique Lyon",
    "Montpellier":"Montpellier HSC","Nantes":"FC Nantes","Nice":"OGC Nice","Rennes":"Stade Rennais",
    "Sochaux":"FC Sochaux","Auxerre":"AJ Auxerre","Cannes":"AS Cannes","Strasbourg":"RC Strasbourg",
    "Monaco":"AS Monaco","Lens":"RC Lens","Metz":"FC Metz","Lyon ":"Olympique Lyon",
    "Bastia":"SC Bastia","Martigues":"FC Martigues","Caen":"SM Caen"}
NAMES = {
    "france":{"caparisalt":"CA Paris","redstarolympique":"Red Star","redstarolympiqueaudonien":"Red Star",
        "ascannesgrasse":"AS Cannes","stadebrest":"Stade Brestois","brestarmoriquefc":"Stade Brestois",
        "matraracing":"Racing Club de France","lilleosc":"LOSC Lille","staderennes":"Stade Rennais",
        "montpellierlapailladesc":"Montpellier HSC","stadeolympiquemontpellierain":"SO Montpellier",
        "usvalenciennesanzin":"Valenciennes FC","fcsete":"FC Sète","nancylorraine":"AS Nancy-Lorraine","olympiquedemarseille":"Olympique Marseille",
        "clubfrancaisparis":"Club Français","scfiveslille":"SC Fives","rcparis":"Racing Club de France",
        "nimesolympique":"Nîmes Olympique","setefc":"FC Sète","redstarfc93":"Red Star",
        "fcnancy":"FC Nancy","fcroubaix":"RC Roubaix","psg":"Paris Saint-Germain"},
    "italy":{"ambrosiana":"Inter Milan","ambrosianainter":"Inter Milan","internazionale":"Inter Milan",
        "inter":"Inter Milan","genova1893":"Genoa CFC","genova":"Genoa CFC","genoa1893":"Genoa CFC",
        "genoa":"Genoa CFC","milan":"AC Milan","milano":"AC Milan","juventus":"Juventus FC",
        "roma":"AS Roma","lazio":"SS Lazio","lazioroma":"SS Lazio","sssslazio":"SS Lazio","verona":"Hellas Verona","salernitana":"US Salernitana","bologna":"Bologna FC","torino":"Torino FC",
        "napoli":"SSC Napoli","fiorentina":"ACF Fiorentina","alessandria":"US Alessandria",
        "propatria":"Pro Patria","sampdoria":"UC Sampdoria","lucchese":"Lucchese"},
    "germany":{"1fckoln":"1. FC Köln","fckoln":"1. FC Köln","bayernmunich":"Bayern München",
        "bormonchengladbach":"Borussia Mönchengladbach","borussiamgladbach":"Borussia Mönchengladbach",
        "borussiamonchengladbach":"Borussia Mönchengladbach",
        "1fcnurnberg":"1. FC Nürnberg","bayerleverkusen":"Bayer 04 Leverkusen",
        "bayer04leverkusen":"Bayer 04 Leverkusen","herthabscberlin":"Hertha BSC",
        "fcschalke04":"FC Schalke 04","schalke04":"FC Schalke 04","hsv":"Hamburger SV"},
    "spain":{"atleticomadrid":"Atlético de Madrid","atleticoaviacion":"Atlético de Madrid",
        "atleticodemadrid":"Atlético de Madrid","athleticbilbao":"Athletic Club","athleticclub":"Athletic Club",
        "espanolbarcelona":"Espanyol","espanyolbarcelona":"Espanyol","irun":"Real Unión",
        "realunionirun":"Real Unión","fcbarcelona":"FC Barcelona","barcelona":"FC Barcelona"},
    "england":{"newcastleutd":"Newcastle United","manchesterutd":"Manchester United",
        "sheffieldweds":"Sheffield Wednesday","wolverhampton":"Wolverhampton Wanderers",
        "wolverhamptonw":"Wolverhampton Wanderers","wolves":"Wolverhampton Wanderers",
        "nottsco":"Notts County","wba":"West Bromwich Albion","qpr":"Queens Park Rangers",
        "arsenalfc":"Arsenal","hotspurtottenham":"Tottenham Hotspur",
        "brightonandhovealbion":"Brighton and Hove Albion"},
}


def name(country, value):
    value = value.strip()
    if country == "france":
        value = FRANCE_NAMES.get(value, FRANCE_CSV_NAMES.get(value, value))
    return NAMES[country].get(normalized(value),value)


def row(home, away, hg, ag, when="", stage="league", source=ENGSOCCER, round_number=None):
    return dict(home=home,away=away,hg=int(hg),ag=int(ag),date=when,phase=stage,source=source,round=round_number)


def matrix_sections(path):
    text=unescape(re.sub(r"<[^>]*>","",path.read_text(encoding="latin1")))
    years=re.split(r"(?m)^ *([12]\d{3})-[12]\d{3}\s*$",text)
    return {int(year):body for year,body in zip(years[1::2],years[2::2])}


def france_matrix(path, year):
    body=matrix_sections(path)[year]
    fixtures=[]
    grid=[]
    for line in body.splitlines()+[""]:
        match=re.match(r"\s*(.+?)\s+((?:(?:\d+-\d+|\*\*\*)\s*)+)$",line)
        parts=match[2].split() if match else []
        if "***" in parts:
            grid.append((name("france",match[1]),parts))
        elif grid:
            count=len(grid)
            if any(len(cells)!=count for _,cells in grid):
                raise ValueError(f"Non-square France matrix: {year}, {count} rows")
            phase=f"group_{chr(97+len(fixtures)//90)}" if year==1932 else "league"
            for home, cells in grid:
                for (away,_), score in zip(grid,cells):
                    if score=="***":
                        if home!=away: raise ValueError(f"France diagonal {year} {home} {away}")
                        continue
                    fixtures.append(row(home,away,*score.split("-"),stage=phase,source=FRANCE_MATRIX))
            grid=[]
    if year==1932:
        fixtures.append(row("Olympique Lillois","AS Cannes",4,3,"1933-05-14","final",FRANCE_MATRIX))
    return fixtures


def italy_rsssf(path, year):
    url=ITALY_RESULTS.format(f"{(year+1)%100:02d}")
    start=path.read_text(encoding="latin1").split("<pre>",1)[1].split("</pre>",1)[0]
    text=unescape(re.sub(r"<[^>]*>","",start))
    month=dict(zip("gen feb mar apr mag giu lug ago set ott nov dic".split(),range(1,13)))
    fixtures=[]
    day=None
    for line in text.splitlines():
        header=re.match(r"\s*(\d+)a GIORNATA\s+(\d+)(?:/\d+)?\s+(\w+)\s+(\d{4})",line)
        if header:
            rnd,d,m,y=header.groups()
            day=date(int(y),month[m.lower()[:3]],int(d)).isoformat()
            continue
        game=re.match(r"^([A-Za-z][A-Za-z .'-]+?)\s*-\s*([A-Za-z][A-Za-z .'-]*?)\s+(\d+)\s*-\s*(\d+)",line)
        if game and day:
            home,away,h,a=game.groups()
            fixtures.append(row(name("italy",home),name("italy",away),h,a,day,source=url,round_number=int(rnd)))
    return fixtures


def german_reunification(path, original):
    columns=["VfB Stuttgart","Borussia Dortmund","Eintracht Frankfurt","1. FC Kaiserslautern","1. FC Köln",
        "1. FC Nürnberg","Bayer 04 Leverkusen","Karlsruher SC","Werder Bremen","Bayern München",
        "Borussia Mönchengladbach","Hamburger SV","FC Schalke 04","Dynamo Dresden","VfL Bochum",
        "SG Wattenscheid 09","Stuttgarter Kickers","Hansa Rostock","MSV Duisburg","Fortuna Düsseldorf"]
    source="https://www.rsssf.org/tablesd/duit92.html"
    text=path.read_text(encoding="latin1")
    by_pair={(normalized(game["home"]),normalized(game["away"])):game["date"] for game in original}
    grid=[]
    for line in text.splitlines():
        cells=line.split()
        if len(cells)!=21 or "xxx" not in cells:
            continue
        grid.append(cells[1:])
    if len(grid)!=20:
        raise ValueError(f"Germany 1991/92 matrix shape: {len(grid)}")
    fixtures=[]
    for home,cells in zip(columns,grid):
        for away,score in zip(columns,cells):
            if score!="xxx":
                when=by_pair.get((normalized(home),normalized(away)),"")
                fixtures.append(row(home,away,*score.split("-"),when,source=source))
    return fixtures


def france_1994(path):
    rows=[]
    with path.open(encoding="cp1252",newline="") as stream:
        for v in csv.DictReader(stream):
            if not v.get("FTHG","").isdigit():
                continue
            d,m,y=map(int,v["Date"].split("/"))
            rows.append(row(name("france",v["HomeTeam"]),name("france",v["AwayTeam"]),v["FTHG"],v["FTAG"],
                date(1900+y if y<100 else y,m,d).isoformat(),source="https://www.football-data.co.uk/mmz4281/9495/F1.csv"))
    return rows


def organize(fixtures):
    """Use recorded rounds where complete, otherwise group actual dates without double-booking clubs."""
    if all(item["round"] is not None for item in fixtures):
        return
    phases = defaultdict(list)
    for item in fixtures:
        phases[item["phase"]].append(item)
    counter=defaultdict(list)
    for phase, items in phases.items():
        if phase=="final":
            continue
        if all(item["date"] for item in items):
            for item in sorted(items,key=lambda match: (match["date"], match["home"],match["away"])):
                when=date.fromisoformat(item["date"])
                # Friday through Thursday approximates a calendar matchweek without altering kickoff dates.
                period=when-timedelta(days=(when.weekday()+3)%7)
                counter[period.isoformat()].append(item)
        else:
            for item in items:
                counter[""].append(item)
    rnd=0
    for _,items in sorted(counter.items()):
        slots=[]
        for item in items:
            pair={item["home"],item["away"]}
            for local, used in enumerate(slots):
                if not pair&used:
                    used.update(pair)
                    break
            else:
                local=len(slots)
                slots.append(pair)
            item["round"]=rnd+local+1
        rnd+=len(slots)
    for match in phases.get("final",[]):
        rnd+=1
        match["round"]=rnd


def csv_fixtures(folder, country):
    seasons=defaultdict(list)
    filename=folder/(country+".csv")
    with filename.open(encoding="utf-8-sig",newline="") as handle:
        for src in csv.DictReader(handle):
            first=int(src["Season"])
            if src["tier"]!="1" or first>=2012 or first in WARTIME[country]:
                continue
            if not src["hgoal"].isdigit() or not src["vgoal"].isdigit():
                continue
            when=src["Date"]
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}",when) or when==f"{first+1}-07-01":
                when=""
            h,a=[name(country,src[k]) for k in ("home","visitor")]
            seasons[first].append(row(h,a,src["hgoal"],src["vgoal"],when))
    if country=="france":
        for first in range(1932,1939):
            seasons[first]=france_matrix(folder/"france-rsssf.html",first)
        old=seasons[1946]
        seasons[1946]=france_matrix(folder/"france-rsssf.html",1946)
        dates={(normalized(g["home"]),normalized(g["away"]),g["hg"],g["ag"]):g["date"] for g in old}
        for g in seasons[1946]:
            g["date"]=dates.get((normalized(g["home"]),normalized(g["away"]),g["hg"],g["ag"]),"")
        seasons[1994]=france_1994(folder/"F1-1994.csv")
        seasons[2006].append(row("FC Nantes","Toulouse FC",0,0,"2007-05-19",
            source="https://www.legifrance.gouv.fr/ceta/id/CETATEXT000019427811"))
    if country=="spain":
        known={(m["home"],m["away"]) for m in seasons[1979]}
        clubs=set(x for pair in known for x in pair)
        missing=[(h,a) for h in clubs for a in clubs if h!=a and (h,a) not in known]
        if len(missing)!=1 or not all(needle in club.lower() for needle,club in zip(("mal","salam"),missing[0])):
            raise ValueError("Unexpected missing La Liga 1979/80 fixture")
        record=row(*missing[0],0,3,"1980-04-27",source="https://126goals.com/historiales/espana/temporadas/1979-80-primera")
        for item in seasons[1979]:
            if "malaga" in item["home"].lower() and "almer" in item["away"].lower():
                item["not_played"]=True
        seasons[1979].append(record)
        # The 1986/87 division split followed the standard home-and-away phase.
        raw=list(csv.DictReader(filename.open(encoding="utf-8-sig")))
        tags={(name(country,v["home"]),name(country,v["visitor"]),v["Date"]):v["group"] for v in raw
              if v["Season"]=="1986" and v["round"]!="league"}
        for item in seasons[1986]:
            tag=tags.get((item["home"],item["away"],item["date"]))
            if tag and tag!="NA": item["phase"]="split_"+normalized(tag)
    if country=="germany":
        seasons[1991]=german_reunification(folder/"germany-92.html",seasons[1991])
    if country=="italy":
        for year in (1946,1947):
            matches=italy_rsssf(folder/f"italy-{(year+1)%100:02d}.html",year)
            seasons[year]=[m for m in matches if year!=1947 or not {m["home"],m["away"]}&{"Cremonese","Prato","Parma"}]
        # The CSV has reversed home sides in these three matches.
        for year,when,hg,ag in ((1952,"1953-05-03",3,2),(1965,"1966-01-23",3,1),(1965,"1965-11-21",0,2)):
            match=next(m for m in seasons[year] if (m["date"],m["hg"],m["ag"])==(when,hg,ag)
                and {normalized(m["home"]),normalized(m["away"])} in (
                    {"propatria","novaracalcio"},{"bolognafc","cagliaricalcio"},{"torinofc","juventusfc"}))
            match.update(home=match["away"],away=match["home"],hg=ag,ag=hg,source=ITALY_RESULTS.format((year+1)%100))
    missing=set(range(INAUGURAL[country],2012))-WARTIME[country]-seasons.keys()
    if missing or any(not games for games in seasons.values()):
        raise ValueError(f"{country} missing scheduled seasons: {sorted(missing)}")
    for first,fixtures in sorted(seasons.items()):
        if country=="france" and 1945<=first<=1966:
            historic={"Toulouse FC":"Toulouse FC (1937–1967)","AS Nancy":"FC Nancy",
                "Stade Red Star":"Stade Français Red Star"}
            if first<1955:
                historic["RC Roubaix"]="CO Roubaix-Tourcoing"
            for item in fixtures:
                for side in ("home","away"):
                    item[side]=historic.get(item[side],item[side])
        if first==1945 and country=="italy":
            # The post-war Alta Italia/Centro-Sud divisions fed a separate eight-club championship group.
            for item in fixtures:
                if item["date"]>="1946-04-28":
                    item["phase"]="championship"
        organize(fixtures)
        yield first,fixtures
