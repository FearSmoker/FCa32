"""Rate imported squad cards from their own competition and season evidence."""

import json
from collections import Counter, defaultdict
from statistics import mean

from build_leagues import new_club
from import_roster_supplements import rated_stint
from domestic.profiles import ratings
from enrich_cards import BOUNDS


SOURCE = "Evidence-backed squad supplement"
UCL_BASE = 78
UCL_CAP = 90
ATTR_OFFSETS = {
    "GK": (-10, -29, -9, -15, -16, 0, 6),
    "DF": (1, -13, -3, -5, 6, 5, -58),
    "MF": (0, -4, 6, 3, -2, -1, -58),
    "FW": (5, 6, -3, 4, -21, 0, -58),
}
ATTRIBUTES = ("pace", "shooting", "passing", "dribbling", "defending", "physicality", "goalkeeping")


def card_key(card):
    return card["edition_year"], card["team_id"], card["player_id"]


def performance_minutes(card, starts_known):
    unknown = card["appearances_with_unknown_minutes"]
    # Use the recorded minutes and estimate only the missing appearances.
    if starts_known and card["appearances"]:
        fraction_started = card["starts"] / card["appearances"]
        average = 25 + 55 * fraction_started
    else:
        average = 64
    return card["minutes_played"] + round(unknown * average)


def ucl_ratings(db, cards, cap=UCL_CAP):
    clubs = {}
    for year, club, games, goals_against, run in db.execute("""
        SELECT m.edition_year,s.team_id,count(*),
            sum(CASE WHEN s.team_id=m.home_team_id THEN m.away_goals ELSE m.home_goals END),
            max(CASE lower(m.stage) WHEN 'final' THEN 1.75 WHEN 'semi-finals' THEN 0.85
                WHEN 'quarter-finals' THEN 0.4 ELSE 0 END)
        FROM match_sides s JOIN matches m USING(match_id)
        WHERE m.status IN ('played','abandoned_played')
        GROUP BY m.edition_year,s.team_id
    """):
        clubs[year, club] = (games, goals_against, run)

    for card in cards:
        year, club, _ = card_key(card)
        games, goals_against, run = clubs[year, club]
        stats = json.loads(card["rating_match_evidence"])
        minutes = performance_minutes(card, stats["starts"] is not None)
        group = card["position"]
        primary = json.loads(card["positions"])[0]
        share = min(1, minutes / (games * 90))
        sample = min(1, minutes / 720)
        involvement = 90 * ((stats["goals"] or 0) + .65 * (stats["assists"] or 0)) / (minutes + 180)
        attack = min(5, involvement * {"GK": 0, "DF": 12, "MF": 10, "FW": 8}[group])
        defense = 0
        if group in ("GK", "DF") or primary == "DM":
            defensive_cap = 5 if group == "GK" else 3.5
            defense = min(defensive_cap, max(0, (1.6 - goals_against / games) * 3.5)) * share * sample
        bonus = 4.5 * share * sample + 2.5 * sample + attack + defense + run * share * sample
        overall = UCL_BASE + min(cap - UCL_BASE, round(bonus))
        tier, low, high = next((tier, low, high) for tier, (low, high) in BOUNDS.items() if low <= overall <= high)
        attributes = [max(12, min(99, overall + delta)) for delta in ATTR_OFFSETS[group]]
        evidence = dict(baseline=UCL_BASE, appearances=card["appearances"], minutes=card["minutes_played"],
                        estimated_missing_minutes=minutes - card["minutes_played"], goals=stats["goals"],
                        assists=stats["assists"], club_matches=games, club_goals_against=goals_against,
                        club_round_bonus=run, source=card["rating_source_url"])
        yield card_key(card), overall, attributes, tier, low, high, evidence


