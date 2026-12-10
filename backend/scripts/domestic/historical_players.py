"""Read legacy player-season sources and matching lineup evidence without inventing stats."""
import csv
import io
import json
import re
from collections import Counter, defaultdict
from datetime import datetime
from zipfile import ZipFile

from historical_results import name
from profiles import normalized

FOOTY_RELEASE="https://github.com/fm-devlab/11footy-dataset/releases/tag/11footy-2026-11-10"
ENGLISH_GUIDE="https://www.historical-lineups.com/english-first-division/player-guide-1949-1989.html"
GERMAN_GUIDE="https://www.historical-lineups.com/wp-content/uploads/2024/07/Bundesliga-Player-Guide-1963-2023-1.pdf"
PL_HISTORY="https://github.com/ethankaufman/PL-History-Dashboard"
ITALIAN_ARCHIVE="https://ore15.it/presenze-serie-a"
SPANISH_ARCHIVE="https://zenodo.org/records/7341037"
FRENCH_ARCHIVE="https://www.historical-lineups.com/french-first-division/seasons-1950-to-1959/season-1949-50.html"
FOOTY_FILES={"england":"england.premier-league","spain":"spain.la-liga","italy":"italy.serie-a",
    "germany":"germany.bundesliga","france":"france.ligue-1"}


def num(value):
    return int(value) if value not in ("",None) else None


def season_name(value):
    surname,sep,rest=value.partition(", ")
    if sep:
        names=re.sub(r"\s*\([^)]*\)","",rest).strip().split()
        return (names[0]+" "+surname, " ".join(names)+" "+surname) if names else (surname,surname)
    return re.sub(r"\s*\([^)]*\)","",value).strip(),value


def birthdate(value):
    try:
        return datetime.strptime(value,"%d.%m.%Y").date().isoformat() if "." in value else (
            datetime.strptime(value[:10],"%Y-%m-%d").date().isoformat())
    except (ValueError,TypeError):
        return ""


def item(year,club,player,birth,role,apps,goals,source,source_id="",full="",**stats):
    return dict(year=year,club=club,player=player,birth=birth,role=role,apps=apps,goals=goals,source=source,
                source_id=source_id,full=full or player,**stats)


def guide(path,country,start,stop,source):
    previous=""
    person=None
    for line in path.read_text().splitlines():
        line=line.strip()
        born=re.match(r"^\*\s*(\d{2}\.\d{2}\.\d{4})(?:\s*,\s*(.*))?",line)
        if born:
            display,full=season_name(previous)
            role=re.sub(r"^\s*\d+\s*A,?\s*","",born.group(2) or "")
            person=(display,birthdate(born[1]),role,full)
            continue
        season=re.match(r"^(\d{4})[\-–]\d{2}\s+(\d+)\s+(\d+)\s+(.+)$",line)
        if season:
            year,apps,goals,club=season.groups()
            year,apps,goals=int(year),int(apps),int(goals)
            if person and apps and start<=year<=stop and not re.search(r"(?:^|\s)(?:OL|GDR|2BL)\b",club):
                display,birth,role,full=person
                yield item(year,name(country,club),display,birth,role,apps,goals,source,full=full)
            continue
        if line and not line.isnumeric() and not line.startswith("*"):
            previous=line


def premier(path):
    with path.open(encoding="utf-8-sig",newline="") as stream:
        for p in csv.DictReader(stream):
            year=int(p["season"][:4])
            if 1992<=year<=2000 and int(p["appearances"])>0:
                yield item(year,p["club"],p["player"],birthdate(p["birth_date"]),p["position"],
                    int(p["appearances"]),num(p["goals"]),PL_HISTORY,"pl:"+p["player_id"],
                    assists=num(p["assists"]),minutes=num(p["minutes"]),red=num(p["red_cards"]),
                    country=p["nationality"])


