"""League-only ratings and club-season tactics derived from documented evidence."""
from collections import Counter, defaultdict
from statistics import median
from bisect import bisect_left, bisect_right
from math import sqrt
import re
import unicodedata


def normalized(value):
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode().lower())


POSITIONS = {
    "goalkeeper": "GK", "centreback": "CB", "centerback": "CB", "sweeper": "CB",
    "leftback": "LB", "rightback": "RB", "leftwingback": "LWB", "rightwingback": "RWB",
    "defensivemidfield": "DM", "centralmidfield": "CM", "attackingmidfield": "AM",
    "leftmidfield": "LM", "rightmidfield": "RM", "leftwinger": "LW", "rightwinger": "RW",
    "secondstriker": "CF", "centreforward": "ST", "centerforward": "ST", "striker": "ST",
}
LINE = {**dict.fromkeys(("CB", "LB", "RB", "LWB", "RWB"), "DF"),
        **dict.fromkeys(("DM", "CM", "AM", "LM", "RM"), "MF"),
        **dict.fromkeys(("LW", "RW", "CF", "ST"), "FW"), "GK": "GK"}
ADJACENT = {"LB": ["LWB"], "RB": ["RWB"], "LWB": ["LB", "LM"], "RWB": ["RB", "RM"],
            "DM": ["CM"], "CM": ["DM"], "AM": ["CM"], "CF": ["ST", "AM"], "ST": ["CF"],
            "LW": ["LM"], "RW": ["RM"], "LM": ["LW"], "RM": ["RW"]}


def player_roles(observed, person):
    fallback = POSITIONS.get(normalized(person["sub_position"]))
    broad = {"Goalkeeper": "GK", "Defender": "CB", "Midfield": "CM", "Attack": "ST"}
    ranked = observed.most_common()
    primary = ranked[0][0] if ranked else fallback or broad.get(person["position"], "CM")
    roles = list(dict.fromkeys([primary] + [role for role, n in ranked[1:] if n >= 2 or len(ranked) <= 2]
                              + ([fallback] if not ranked and fallback else [])))
    # The archive has no wing-back label for many 3/5-back lineups.
    for role in roles[:]:
        for compatible in ADJACENT.get(role, []):
            if compatible not in roles:
                roles.append(compatible)
    evidence = ("match_starting_roles" if ranked else "archive_profile" if fallback else "archive_position_group")
    return primary, roles, evidence


