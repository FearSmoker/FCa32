"""Combine a released lineup snapshot with a newer public league results snapshot."""
import csv
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

from historical_players import FOOTY_RELEASE


def current_games(foot, results_path, division, first):
    teams=foot["clubs"]
    matches=foot["fixtures"]
    fixtures={}
    score_index=defaultdict(list)
    for fid,match in matches.items():
        home,away=match["home_team_id"],match["away_team_id"]
        played=match["status"]=="played" and all(match[side+"_goals"].isdigit() for side in ("home","away"))
        game=dict(home=teams[home],away=teams[away],date=match["local_date"],round=int(match["matchday"]),
                  phase="league",source=FOOTY_RELEASE,hg=int(match["home_goals"]) if played else 0,
                  ag=int(match["away_goals"]) if played else 0,status="played" if played else "scheduled")
        if (home,away) in fixtures:
            raise ValueError(f"Repeated current league fixture in {division}: {home}, {away}")
        fixtures[home,away]=game
        if played:
            game.update(footy=fid,footy_teams=(home,away))
            score_index[game["date"],game["hg"],game["ag"]].append((home,away))
    if not results_path:
        return list(fixtures.values())

    filename=Path(results_path)/f"{division}-{str(first)[-2:]}{str(first+1)[-2:]}.csv"
    results_source=f"https://www.football-data.co.uk/mmz4281/{str(first)[-2:]}{str(first+1)[-2:]}/{division}.csv"
    results=[]
    with filename.open(encoding="cp1252",newline="") as stream:
        for r in csv.DictReader(stream):
            if not (r.get("FTHG","").isdigit() and r.get("FTAG","").isdigit()):
                continue
            parsed=datetime.strptime(r["Date"],"%d/%m/%Y" if len(r["Date"].rsplit("/",1)[1])==4 else "%d/%m/%y")
            results.append((r,parsed.date().isoformat(),int(r["FTHG"]),int(r["FTAG"])))

    votes=defaultdict(Counter)
    for r,date,hg,ag in results:
        for h,a in score_index[date,hg,ag]:
            votes[r["HomeTeam"]][h]+=1
            votes[r["AwayTeam"]][a]+=1
    club_map={}
    for label in {r[field] for r,_,_,_ in results for field in ("HomeTeam","AwayTeam")}:
        ranked=votes[label].most_common(2)
        if not ranked or ranked[0][1]<4 or (len(ranked)>1 and ranked[0][1]<=ranked[1][1]):
            raise ValueError(f"Unable to cross-check current club for {division}: {label}")
        club_map[label]=ranked[0][0]
    if len(set(club_map.values()))!=len(club_map):
        raise ValueError(f"Ambiguous current club mapping for {division}")

    for r,date,hg,ag in results:
        pair=club_map[r["HomeTeam"]],club_map[r["AwayTeam"]]
        game=fixtures[pair]
        if game["status"]=="played" and (game["hg"],game["ag"])!=(hg,ag):
            raise ValueError(f"Sources disagree on current result for {division}: {r['HomeTeam']} vs {r['AwayTeam']}")
        shots=tuple(int(r[k]) if r.get(k,"").isdigit() else None for k in ("HS","AS","HST","AST"))
        game.update(date=date,hg=hg,ag=ag,status="played",source=results_source,shots=shots)
    # Keep unverified inputs only as schedule entries so that future fixtures never contribute to ratings.
    result_pairs={(club_map[r["HomeTeam"]],club_map[r["AwayTeam"]]) for r,_,_,_ in results}
    for pair,game in fixtures.items():
        if game["status"]=="played" and pair not in result_pairs:
            raise ValueError(f"Lineup snapshot result missing from the newer {division} results: {pair}")
    return list(fixtures.values())