def serie_a(path):
    with path.open(encoding="utf-8-sig",newline="") as stream:
        for p in csv.DictReader(stream):
            year=int(p["stagione"][:4])
            apps=num(p["pres"])
            if year>=2001 or not apps:
                continue
            words=p["giocatore"].split()
            boundary=next((i for i,word in enumerate(words) if not word.isupper()),len(words))
            full=" ".join(words[boundary:]+[word.title() for word in words[:boundary]])
            role={"P":"Goalkeeper","D":"Defender","C":"Midfielder","A":"Forward"}.get(p["ruolo"],"")
            subs=num(p["sub"])
            yield item(year,name("italy",p["squadra"]),full,birthdate(p["data_nascita"]),role,apps,
                num(p.get("gf")),ITALIAN_ARCHIVE,starts=apps-subs if subs is not None else apps if year<1965 else None,
                minutes=90*apps if year<1965 else None,red=num(p.get("esp")),country=p["nazione"])


def zip_records(archive, name):
    with archive.open(name+".csv") as f:
        yield from csv.DictReader(io.TextIOWrapper(f,encoding="utf-8-sig"))


def spanish_season(path, collected):
    """Add the 2000/01 lineups to the same match and stint indexes as the later feed."""
    data=json.loads(path.read_text())
    people={p["href"]:p for p in data["players"]}
    season="zenodo-2000"
    collected["years"][season]=2000
    stints=defaultdict(lambda:Counter())
    goals_complete=Counter()
    for day in data["rounds"]:
        for match in day["matches"]:
            mid=match["id"]
            record=dict(season_id=season,matchday=day["number"].split()[-1],stage="league",
                        local_date=match["date_time"][:10])
            for side,score in zip(("home","away"),match["result"]):
                club=match[side+"_team"]
                club_id="zenodo:"+club
                collected["clubs"][club_id]=name("spain",club)
                record[side+"_team_id"]=club_id
                record[side+"_goals"]=str(score)
                record[side+"_formation"]=match.get(side+"_tactic","")
                events=[e for e in match["events"] if e["team"]==side]
                goals=Counter(e["player"] for e in events if e["type"] in
                              ("Goal","Goal from penalty","Free-kick goal"))
                own=sum(e["type"]=="Own goal" for e in events)
                goals_complete[club_id]+=int(sum(goals.values())+own!=score)
                on={e["player"]:e["minute"] for e in events if e["type"]=="Comes on"}
                off={e["player"]:e["minute"] for e in events if e["type"] in
                     ("Goes off","Red card","2nd yellow card leads to red card")}
                lineup=set(match[side+"_lineup"])
                for href in sorted(lineup|on.keys()):
                    player_id="zenodo:"+href
                    started=href in lineup
                    enter=0 if started else min(90,on[href])
                    left=min(90,off.get(href,90))
                    minutes=max(0,left-enter)
                    stints[club_id,href].update(apps=1,starts=int(started),minutes=minutes,goals=goals[href])
                    collected["lineups"][mid].append(dict(player_id=player_id,team_id=club_id,
                        started=str(int(started)),minute_on=str(enter),minute_off=str(left),
                        minutes_played=str(minutes),sent_off=str(int(any(
                            e["player"]==href and "red card" in e["type"].lower() for e in events)))))
            collected["fixtures"][mid]=record
    for (club_id,href),stats in stints.items():
        p=people.get(href)
        if p:
            role=p["position"].partition("(")[2].rstrip(")")
            collected["stints"][2000].append(item(2000,collected["clubs"][club_id],p["name"],
                birthdate(p["dob"]),role,stats["apps"],None if goals_complete[club_id] else stats["goals"],
                SPANISH_ARCHIVE,"ff:zenodo:"+href,full=p["fullname"],minutes=stats["minutes"],
                starts=stats["starts"],country=p["country"]))