def ratings(stints, tables, retired):
    """Compare role cohorts inside each season; shrink short stints toward a role baseline."""
    def sample(stint):
        minutes = stint["minutes"]
        return max(0.0, minutes / (minutes + 750))

    def cohort_key(stint):
        role = stint["primary"]
        if role in ("LW", "RW"):
            role = "W"
        elif role in ("LB", "RB", "LWB", "RWB"):
            role = "FB"
        return stint["year"], role

    cohorts = defaultdict(list)
    for stint in stints:
        cohorts[cohort_key(stint)].append(stint)

    def signals(stint, group):
        mins = stint["minutes"]
        full = max(1, stint.get("observed_club_matches",stint["club"]["played"]) * 90)
        share = sqrt(min(1, mins / full))
        goals, assists = stint["goals"], stint["assists"]
        clean = (stint["clean"] + 2.5) / (stint["apps"] + 9)
        conceded = (stint["conceded"] + 9) / (stint["ga_minutes"] / 90 + 7)
        mins_prior = 630
        goals90 = (goals + group[0] * 7) * 90 / (mins + mins_prior)
        assists90 = (assists + group[1] * 7) * 90 / (mins + mins_prior)
        involvement = (goals + assists) / max(15, stint["club"]["gf"])
        return share, goals90, assists90, clean, -conceded, involvement

    def known(stint):
        goals, assists=stint.get("goals_known",True),stint.get("assists_known",True)
        return (True,goals,assists,stint.get("clean_known",True),True,goals and assists)

    for key, group in cohorts.items():
        regulars = [s for s in group if s["minutes"] >= 540] or group
        base = [median([s[k]*90/max(90,s["minutes"]) for s in regulars if s.get(k+"_known",True)] or [0])
                for k in ("goals","assists")]
        columns=[[] for _ in range(6)]
        for regular in regulars:
            for index,(value,available) in enumerate(zip(signals(regular,base),known(regular))):
                if available:
                    columns[index].append(value)
        for column in columns:
            column.sort()
        leaders = tables[key[0]]
        leading = {metric:max(leaders[metric].values()) for metric in ("goals","assists")}
        for stint in group:
            points, goal_diff = stint["club"]["ppg"], stint["club"]["gdpg"]
            values = signals(stint, base)
            ranks = [(bisect_left(col,value)+bisect_right(col,value))/(2*len(col))
                     if available and col and col[0]!=col[-1] else .5
                     for col,value,available in zip(columns,values,known(stint))]
            primary = stint["primary"]
            if primary == "GK":
                weights = (.40, 0, 0, .30, .30, 0)
            elif primary in ("CB", "LB", "RB", "LWB", "RWB", "DM"):
                weights = (.35, .06, .12, .20, .18, .09)
            elif primary in ("CM", "AM", "LM", "RM"):
                weights = (.31, .16, .29, .04, .06, .14)
            else:
                weights = (.26, .32, .22, 0, 0, .20)
            performance = sum(rank * weight for rank, weight in zip(ranks, weights))
            champion = tables[key[0]]["champion"] == stint["club_id"]
            award = round(3 * values[0], 2) if champion else 0
            # Title credit scales with minutes, and the same historical season can have two clubs.
            club_strength = min(7, max(-4, 3.2 * (points - 1.35) + 1.5 * goal_diff))
            raw = 71 + 20 * performance + club_strength + award - 10 * (1 - sample(stint))
            if primary in ("LW","RW","ST","CF","AM") and stint["minutes"] >= 900 and stint.get("goals_known",True):
                raw += min(4.5, max(0, (values[1] + .65 * values[2] - .60) * 9))
            elif stint["minutes"] >= 1100 and stint.get("assists_known",True):
                raw += min(2.5, max(0, (values[2] - .17) * 12))
            if champion and stint["minutes"] >= 1100:
                stint["awards"].append("League champion")
            for metric, label in (("goals", "League joint top scorer"), ("assists", "League joint assist leader")):
                league_total = leaders[metric][stint["player_id"]]
                if not leaders.get("in_progress") and leaders.get("award_coverage", True) and league_total == leading[metric] and stint[metric]:
                    stint["awards"].append(label)
                    raw += (3 if metric == "goals" else 2) * stint[metric] / league_total
            if leaders.get("in_progress") and stint.get("prior_ovr") is not None:
                # Early-season form can move a card while the previous league season provides a larger sample.
                form_weight=min(.72,stint["minutes"]/(stint["minutes"]+520))
                prior=stint["prior_ovr"]-5*(1-values[0])
                raw=prior+(raw-prior)*form_weight
            cap = 99 if stint["player_id"] in retired and not leaders.get("in_progress") else 97
            overall = max(55, min(cap, round(raw)))
            attributes = {
                "GK": (-10, -29, -9, -15, -16, 0, 6),
                "DF": (1, -13, -3, -5, 6, 5, -58),
                "MF": (0, -4, 6, 3, -2, -1, -58),
                "FW": (5, 6, -3, 4, -21, 0, -58),
            }[LINE[primary]]
            values = [max(12, min(99, overall + delta + bonus)) for delta, bonus in
                      zip(attributes, (0, round(4 * (ranks[1] - .5)), round(4 * (ranks[2] - .5)), 0,
                                       round(4 * (ranks[4] - .5)), 0, 0))]
            tier, low, high = next((tier, low, high) for tier, low, high in
                (("god", 96, cap), ("ultra_legend", 93, 95), ("legend", 90, 92), ("hero", 87, 89),
                 ("standard", 1, 86)) if overall >= low)
            stint.update(ovr=overall, attributes=values, tier=tier, tier_min=low, tier_max=high,
                         provisional=int(cap == 97), confidence=round(sample(stint), 3))


