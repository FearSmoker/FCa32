"""Distinguish seasons that land on the same OVR cap using league-only evidence."""
import argparse
import sqlite3
from collections import defaultdict
from pathlib import Path

from build_leagues import LEAGUES, ROOT


def indicators(row):
    played=max(1,row["played_matches"])
    share=min(1,row["minutes_played"]/(90*played) if row["minutes_played"] else row["appearances"]/played)
    goals=row["goals"]/played if row["goals_known"] else None
    assists=row["recorded_assists"]/played if row["assists_known"] else None
    defensive=row["expected_against"]/(row["expected_against"]+row["goals_against"]/played)
    title=float(row["team_id"]==row["champion_id"] and "League champion" in row["awards"])
    return share,goals,assists,defensive,title


def league_form(db):
    db.row_factory=sqlite3.Row
    people=defaultdict(list)
    for row in db.execute("""SELECT p.*,g.rating_provisional,c.played_matches,c.goals_against,
            coalesce(h.goals_known,1) goals_known,coalesce(h.assists_known,1) assists_known,
            e.goals_per_match/2 expected_against,e.champion_id,e.status
        FROM player_editions p JOIN game_card_profiles g USING(edition_year,team_id,player_id)
        JOIN editions e USING(edition_year) JOIN edition_teams c USING(edition_year,team_id)
        LEFT JOIN historical_player_evidence h USING(edition_year,team_id,player_id)
        WHERE p.ovr>=90 AND p.appearances>0"""):
        people[row["player_id"]].append((row,indicators(row)))
    delta_count=0
    weights={
        "GK":(.66,0,0,.31,.03),
        "DF":(.58,.04,.03,.31,.04),
        "MF":(.49,.17,.19,.11,.04),
        "FW":(.37,.49,.10,0,.04),
    }
    for seasons in people.values():
        for row,form in seasons:
            peers=[metrics for other,metrics in seasons if other["status"]=="completed"
                   and other["position"]==row["position"] and other["ovr"]>=row["ovr"]-1 and other["appearances"]>=8]
            penalty=0
            if row["ovr"]>=94 and row["status"]=="completed":
                for metrics in peers:
                    delta=sum(weight*(peak-value)/max(.24,peak,value)
                              for peak,value,weight in zip(metrics,form,weights[row["position"]])
                              if peak is not None and value is not None)
                    penalty=max(penalty,min(4,round(9*delta)))
            ovr=row["ovr"]-penalty
            cap=97 if row["rating_provisional"] else 99
            tier,low,high=next((tier,low,high) for tier,low,high in
                (("god",96,cap),("ultra_legend",93,95),("legend",90,92),("hero",87,89),("standard",1,86)) if ovr>=low)
            db.execute("""UPDATE game_card_profiles SET game_ovr=?,tier=?,tier_min=?,tier_max=?,game_rating_basis=?
                WHERE edition_year=? AND team_id=? AND player_id=?""",
                (ovr,tier,low,high,"league_season_form" if penalty else row["rating_method"],
                 row["edition_year"],row["team_id"],row["player_id"]))
            delta_count+=bool(penalty)
    return delta_count


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=ROOT/"db")
    parser.add_argument("--league",choices=[value[0] for value in LEAGUES.values()])
    args=parser.parse_args()
    for code,*_ in LEAGUES.values():
        if args.league and code!=args.league:
            continue
        with sqlite3.connect(args.out/(code+".sqlite")) as db:
            print(code,league_form(db),"upper-tier seasons adjusted",flush=True)