FRANCE_1950_NAMES={
    "Football Club des Girondins de Bordeaux":"Girondins Bordeaux",
    "Girondins de Bordeaux":"Girondins Bordeaux","Girdondins de Bordeaux":"Girondins Bordeaux",
    "Racing Club de Lens":"RC Lens","Lille Olympique Sporting Club":"LOSC Lille","Lille OSC":"LOSC Lille",
    "Olympique de Marseille":"Olympique Marseille","Football Club de Metz":"FC Metz",
    "Stade Olympique Montpelliérain":"SO Montpellier","Football Club de Nancy":"FC Nancy",
    "Olympique Gimnaste Club de Nice":"OGC Nice","Racing Club de Paris":"Racing Club de France",
    "Stade Rennais Université Club":"Stade Rennais","Stade Rennais UC":"Stade Rennais",
    "Club Olympique Roubaix-Tourcoing":"CO Roubaix-Tourcoing",
    "Association Sportive de Saint-Etienne":"AS Saint-Étienne","AS Saint-Etienne":"AS Saint-Étienne",
    "Football Club de Sète":"FC Sète","Football Club Sochaux-Montbéliard":"FC Sochaux",
    "FC Sochaux-Montbéliard":"FC Sochaux","Racing Club de Strasbourg":"RC Strasbourg",
    "Racing de Strasbourg":"RC Strasbourg","Toulouse Football Club":"Toulouse FC","FC Toulouse":"Toulouse FC",
}
FRENCH_MATCH=r"^(.+?) v (.+?) (\d+)-(\d+)(?: |$)"
FRENCH_ROLES=("Goalkeeper","Right back","Centre half","Left back","Half back","Half back",
              "Outside right","Inside right","Centre forward","Inside left","Outside left")