# Tactical sources apply only to the named coach and club during the covered period.
COACHES = [
    ("GB1", "leicestercity", "claudioranieri", 2016, 2016, "defensive", "long_ball_counter",
     "https://www.premierleague.com/en/news/2748139"),
    ("GB1", "manchestercity", "pepguardiola", 2017, 2023, "attacking", "vertical_possession",
     "https://www.premierleague.com/en/news/3450189"),
    ("GB1", "liverpool", "jurgenklopp", 2016, 2024, "ultra_attacking", "gegenpress",
     "https://www.premierleague.com/en/news/3868846"),
    ("GB1", "chelseafc", "antonioconte", 2017, 2018, "balanced", "wide_build_up",
     "https://www.premierleague.com/en/news/3868846"),
    ("ES1", "atleticodemadrid", "diegosimeone", 2013, 2020, "balanced", "short_ball_counter",
     "https://learning.coachesvoice.com/atletico-madrid-diego-simeone-la-liga-real-madrid/"),
    ("ES1", "atleticodemadrid", "diegosimeone", 2021, 2022, "balanced", "wide_build_up",
     "https://es.coachesvoice.com/analisis-las-variables-tacticas-de-simeone-atletico/"),
    ("ES1", "atleticodemadrid", "diegosimeone", 2024, 2025, "attacking", "vertical_possession",
     "https://theanalyst.com/articles/diego-simeone-tactics-atletico-madrid"),
    ("L1", "borussiadortmund", "jurgenklopp", 2013, 2015, "ultra_attacking", "gegenpress",
     "https://www.bundesliga.com/en/bundesliga/news/jurgen-klopp-liverpool-manager-the-borussia-dortmund-years-3211-2122"),
    ("L1", "bayer04leverkusen", "xabialonso", 2024, 2024, "balanced", "wide_build_up",
     "https://www.bundesliga.com/en/bundesliga/news/tactics-how-xabi-alonso-s-bayer-leverkusen-neutralised-thomas-tuchel-s-bayern-munich-26233"),
    ("IT1", "juventusfc", "antonioconte", 2013, 2014, "balanced", "wide_build_up",
     "https://learning.coachesvoice.com/cv/antonio-conte-tottenham-nuno-espirito-santo/"),
    ("IT1", "intermilan", "antonioconte", 2020, 2021, "balanced", "wide_build_up",
     "https://learning.coachesvoice.com/cv/antonio-conte-tottenham-nuno-espirito-santo/"),
    ("IT1", "sscnapoli", "mauriziosarri", 2016, 2018, "attacking", "tiki_taka",
     "https://learning.coachesvoice.com/cv/maurizio-sarri-chelsea-napoli-lazio-guardiola/"),
    ("FR1", "parissaintgermain", "luisenrique", 2024, 2024, "attacking", "vertical_possession",
     "https://www.uefa.com/uefachampionsleague/news/028b-1a5c97429265-58e1cfb46e9a-1000--champions-league-performance-insights-how-paris-varied-th/"),
    ("FR1", "parissaintgermain", "luisenrique", 2025, 2025, "ultra_attacking", "gegenpress",
     "https://www.uefa.com/uefachampionsleague/news/0299-1da9a3d4171f-925c0ba282a4-1000--champions-league-performance-insights-paris/"),
]


def tactics(comp, year, club, teams):
    manager = club["managers"].most_common(1)
    coach = manager[0][0] if manager else None
    club_key = normalized(club["name"])
    if coach and manager[0][1] >= club["played"] * .60:
        for code, team, name, first, last, mindset, style, url in COACHES:
            if code == comp and team == club_key and first <= year <= last and name == normalized(coach):
                return coach, mindset, style, "documented_coach_season", url
    shots = club["shots"]
    n = club["shot_matches"]
    observed_share = shots[0] / sum(shots) if sum(shots) else .5
    shares = sorted(t["shots"][0] / sum(t["shots"]) for t in teams if sum(t["shots"]))
    baseline = median(shares) if shares else .5
    ratio = (observed_share - baseline) * min(1, n / max(12, club["played"] * .70))
    shape = next(iter(club["formations"].most_common(1)), ("", 0))[0]
    goals = club["gf"] / club["played"]
    scoring_center = median(t["gf"] / t["played"] for t in teams)
    evidence = "estimated_from_formations_shots_and_results" if n and shape else (
        "estimated_from_shots_and_results" if n else "estimated_from_formations_and_results" if shape else
        "estimated_from_results_only")
    # Shape and shot share inform style proxies. They cannot establish block height or pressing.
    if n and ratio < -.12 and goals < scoring_center:
        result = ("defensive", "low_block" if shape.startswith("5-") else "long_ball_counter")
    elif n and ratio < -.045:
        result = ("balanced", "short_ball_counter") if shape.startswith(("4-4-", "5-")) else ("balanced", "mid_block")
    elif n and ratio > .13 and goals > scoring_center * 1.35:
        result = ("attacking", "wing_play") if shape in ("4-3-3", "3-4-3") else ("attacking", "vertical_possession")
    elif ratio > .085 and goals > scoring_center:
        result = ("attacking", "vertical_possession")
    elif ratio > .035:
        result = ("balanced", "wide_build_up" if shape.startswith(("3-", "5-")) else "short_ball_counter")
    elif shape.startswith(("3-", "5-")):
        result = ("balanced", "wide_build_up")
    else:
        result = ("balanced", "mid_block")
    return coach, *result, evidence, None

VERIFIED_ROLES = {
    (2013, "244", "23960"): ("LB", "https://www.transfermarkt.com/olympique-de-marseille/leistungsdaten/verein/244/reldata/FR1%262012"),
    (2013, "458", "90489"): ("LB", "https://www.transfermarkt.com/palermo-fc/kader/verein/458/saison_id/2012"),
}

VERIFIED_RETIREMENTS = {
    "3455": "https://www.uefa.com/uefachampionsleague/news/0294-1c8717433b49-dd570329dcf6-1000--zlatan-ibrahimovic-on-retirement-and-his-new-role-at-milan/",
}
