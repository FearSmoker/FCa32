PRAGMA foreign_keys=ON;
CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;
CREATE TABLE editions(
 edition_year INTEGER PRIMARY KEY,edition TEXT NOT NULL,status TEXT NOT NULL,
 team_count INTEGER NOT NULL,matches INTEGER NOT NULL,scheduled_matches INTEGER NOT NULL,champion_id TEXT NOT NULL,
 goals_per_match REAL NOT NULL,draw_rate REAL NOT NULL,home_goals REAL NOT NULL,away_goals REAL NOT NULL,
 formation_coverage REAL NOT NULL,verified_stats_matches INTEGER NOT NULL
) STRICT;
CREATE TABLE teams(team_id TEXT PRIMARY KEY,team_name TEXT NOT NULL,team_code TEXT NOT NULL,country_code TEXT NOT NULL,aliases TEXT NOT NULL) STRICT;
CREATE TABLE players(player_id TEXT PRIMARY KEY,player_name TEXT NOT NULL,date_of_birth TEXT NOT NULL,nationality_code TEXT NOT NULL,
 nationality_names TEXT NOT NULL,aliases TEXT NOT NULL,source_ids TEXT NOT NULL,chemistry TEXT NOT NULL DEFAULT '{}') STRICT;
CREATE TABLE edition_teams(
 edition_year INTEGER NOT NULL REFERENCES editions,team_id TEXT NOT NULL REFERENCES teams,team_name TEXT NOT NULL,team_code TEXT NOT NULL,
 played_matches INTEGER NOT NULL,squad_players INTEGER NOT NULL,complete_timelines INTEGER NOT NULL,
 goals_for INTEGER NOT NULL,goals_against INTEGER NOT NULL,points INTEGER NOT NULL,
 PRIMARY KEY(edition_year,team_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE matches(
 match_id TEXT PRIMARY KEY,edition_year INTEGER NOT NULL REFERENCES editions,match_date TEXT NOT NULL,stage TEXT NOT NULL,
 phase TEXT NOT NULL,home_team_id TEXT NOT NULL REFERENCES teams,away_team_id TEXT NOT NULL REFERENCES teams,
 home_goals INTEGER NOT NULL,away_goals INTEGER NOT NULL,nominal_duration INTEGER NOT NULL DEFAULT 90,status TEXT NOT NULL DEFAULT 'played',
 source_url TEXT NOT NULL,home_formation TEXT,away_formation TEXT,home_manager TEXT,away_manager TEXT,
 home_shots INTEGER,away_shots INTEGER,home_on_target INTEGER,away_on_target INTEGER,stats_source TEXT,played_home_goals INTEGER NOT NULL,played_away_goals INTEGER NOT NULL,decision_source TEXT
) STRICT, WITHOUT ROWID;
CREATE INDEX matches_edition ON matches(edition_year);
CREATE TABLE player_editions(
 edition_year INTEGER NOT NULL,team_id TEXT NOT NULL,player_id TEXT NOT NULL REFERENCES players,
 position TEXT NOT NULL,position_source TEXT NOT NULL,detailed_positions TEXT NOT NULL,shirt_numbers TEXT NOT NULL,
 club_at_tournament TEXT NOT NULL,roster_sources TEXT NOT NULL,appearances INTEGER NOT NULL,starts INTEGER NOT NULL,minutes_played INTEGER NOT NULL,
 appearances_with_unknown_minutes INTEGER NOT NULL,goals INTEGER NOT NULL,recorded_assists INTEGER NOT NULL,
 recorded_red_cards INTEGER NOT NULL,awards TEXT NOT NULL,
 ovr INTEGER NOT NULL CHECK(ovr BETWEEN 1 AND 99),pace INTEGER NOT NULL,shooting INTEGER NOT NULL,passing INTEGER NOT NULL,
 dribbling INTEGER NOT NULL,defending INTEGER NOT NULL,physicality INTEGER NOT NULL,goalkeeping INTEGER NOT NULL,
 rating_method TEXT NOT NULL,rating_source TEXT NOT NULL,rating_source_edition INTEGER NOT NULL,rating_snapshot TEXT NOT NULL,
 rating_source_player TEXT NOT NULL,rating_source_url TEXT NOT NULL,rating_match_evidence TEXT NOT NULL,
 estimated_attributes TEXT NOT NULL,edition_chemistry TEXT NOT NULL DEFAULT '{}',
 PRIMARY KEY(edition_year,team_id,player_id),FOREIGN KEY(edition_year,team_id) REFERENCES edition_teams
) STRICT, WITHOUT ROWID;
CREATE TABLE appearances(
 match_id TEXT NOT NULL REFERENCES matches,team_id TEXT NOT NULL REFERENCES teams,player_id TEXT NOT NULL REFERENCES players,
 started INTEGER NOT NULL,interval_start INTEGER,interval_end INTEGER,duration_seconds INTEGER,
 goals INTEGER NOT NULL,recorded_assists INTEGER NOT NULL,recorded_red_cards INTEGER NOT NULL,
 source TEXT NOT NULL,PRIMARY KEY(match_id,player_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE chemistry_links(
 player_a TEXT NOT NULL,player_b TEXT NOT NULL,shared_matches INTEGER NOT NULL,same_match_appearances INTEGER NOT NULL,
 overlap_unresolved_matches INTEGER NOT NULL,PRIMARY KEY(player_a,player_b), CHECK(player_a<player_b),
 CHECK(shared_matches+overlap_unresolved_matches<=same_match_appearances)
) STRICT, WITHOUT ROWID;
CREATE TABLE edition_chemistry_links(
 edition_year INTEGER NOT NULL,team_id TEXT NOT NULL,player_a TEXT NOT NULL,player_b TEXT NOT NULL,
 shared_matches INTEGER NOT NULL,same_match_appearances INTEGER NOT NULL,overlap_unresolved_matches INTEGER NOT NULL,
 PRIMARY KEY(edition_year,team_id,player_a,player_b),CHECK(player_a<player_b),
 CHECK(shared_matches+overlap_unresolved_matches<=same_match_appearances)
) STRICT, WITHOUT ROWID;
CREATE TABLE club_tactics(
 edition_year INTEGER NOT NULL,team_id TEXT NOT NULL,formation_counts TEXT NOT NULL,manager TEXT,
 formation_matches INTEGER NOT NULL,shot_matches INTEGER NOT NULL,shot_share REAL,
 mindset TEXT NOT NULL,playstyle TEXT NOT NULL,evidence_type TEXT NOT NULL,source_url TEXT,
 PRIMARY KEY(edition_year,team_id),FOREIGN KEY(edition_year,team_id) REFERENCES edition_teams
) STRICT, WITHOUT ROWID;
CREATE TABLE game_card_profiles(
 edition_year INTEGER NOT NULL,team_id TEXT NOT NULL,player_id TEXT NOT NULL,positions TEXT NOT NULL,
 position_basis TEXT NOT NULL,position_evidence TEXT NOT NULL,tier TEXT NOT NULL,
 game_ovr INTEGER NOT NULL,tier_min INTEGER NOT NULL,tier_max INTEGER NOT NULL,game_rating_basis TEXT NOT NULL,
 game_rating_evidence TEXT NOT NULL,rating_provisional INTEGER NOT NULL,
 PRIMARY KEY(edition_year,team_id,player_id),FOREIGN KEY(edition_year,team_id,player_id) REFERENCES player_editions,
 CHECK(game_ovr BETWEEN tier_min AND tier_max),CHECK(NOT rating_provisional OR game_ovr<=97)
) STRICT, WITHOUT ROWID;
CREATE VIEW game_draft_cards AS
SELECT m.value competition, printf('%s/%d/%s',m.value,d.edition_year,d.team_id) squad_id,
 printf('%s/%d/%s/%s',m.value,d.edition_year,d.team_id,d.player_id) card_id,
 e.edition,e.status edition_status,t.team_name,t.team_code,p.player_name,p.date_of_birth,p.nationality_code,p.chemistry,d.*,
 d.appearances>0 played_in_edition,1 ovr_is_modeled,
 CASE WHEN d.appearances_with_unknown_minutes>0 THEN 'partial_timeline' ELSE 'recorded_timeline' END card_timeline_status,
 d.position_source NOT IN ('match_starting_roles','verified_season_squad') position_is_estimated,d.position historical_position,
 'recorded_appearance' draft_roster_status
FROM player_editions d JOIN editions e USING(edition_year) JOIN edition_teams t USING(edition_year,team_id)
JOIN players p USING(player_id) JOIN metadata m ON m.key='competition_code';
CREATE VIEW game_draft_squads AS
WITH counts AS(
 SELECT edition_year,team_id,count(*) draft_cards,sum(position='GK') goalkeepers,sum(position='DF') defenders,
 sum(position='MF') midfielders,sum(position='FW') forwards FROM player_editions GROUP BY edition_year,team_id
)
SELECT m.value competition,printf('%s/%d/%s',m.value,t.edition_year,t.team_id) squad_id,e.edition,e.status edition_status,
 t.edition_year,t.team_id,t.team_name,t.team_code,t.played_matches,1.0 roster_coverage,'main' stage_reached,
 t.squad_players documented_players,c.draft_cards,0 excluded_cards,c.goalkeepers,c.defenders,c.midfielders,c.forwards,
 c.draft_cards cards_with_appearance,t.played_matches-t.complete_timelines sides_with_partial_timelines
FROM edition_teams t JOIN editions e USING(edition_year) JOIN counts c USING(edition_year,team_id)
JOIN metadata m ON m.key='competition_code';
CREATE VIEW game_enriched_cards AS
SELECT d.*,g.positions,g.position_basis,g.position_evidence,g.tier,g.game_ovr,g.tier_min,g.tier_max,
 g.game_rating_basis,g.game_rating_evidence,g.rating_provisional
FROM game_draft_cards d JOIN game_card_profiles g USING(edition_year,team_id,player_id);