def league_ratings(db, cards):
    targets = {card_key(card) for card in cards}
    for year in sorted({key[0] for key in targets}):
        champion, status = db.execute("""
            SELECT CASE WHEN h.title_vacant THEN '' ELSE e.champion_id END,e.status
            FROM editions e JOIN historical_editions h USING(edition_year) WHERE edition_year=?
        """, (year,)).fetchone()
        clubs = {}
        for team, label, games, gf, ga, points in db.execute("""
            SELECT team_id,team_name,played_matches,goals_for,goals_against,points
            FROM edition_teams WHERE edition_year=? AND played_matches>0
        """, (year,)):
            clubs[team] = new_club(label)
            clubs[team].update(played=games, gf=gf, ga=ga, points=points, ppg=points/games, gdpg=(gf-ga)/games)

        stints = {}
        goals, assists = Counter(), Counter()
        for card in db.execute("""
            SELECT p.*,COALESCE(c.positions,p.detailed_positions) AS positions,
                h.goals_known,h.assists_known,h.starts_known
            FROM player_editions p LEFT JOIN game_card_profiles c USING(edition_year,team_id,player_id)
            LEFT JOIN historical_player_evidence h USING(edition_year,team_id,player_id)
            WHERE p.edition_year=?
        """, (year,)):
            team, player = card["team_id"], card["player_id"]
            roles = json.loads(card["positions"])
            if not (team in clubs and roles and card["appearances"]):
                continue
            minutes = performance_minutes(card, card["starts_known"] != 0)
            player_stats = dict(apps=card["appearances"], starts=card["starts"], minutes=minutes,
                                goals=card["goals"] if card["goals_known"] != 0 else None,
                                assists=card["recorded_assists"] if card["assists_known"] != 0 else None)
            stint = rated_stint(year, team, player, clubs[team], player_stats, roles)
            stint["recorded_minutes"] = card["minutes_played"]
            stint["rating_source_url"] = card["rating_source_url"]
            stints[card_key(card)] = stint
            goals[player] += stint["goals"]
            assists[player] += stint["assists"]

        ratings(stints.values(), {year: dict(champion=champion, in_progress=status == "in_progress",
                    goals=goals, assists=assists, award_coverage=False)}, set())
        for key in sorted(key for key in targets if key[0] == year):
            stint = stints[key]
            evidence = dict(appearances=stint["apps"], minutes=stint["recorded_minutes"],
                            estimated_missing_minutes=stint["minutes"] - stint["recorded_minutes"],
                            goals=stint["p"]["goals"], assists=stint["p"]["assists"],
                            club_goals_against=stint["club"]["ga"], confidence=stint["confidence"],
                            source=stint["rating_source_url"])
            yield key, stint["ovr"], stint["attributes"], stint["tier"], stint["tier_min"], stint["tier_max"], evidence


def rate_supplements(db, code, keys=None):
    cards = [row for row in db.execute("""
        SELECT p.*,g.positions FROM player_editions p JOIN game_card_profiles g USING(edition_year,team_id,player_id)
        WHERE p.rating_source=? AND json_extract(p.rating_match_evidence,'$.source')='ucl_squads_1970_2026'
    """, (SOURCE,)) if keys is None or card_key(row) in keys]
    if not cards:
        return 0
    compute, basis = ((ucl_ratings, "ucl_campaign_performance_v1") if code == "ucl"
                      else (league_ratings, "league_campaign_role_cohort_v1"))
    # The UCL archive uses this method label to expose the modeled-rating flag.
    method = "performance_estimate" if code == "ucl" else basis
    for key, overall, attributes, tier, low, high, evidence in compute(db, cards):
        db.execute("""
            UPDATE player_editions SET ovr=?,pace=?,shooting=?,passing=?,dribbling=?,defending=?,
                physicality=?,goalkeeping=?,rating_method=?
            WHERE edition_year=? AND team_id=? AND player_id=?
        """, (overall, *attributes, method, *key))
        db.execute("""
            UPDATE game_card_profiles SET game_ovr=?,tier=?,tier_min=?,tier_max=?,game_rating_basis=?,
                game_rating_evidence=?,rating_provisional=1
            WHERE edition_year=? AND team_id=? AND player_id=?
        """, (overall, tier, low, high, basis, json.dumps(evidence, separators=(",", ":")), *key))
    return len(cards)