def french_season(folder, collected):
    matches=["Weeks-01-121","Weeks-13-22-1","Weeks-23-34-2"]
    roster=(folder/"france-1950-teams.txt").read_text()
    aliases=defaultdict(dict)
    sections=re.split(r"^(.+)\nManager:.*$",roster,flags=re.M)[1:]
    for raw,details in zip(sections[::2],sections[1::2]):
        club=FRANCE_1950_NAMES.get(raw,raw)
        for surname,first,born in re.findall(r"^([^,\n]+), ([^\n(]+?) \(b\. (\d{2}\.\d{2}\.\d{4})",details,re.M):
            full=first+" "+surname
            for key in (surname,first[0]+" "+surname,full):
                aliases[club][normalized(key)]=(full,birthdate(born))
    season="french-1949"
    collected["years"][season]=1949
    staged=defaultdict(list)
    for index,file in enumerate(matches):
        text=(folder/(file+".txt")).read_text()
        headers=list(re.finditer(FRENCH_MATCH,text,re.M))
        weeks=list(re.finditer(r"^Week (\d+)",text,re.M))
        for number,score in enumerate(headers):
            stop=headers[number+1].start() if number+1<len(headers) else len(text)
            game=text[score.start():stop]
            home,away,*goals=score.groups()
            lines=game.splitlines()
            d=re.search(r"\b\d{1,2} [A-Z][a-z]+ 19[45]\d\b",lines[1])
            if not d:
                continue
            when=datetime.strptime(d[0],"%d %B %Y").date().isoformat()
            round_number=next((week[1] for week in reversed(weeks) if week.start()<score.start()),None)
            if round_number is None:
                continue
            lineups=[ln.partition(": ")[2] for ln in lines[2:] if re.match(r"^[^:]+: [^;]+; ",ln)
                     and not ln.startswith(("Scorer","Scorers","Notes"))]
            if len(lineups)<2:
                continue
            mid=f"french-1949-{index}-{number}"
            fixture=dict(season_id=season,matchday=round_number,stage="league",local_date=when)
            for side,raw,goals_scored,lineup in zip(("home","away"),(home,away),goals,lineups):
                club=FRANCE_1950_NAMES.get(raw,raw)
                club_id="french:"+club
                collected["clubs"][club_id]=club
                fixture[side+"_team_id"]=club_id
                fixture[side+"_goals"]=goals_scored
                fixture[side+"_formation"]="3-2-5"
                names=[re.sub(r"\s*\([^)]*\)","",part).strip() for part in re.split(r"[;,]",lineup)]
                for candidate,role in zip(names,FRENCH_ROLES):
                    if not candidate or candidate in ("?","unknown"):
                        continue
                    key=normalized(candidate)
                    full,born=aliases[club].get(key,(candidate,""))
                    player_id="french:"+normalized(full)+":"+born
                    staged[club,player_id,full,born].append(role)
                    collected["lineups"][mid].append(dict(player_id=player_id,team_id=club_id,
                        started="1",minute_on="0",minute_off="90",minutes_played="90",sent_off="0"))
            collected["fixtures"][mid]=fixture
    for (club,pid,player,born),positions in staged.items():
        dominant=Counter(positions).most_common(2)
        roles="/".join(role for role,n in dominant if n>=max(1,len(positions)//8))
        collected["stints"][1949].append(item(1949,club,player,born,roles,len(positions),None,
            FRENCH_ARCHIVE,"ff:"+pid,starts=len(positions)))


def footy_seasons(folder,country,season_start=None):
    file=folder/(FOOTY_FILES[country]+".zip")
    with ZipFile(folder/"11footy-players.zip") as p, ZipFile(file) as z:
        profiles={v["player_id"]:v for v in zip_records(p,"players")}
        metadata={}
        for v in zip_records(z,"seasons"):
            if v["season"].isdigit():
                year=int(v["season"])
                if year==season_start or (season_start is None and 2001<=year<2012):
                    metadata[v["season_id"]]=v
        years={key:int(v["season"]) for key,v in metadata.items()}
        clubs={t["team_id"]:name(country,t["name"]) for t in zip_records(z,"teams")}
        fixtures={r["match_id"]:r for r in zip_records(z,"matches") if r["season_id"] in years}
        if season_start is not None:
            for row in zip_records(z,"match_team_sheets"):
                match=fixtures.get(row["match_id"])
                if match and row["formation"]:
                    side="home" if row["team_id"]==match["home_team_id"] else "away"
                    match[side+"_formation"]=row["formation"]
        match_evidence=defaultdict(list)
        for r in zip_records(z,"match_players"):
            match=fixtures.get(r["match_id"])
            if match and (r["started"]=="1" or num(r["minutes_played"]) or num(r["minute_on"]) is not None):
                match_evidence[r["match_id"]].append(r)
        event_totals=defaultdict(Counter)
        credited=Counter()
        all_goals=Counter()
        for event in zip_records(z,"match_events"):
            if event["match_id"] not in fixtures:
                continue
            match=fixtures[event["match_id"]]
            kind=event.get("kind") or event.get("event_type")
            if kind in ("goal","penalty_goal","penalty_scored"):
                event_totals[match["season_id"],event["team_id"]][event["player_id"]]+=1
                credited[match["season_id"],event["team_id"]]+=1
            elif kind=="own_goal":
                credited[match["season_id"],event["related_team_id"]]+=1
        for match in fixtures.values():
            for side in ("home","away"):
                all_goals[match["season_id"],match[side+"_team_id"]]+=num(match[side+"_goals"]) or 0
        stints=defaultdict(list)
        for r in zip_records(z,"player_season_totals"):
            pid=r["player_id"]
            if r["season_id"] not in years or not num(r["appearances"]) or pid not in profiles:
                continue
            profile=profiles[pid]
            year=years[r["season_id"]]
            goals=num(r["goals"])
            team_season=(r["season_id"],r["team_id"])
            if goals is None and all_goals[team_season]>0 and credited[team_season]==all_goals[team_season]:
                goals=event_totals[team_season][pid]
            stints[year].append(item(year,clubs[r["team_id"]],profile["name"],birthdate(profile["birth_date"]),
                profile["usual_position_group"],int(r["appearances"]),goals,FOOTY_RELEASE,"ff:"+pid,
                assists=num(r["assists"]),starts=num(r["starts"]),minutes=num(r["minutes"]),red=num(r["red_cards"]),
                country=profile.get("nationality_code",""),conceded=num(r.get("goals_conceded"))))
    collected=dict(stints=stints,fixtures=fixtures,lineups=match_evidence,years=years,clubs=clubs,meta=metadata)
    if season_start is None and country=="spain":
        spanish_season(folder/"spain-2000-01.json",collected)
    if season_start is None and country=="france":
        french_season(folder,collected)
    return collected


def roster_positions(role, year=None):
    exact={
        "goalkeeper":["GK"],"keeper":["GK"],"leftback":["LB","LWB"],"rightback":["RB","RWB"],
        "centerback":["CB"],"centreback":["CB"],"centraldefender":["CB"],"sweeper":["CB"],"libero":["CB"],
        "leftwingback":["LWB","LB"],"rightwingback":["RWB","RB"],"centerhalf":["CB"],"centrehalf":["CB"],
        "halfback":["DM","CM"],"leftwing":["LW","LM"],"outsideleft":["LW","LM"],"leftwinger":["LW","LM"],
        "rightwing":["RW","RM"],"outsideright":["RW","RM"],"rightwinger":["RW","RM"],"insideforward":["CF","AM"],
        "insideright":["CF","AM"],"insideleft":["CF","AM"],"centreforward":["ST","CF"],
        "centerforward":["ST","CF"],"striker":["ST","CF"],"defensivemidfielder":["DM","CM"],
        "defensivemidfield":["DM","CM"],"attackingmidfielder":["AM","CM"],"attackingmidfield":["AM","CM"],
        "centralmidfielder":["CM","DM"],"centralmidfield":["CM","DM"],"rightmidfield":["RM","RW"],
        "leftmidfield":["LM","LW"],"leftmidfielder":["LM","LW"],"rightmidfielder":["RM","RW"],
        "fullback":["CB","RB","LB"],"defender":["CB","RB","LB"],"defence":["CB","RB","LB"],
        "midfielder":["CM","DM","AM","LM","RM"],"midfield":["CM","DM","AM","LM","RM"],
        "forward":["ST","CF","RW","LW"],"attacker":["ST","CF","RW","LW"],"attack":["ST","CF","RW","LW"],
        "winger":["RW","LW","RM","LM"],"fullbacks":["CB","RB","LB"],
        "winghalf":["DM","CM"],"lefthalf":["CM","DM"],"righthalf":["CM","DM"],
        "gk":["GK"],"df":["CB","RB","LB"],"mf":["CM","DM","AM","LM","RM"],
        "fw":["ST","CF","RW","LW"],"fb":["RB","LB","CB"],"hb":["DM","CM"],
        "wh":["DM","CM"],"if":["CF","AM"],"cf":["ST","CF"],"or":["RW","RM"],"ol":["LW","LM"],
        "gardien":["GK"],"gardiendebut":["GK"],"defenseur":["CB","RB","LB"],
        "milieu":["CM","DM","AM","LM","RM"],"attaquant":["ST","CF","RW","LW"],
        "demi":["DM","CM"],"ailier":["RW","LW","RM","LM"],"inter":["CF","AM"],"avant":["ST","CF"],
    }
    # The centre half was in the half-back line of the pyramid before the WM.
    centre_half=["DM","CM"] if year is not None and year<1925 else ["CB"]
    exact.update(dict.fromkeys(("ch","centrehalf","centerhalf"),centre_half))
    entries=[normalized(part) for part in re.split(r"[/;,]",role)]
    roles=list(dict.fromkeys(pos for entry in entries for pos in exact.get(entry,[])))
    return roles