def major_clubs(db, years):
    """Measure club strength using average league finish over recent completed seasons."""
    years = set(years)
    if not years:
        return set()
    finishes = defaultdict(dict)
    for year, team, rank, count in db.execute("""
        SELECT t.edition_year,t.team_id,
            rank() OVER(PARTITION BY t.edition_year ORDER BY points DESC,goals_for-goals_against DESC),
            count(*) OVER(PARTITION BY t.edition_year)
        FROM edition_teams t JOIN editions e USING(edition_year)
        WHERE e.status='completed' AND t.edition_year BETWEEN ? AND ? AND t.played_matches>0
    """, (min(years)-5, max(years)-1)):
        finishes[team][year] = (rank-1) / count
    return {(year, team) for year in years for team, history in finishes.items()
            if len(recent := [score for y, score in history.items() if year-5 <= y < year]) >= 3
            and mean(recent) < .25}


def rate_additions(db, code, source, references):
    if not references:
        return
    cards = [card for card in db.execute("""
        SELECT p.*,g.positions FROM player_editions p JOIN game_card_profiles g USING(edition_year,team_id,player_id)
        WHERE p.rating_source=?
    """, (source,)) if card_key(card) in references]
    rated = {}
    major = set()
    if code == "ucl":
        outcomes = ucl_ratings(db, cards, cap=93)
    else:
        major = major_clubs(db, {card["edition_year"] for card in cards})
        outcomes = league_ratings(db, [card for card in cards if card["appearances"]])
    for key, ovr, attributes, _, _, _, evidence in outcomes:
        rated[key] = ovr, attributes, evidence
    for card in cards:
        key = card_key(card)
        group = card["position"]
        base = UCL_BASE if code == "ucl" else 82 if key[:2] in major else 80
        raw, skills, evidence = rated.get(key, (base, [base+d for d in ATTR_OFFSETS[group]], {}))
        overall = raw if code == "ucl" else base
        ref = references.get(key)
        if code != "ucl" and card["appearances"]:
            performance = min(1, max(0, raw-76) / 17)
            if ref:
                anchor = min(1, max(0, ref["ovr"]-78) / 15)
                weight = .25 if card["edition_year"] == 2027 else .35
                performance = (1-weight)*performance + weight*anchor
            overall = base + round((93-base)*performance)
        attributes = [max(12, min(99, skill+overall-raw)) for skill in skills]
        if ref:
            indexed = list(enumerate(zip(attributes, ref["attributes"])))
            for index, (estimate, observed) in indexed:
                if observed is not None and (index < 6 or group == "GK"):
                    attributes[index] = round(.45*estimate + .55*observed)
        tier, low, high = next((tier, low, high) for tier, (low, high) in BOUNDS.items() if low <= overall <= high)
        evidence.update(baseline=base, model_ovr=raw, reference_rating=ref["ovr"] if ref else None,
                        reference_source=ref["source"] if ref else None,
                        reference_date=ref["date"] if ref else None, source=card["rating_source_url"])
        db.execute("""
            UPDATE player_editions SET ovr=?,pace=?,shooting=?,passing=?,dribbling=?,defending=?,physicality=?,goalkeeping=?
            WHERE edition_year=? AND team_id=? AND player_id=?
        """, (overall, *attributes, *key))
        db.execute("""
            UPDATE game_card_profiles SET game_ovr=?,tier=?,tier_min=?,tier_max=?,game_rating_evidence=?
            WHERE edition_year=? AND team_id=? AND player_id=?
        """, (overall, tier, low, high, json.dumps(evidence, ensure_ascii=False, separators=(",", ":")), *key))
