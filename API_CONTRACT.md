# FCa32 server and game API

## Local development

Requires Node.js 24 or later and `redis-server` on your `PATH` for the development launcher. On macOS, install Redis with `brew install redis` if needed. Each package has its own dependencies and lockfile. On a fresh checkout, run `npm run data:fetch` to install the SQLite catalogs from the pinned GitHub Release, then run `npm ci` from the project root to install both packages.

| Terminal | Folder | Command | Address |
|---|---|---|---|
| Backend | `backend/` | `npm run dev` | API at `127.0.0.1:8000`, dedicated Redis at `127.0.0.1:6380` |
| Frontend | `frontend/` | `npm run dev` | Open `http://127.0.0.1:5173` |

The backend command opens SQLite, launches and stops its own Redis instance, and connects to Atlas in the background using `FCA_MONGODB_URI` from `backend/.env`. Redis is an in-memory cache. SQLite persists game state and keeps gameplay available during an Atlas outage. The backend logs when it connects to each recap service. Vite sends `/api` requests to the backend through its proxy. Both commands stop on a port conflict. Local ports are defined in `backend/config/dev-ports.ts`. Press Ctrl+C in each terminal to stop the services.

For a phone on the same Wi-Fi, stop the current frontend if it is running. From `frontend/`, start it with `npm run dev -- --host 0.0.0.0` and open the **Network** URL printed by Vite. The API and Redis stay bound to loopback.

From the project root, `npm run dev` starts both services, and `npm run dev:backend` and `npm run dev:frontend` remain available as shortcuts. For a production-style local run from the root, use `npm run build && npm start` and open `http://127.0.0.1:8000`. That server serves the built frontend and the API on the same origin. Run `npm test` from the root or `backend/` for tournament, probability, and multiplayer checks.

## Project layout

- `frontend/` contains the React app, Vite and TypeScript configuration, public preview data, and the production build in `dist/`.
- `backend/src/` contains the HTTP entry point, API routes, middleware, database access, and the game engine. The server and client use the same formation, tactic, and position rules from `frontend/src/config/`.
- `backend/db/` contains the seven read-only historical SQLite catalogs, normalized reference data, and an anonymized saved-game snapshot. Drafts, rooms, replays, playback position, stickers, and disputes live in `backend/db/.fca-state/game.sqlite` by default. Back up the live database with SQLite’s backup tools.
- `backend/scripts/` contains the launchers and card enrichment script. `backend/test/` contains the API and engine tests. `backend/.env.example` documents optional server credentials.

| Configuration | Meaning |
|---|---|
| `HOST`, `PORT` | Production bind address and port. Defaults to `127.0.0.1:8000`. Use a reachable address and a TLS reverse proxy to play across networks. |
| `FCA_STATE_FILE` | Path to the writable game SQLite database. |
| `FCA_ALLOWED_ORIGINS` | Comma-separated allowed browser origins for a separately hosted frontend. |
| `FCA_TRUST_PROXY_IPS` | Optional comma-separated IP addresses of reverse proxies. These peers must append the immediate client IP as the last `X-Forwarded-For` entry. With the default empty list, the server uses the socket address. |
| `FCA_MONGODB_URI`, `FCA_MONGODB_DB` | Optional MongoDB connection and database name for anonymous cup recaps. The database defaults to `fca32`. |
| `FCA_REDIS_URL` | Optional Redis connection for production. The development launcher manages its own Redis connection on port 6380. |
| `VITE_API_BASE_URL` | Optional API origin override for the frontend. Set it in `frontend/.env` or the build environment. Same-origin requests are the default. |
| `VITE_PREVIEW_DATA=true` | Explicitly enables the static archive preview through `frontend/.env` or the build environment. Live rooms require the backend. |

The [Azure deployment guide](DEPLOYMENT.md) covers the production environment file and the checks for each optional recap service.

The client sends an anonymous bearer credential stored in the browser. The credential owns its drafts, room seat, and album. Use separate browser profiles when testing distinct managers on one machine. An invite carries the room code. Join passwords are stored with a per-room salt and scrypt. Password work runs asynchronously with bounded concurrency. Membership and capacity are checked again in the write transaction. A host can leave and transfer control to the next manager. A new room accepts seats until drafting starts. AI fill open tournament spots at kickoff.

The production server restricts scripts to its own origin and serves only supported static file types within `frontend/dist/`. If that frontend is built with a separate `VITE_API_BASE_URL`, set the same value in the backend environment so its content security policy permits that API origin.

Each human saves their own team name, formation, mindset, and compatible playstyle with the ready action. Ready managers can reopen setup while the room is in the lobby. Once every joined manager is ready, the host can explicitly start the draft. A lone ready host can start with AI opponents. The draft uses round-robin seat order, server-owned deadlines of 20, 30, or 45 seconds, and an automatic eligible pick when the clock expires. Another team rerolls to an eligible squad with a different team and edition. Readiness, deadlines, picks, and the room revision are committed to SQLite. Reconnecting clients fetch the current turn. Only the host can kick off after all XIs are filled.

Before kickoff, From Memory draft responses use zero placeholders for card ratings and attributes, omit rating tier metadata, and return `null` for team ratings. The server retains the real ratings for simulation. The historical archive remains publicly browsable.

Free Mode opens the historical squad catalog for the selected competition. A solo draft or room member can save a shortlist of 1–30 squad editions. Each room member chooses their shortlist after the host starts the draft. Timed rooms begin turns after everyone submits a shortlist. After each pick, the manager chooses a shortlisted squad or Random before rolling. Random draws from shortlisted squads with an eligible pick. The first rolled roster determines the featured team for the album sticker.

World Cup and Champions League drafts and rooms accept an optional `draftRange` with inclusive `from` and `to` edition years. Both endpoints must exist in the selected competition, and `to` must be at least `from`. The range applies to rolls, rerolls and Free Mode selections. Archive browsing can use `fromEditionYear` and `toEditionYear` to list the same range. League drafts use their selected season, and daily challenges use their shared pool.

Solo drafts and rooms also accept `aiOpponentRange` with inclusive `from` and `to` years from the selected competition or league catalog. It limits campaign and practice opponents independently of `draftRange`. When a cup cannot fill its selected format, it uses the largest smaller knockout bracket that fits all managers and the eligible teams. A custom league uses a generated schedule with clubs from the range. An unusable pool returns HTTP 422 with `OPPONENT_RANGE_TOO_SMALL`.

Drafts display an increasing SQLite-backed **Seed #N**. Random seeds stay in the game database. The server caches up to 12 decoded tournament snapshots for 120 seconds each, keyed by their persisted revision. Cache expiry leaves stored rooms, tournaments, and replays available.

The backend keeps recaps for completed tournaments. A recap contains an independent ID, competition, starting round, manager and match counts, regulation and extra-time goals, and completion time. SQLite records the recap with the result. An optional background worker mirrors recent recaps to MongoDB with a 30-day retention period and caches the feed in Redis for 75 seconds. Game requests read SQLite and the last available feed in memory. Both connections can be configured in the server’s environment or in `backend/.env` based on `backend/.env.example`.

## REST

Prefix each route with `/api/v1`. Errors return `{ code, message }`. Payloads are JSON, checked server-side, and capped at 16 KiB. Rate limits use per-process windows and return HTTP 429 with `Retry-After`. The main limits per minute are 1,800 API calls per IP, 240 private calls per browser credential, 90 draft edits per credential, 45 join attempts and 12 room creations per IP, 16 password checks per room and IP, 10 kickoffs per credential and 24 per IP, and 8 disputes per IP.

Draft edits and the initial kickoff take a `revision` from the latest session’s `draftRevision`. The server checks ownership, lock state, and revision within the same write transaction. A stale draft edit returns HTTP 409 with `STALE_DRAFT`. Fetch the current session before retrying. Repeat host kickoff requests return the existing simulation.

Solo drafts and rooms accept `editableTactics` at creation. It defaults to locked and cannot be changed in a running draft or room. Manual playback in an editable campaign opens a pre-match window before the next round with a human fixture. Everyone with an upcoming fixture can submit their own mindset and playstyle or keep the current setup. The host starts play once the other managers with fixtures have confirmed. Automatic playback advances directly. When tactics change, the engine uses the original seed and locked XIs, applies the new tactics from that round, and verifies the earlier fixtures before saving the updated campaign.

Campaigns can set `aiLegTactics` to `locked` or `editable`. A lock reuses the AI team's first plan against the same opponent in UCL knockout legs, domestic return fixtures and World Cup rematches. Set `aiTacticsSource` to `historical` to use the imported formations and playstyles for the opponent's competition and squad season. If a domestic league profile is missing, new campaigns can use the same club and season's UCL or European Cup profile. A season with incomplete historical coverage may require a custom AI opponent range. `editableTactics` controls whether managers can change their own tactics during manual playback.

| Route | Purpose |
|---|---|
| `GET /health` | Readiness probe. |
| `GET /bootstrap` | Competition counts, showcase cards, daily setup, and available league catalogs. |
| `GET /archive/squads` | Search and paginate using competition or `catalogId`, edition year, and stage filters. `playable=true` lists squads with player cards. Pages start at 1 and accept up to 300 squads. A page past the results returns an empty list and the filtered total. |
| `GET /archive/squads/:squadId` | Read a historical squad and its playable cards. URL-encode the ID. |
| `GET /album?competition=ucl\|worldcup` | Read the credential’s album progress, earned sticker IDs, and starting squads. |
| `GET /scorers?competition=all\|ucl\|worldcup` | Rank the credential’s players by goals and assists in completed tournament campaigns. |
| `POST /sessions`, `GET /sessions/:id` | Create or resume a solo, daily, or free draft. Free sessions accept optional `freeSquadIds` and `deferFirstDraw`, which leaves a preselected squad available for the first roll. Standard and free club drafts accept `leagueId` and `leagueEditionYear`. League free picks come from the selected season. |
| `POST /sessions/:id/reset` | Delete the caller’s unplayed solo draft, including any practice progress within it. |
| `PATCH /sessions/:id/setup` | Set team name, formation, mindset, playstyle, draft difficulty, and the simulation preset before rolling. Send `lockSetup: true` to save and lock these choices in one request. Draft responses expose `setupLocked`. The first draw also locks setup for clients that roll directly. Daily challenges use their preset setup. |
| `POST /sessions/:id/roll`, `/picks`, `/slots/swap` | Server-validated draft operations. Move a player into an empty compatible slot or swap two players who each support their new role. Moves to empty slots refresh the current draw’s available positions. |
| `POST /friends/rooms` | Create a room using room name, competition, optional password, starting round, and Classic or From Memory draft mode. Use `mode: "free"` for archive shortlists. Standard rooms use a 20/30/45-second pick timer. A club room can include `leagueId` and `leagueEditionYear` for a season with a draft pool. |
| `GET /friends/rooms/:code/preview`, `POST /friends/rooms/:code/join` | Discover whether the code requires a password, then join using the code and password when required. |
| `GET /friends/rooms/:code`, `POST /friends/rooms/:code/leave` | Get readiness and the current turn, or leave and pass hosting to the next remaining manager when applicable. |
| `POST /friends/rooms/:code/ready`, `POST /friends/rooms/:code/start-draft` | Update readiness with the current draft revision and complete setup, or allow a ready host to begin a draft. |
| `POST /friends/rooms/:code/squads` | Save the caller’s Free Mode shortlist with `freeSquadIds` and the current draft revision. |
| `POST /friends/rooms/:code/restart-draft` | Restart the caller’s completed XI before kickoff with the same setup and shortlist. Keep the active turn deadline if another manager is already picking. |
| `POST /friends/rooms/:code/dissolve` | Allow only the host to dissolve the room for every manager. Earned stickers and completed replays are preserved. |
| `POST /sessions/:id/simulate/start` | Lock all entrants, choose distinct historical AI squads, and generate the tournament once. |
| `GET /sessions/:id/tactics` | Return historical result counts for the competition and a documented league playstyle sample where available. Accept `style` and `playstyle` to estimate 90-minute odds for the XI using the engine. |
| `POST /sessions/:id/simulate/tactics` | Submit the caller’s mindset and playstyle with the revision of the current manual pre-match window. Omit the tactic fields to keep the current setup. |
| `GET /sessions/:id/practice`, `POST /sessions/:id/practice` | Play a private practice friendly with a ready XI or managed club. POST accepts `kickoff`, `resume`, or `reset` with the draft revision. Kickoff accepts a compatible formation, mindset, and playstyle for the friendly. Editable tactics also allows changes at half-time. Practice progress is separate from campaign results and room revisions. |
| `GET /sessions/:id/simulate/state` | Read the current round, playback step and timestamp, and the viewing manager’s featured match. The viewer’s match opens first when present. Other human fixtures follow in bracket order. When no humans have a fixture, all clients open the first match. The match selector still lists every fixture. |
| `POST /sessions/:id/simulate/advance` | Submit `{ action, revision }` as host. Use `next_match` when the host finishes playback and `continue_stage` at a stage break. When the host advances normally, guests finish the current fixture at their own playback speed before opening the next one. `skip_match` can also take a `matchId` and reveals that match’s full-time result. `skip_round` advances past the current stage, including both legs where applicable. `skip_to_end` reveals cup results. These two stage skips carry `playbackResetRevision` so viewers can open the new stage immediately. During a final, only `skip_match` is available for skipping. Stale revisions return the current state. |
| `GET /sessions/:id/simulate/replays` | Return published rounds and their saved match events. New fixtures also include graphical playback metadata for each team's selected mindset and lineup positions, plus separately recorded non-card fouls. |
| `GET /sessions/:id/sticker` | Read the earned sticker and campaign record, including the final table position for a completed league season. |
| `POST /sessions/:id/next-season` | Start the next draft with the completed league’s lineup, opponents, and accumulated familiarity. Repeating the request returns the same new draft. |
| `POST /disputes` | Queue a rating or position dispute for a real archive card. |

## Tournament rules

The archive supplies cross-era players and opponents. Full campaigns always use the modern competition structure across that pool.

- **Champions League.** 36 teams, four pots, and eight unique opponents per team with four home and four away games. Each club plays one home and one away fixture against each pot. The top eight advance directly to the Round of 16, positions 9–24 play off, and the rest are eliminated. Knockout ties through the semis are decided on aggregate without away goals. The final is neutral and single leg. A standalone Round of 32 is a custom friends-room format. The synthetic draw uses XI strength as the cross-era coefficient and minimizes association conflicts and home/away streaks. [UEFA league draw rules](https://documents.uefa.com/r/Regulations-of-the-UEFA-Champions-League-2026/27/Article-16-Draw-system-league-phase-Online) · [UEFA knockout draw and seeding](https://documents.uefa.com/r/Regulations-of-the-UEFA-Champions-League-2026/27/Article-19-Draw-system-knockout-phase-Online)
- **World Cup.** 48 teams in 12 groups of four. The top two and eight best third-place sides advance to the Round of 32. The knockout schedule and all 495 Annex C allocations are stored in the server. The semis feed both the final and third-place match. Neutral knockout draws go to extra time and penalties. A cross-era XI-strength prior replaces the contemporary FIFA ranking only as the final synthetic tiebreak. [FIFA competition format](https://www.fifa.com/en/articles/article-fifa-world-cup-2026-mexico-canada-usa-new-format-tournament-football-soccer?pubDate=20250524) · [FIFA regulations and Annex C](https://digitalhub.fifa.com/m/636f5c9c6f29771f/original/FWC2026_regulations_EN.pdf)

## Simulation

New live campaigns use engine version 3. Its formation slots come from the current pitch. The adapter uses archived OVRs, playable positions, individual attributes, and shared club seasons or international editions with recorded appearances. It links people across catalogs using stable player IDs or unambiguous names or aliases with an exact birth date. Realistic is the default. Skillful, Arcade, and Mastermind progressively increase the influence of team strength and managerial choices.

Historical AI use recorded team-edition players when available. In cups, known historical tactics and opponent-aware AI set their game plans. League AI choose a season-long identity without looking at the opposing lineup. The match engine creates goals, assists, cards, saves, shots and shootout attempts. The competition schedulers handle bracket rules and aggregate scores. The server saves each generated score and timeline. Reconnecting clients and replays use the saved timeline, including campaigns generated with older engines. The static data preview is a scripted demonstration.

The tactics lab uses a separate friendly. A halftime substitution of formation or tactics preserves events through minute 45 and applies the new settings to the second half. Friendly results stay outside the album, standings and scorer totals.

The optional graphical pitch uses the same playback clock and recorded match events as the scoreboard. The Canvas engine illustrates the formations, tactics and ball movement between recorded events.

### League catalogs and calibration

Archive League uses twelve cross-era teams from the Champions League archive. The five domestic SQLite catalogs start with the English Football League in 1888/89, La Liga in 1928/29, Serie A in 1929/30, France's top division in 1932/33, and the Bundesliga in 1963/64. They include every officially completed season through 2025/26 plus snapshots of the five 2026/27 seasons. Wartime seasons outside the official records are omitted. [League catalog manifest](backend/db/league-catalogs.json)

The December 2026 snapshot contains 473 seasons, 8,873 club-season entries and 158,632 recorded match results. Named player cards cover at least part of the squad for 6,508 club-season entries. Every season has some named player records. All 96 current clubs have playable XIs. Historical roster coverage varies by league and edition.

- `GET /bootstrap` includes available league editions, scheduled and recorded fixture counts, the historical champion and player card coverage by club. In-progress editions expose the dates of their results and lineup snapshots. `POST /sessions` accepts `leagueId`, `leagueEditionYear` and an optional `leagueClubId` to manage a club from any domestic league edition. Editions with limited roster coverage require a club. Omitting the year selects the latest available edition.
- `GET /archive/squads?catalogId=la-liga&editionYear=2018` browses club-season rosters. Squad detail uses the prefixed squad ID and includes the manager, formation counts, shot share, tactic classification and evidence source.
- Domestic drafts use the clubs from the selected league season. The first draw anchors the XI to its club's place on that edition's calendar. AI clubs use their observed compatible shapes and documented or estimated club-season tactics. Ligue 1 2019/20 plays the 279 fixtures that took place, and final standings use points per game. The next-season option keeps the edition, clubs and XI and carries the simulated familiarity forward.
- Ratings use league minutes, role-cohort performance, scoring, recorded assists, defensive results and title contribution. Short stints are discounted. Upper-tier ratings compare each player's seasons within the same league, using available evidence for both seasons, so career peaks stand apart. In-progress ratings blend observed form with recent ratings from that league. Verified retirees alone can reach 98–99. Transfermarkt player IDs stay stable across leagues, while a card is unique to its league, season, club and player. Club-season chemistry weights observed co-play and discounts appearances with unresolved overlap.
- The match archive records on-field and officially awarded scores separately. Transfermarkt assist definitions can differ from official league totals. Formation and lineup coverage varies, with 2012/13 lacking source lineup positions. The importer records verified role exceptions and marks other fallbacks. Tactics inferred from shots, formations and results are estimates. Historical tracking for block height and pressing is unavailable in these files. [Transfermarkt dataset](https://github.com/dcaribou/transfermarkt-datasets) · [Football-Data fixture statistics](https://www.football-data.co.uk/data.php) · [FFF 2019/20 report](https://media.fff.fr/uploads/document/ebe701d2b3b355e77b00d3badd780254.pdf#page=34)
- Older club campaigns use scoring and conceding rates relative to each league season. They handle two-point wins, French bonus points in 1973/74 through 1975/76, France's first championship final, Italy's 1945/46 regional qualification and Spain's 1986/87 split. The qualifying clubs follow the simulated standings. Historical sanctions and relegation play-offs beyond the league season are outside the simulation. [France historical tables](https://www.rsssf.org/tablesf/franfullhist.html) · [Italy 1945/46](https://www.rsssf.org/tablesi/ital46.html) · [Spain 1986/87](https://www.bdfutbol.com/es/t/t1986-87.html)
- Seasons with scorelines only use club ratings and unnamed match events. Partial squads use the documented players in their playable positions and leave the remaining event attributions unnamed. Roster records show available player statistics and mark missing values. Documented lineups support co-play chemistry. When only season totals exist, recorded club overlap receives reduced chemistry weight. Tactical styles without historical documentation are estimates based on era and club results.

To rebuild the domestic catalogs and their calibration from the bundled archive and the public fixture CSVs, run from the repository root.

```sh
python3 backend/scripts/domestic/fetch_match_stats.py /tmp/fca32-domestic-match-stats
python3 backend/scripts/domestic/build_leagues.py --stats /tmp/fca32-domestic-match-stats
```

The domestic calibrator samples 560 drafts per league and fits each of the 70 editions independently. It stores historical targets and results from six independent simulation seeds per edition in [league-era-calibration.json](backend/db/reference/league-era-calibration.json). Restart the backend to load a regenerated catalog or calibration. `npm --prefix backend run calibrate:engine -- --write` separately regenerates cup and Archive League settings.

For the 398 earlier seasons, stage the source files below in a directory and run the historical importer against the modern catalog files. The importer can also refresh a single catalog with `--league`. The historical calibration fits each edition's goals, draws and home scoring share and measures them on three separate simulation seeds.

| Source files | Coverage |
| --- | --- |
| `england.csv`, `spain.csv`, `france.csv`, `germany.csv`, `italy.csv` | Results from [engsoccerdata](https://github.com/jalapic/engsoccerdata/tree/master/data-raw) |
| `france-rsssf.html`, `F1-1994.csv`, `germany-92.html`, `italy-47.html`, `italy-48.html` | Fixture corrections from [RSSSF France](https://www.rsssf.org/tablesf/franfullhist.html), [Football-Data](https://www.football-data.co.uk/mmz4281/9495/F1.csv), [RSSSF Germany](https://www.rsssf.org/tablesd/duit92.html), [RSSSF Italy 1946/47](https://www.rsssf.org/tablesi/ital47.html) and [RSSSF Italy 1947/48](https://www.rsssf.org/tablesi/ital48.html) |
| The five competition ZIPs and `11footy-players.zip` | 2001/02 through 2011/12 lineups and player totals, CC BY-NC 4.0. [11footy](https://github.com/fm-devlab/11footy-dataset/releases/tag/11footy-2026-11-10) |
| `english-player-guide.txt`, `bundesliga-full.txt`, `pl-player_seasons.csv` | Archived English and German appearance and goal totals. Convert the guides to their single-column text with `pdftotext -layout`. [English guide](https://www.historical-lineups.com/english-first-division/player-guide-1949-1989.html) · [Bundesliga guide](https://www.historical-lineups.com/wp-content/uploads/2024/07/Bundesliga-Player-Guide-1963-2023-1.pdf) · [Premier League player seasons](https://github.com/ethankaufman/PL-History-Dashboard) |
| `italian-league-players.csv` | The public Ore15 table fields `giocatore,squadra,stagione,ruolo,data_nascita,nazione,pres,pres90,gf,am,esp,sos,sub`. [Ore15 Serie A appearances](https://ore15.it/presenze-serie-a) |
| `spain-2000-01.json` | Sergio Lois's 2000/01 match and player export, CC BY-NC 4.0. [Zenodo dataset](https://zenodo.org/records/7341037) |
| `france-1950-teams.txt`, `Weeks-01-121.txt`, `Weeks-13-22-1.txt`, `Weeks-23-34-2.txt` | 1949/50 French team and lineup PDFs converted to text by reading each page's left column before its right column. [French 1949/50 archive](https://www.historical-lineups.com/french-first-division/seasons-1950-to-1959/season-1949-50.html) |
| `backend/db/reference/league-squad-supplements/*.csv` | Supplemental named player records for selected older club seasons. Each record includes its source. [National Football Teams archive](https://www.national-football-teams.com/leagues/174/1928_1/Spain.html) · [Preston 1888/89 squad](https://en.wikipedia.org/wiki/1888%E2%80%9389_Preston_North_End_F.C._season#Appearances_and_Goals) · [Torino 1945/46 squad](https://www.batsweb.org/sport/torino/formazioni/anni1946.htm) |
| `backend/db/reference/league-squad-supplements/*.open.csv` | League appearances from the open OpenFootballBase release and selected English and French founding-season tables. The extracted and normalized rows include article links. [OpenFootballBase 1.43.2](https://github.com/florentfougeres/OpenFootballBase-Data/releases/tag/data-1.43.2) · [Wikipedia license](https://creativecommons.org/licenses/by-sa/4.0/) · [Wikidata license](https://creativecommons.org/publicdomain/zero/1.0/) |
| `backend/db/reference/league-squad-supplements/*.wiki.csv` | League appearance totals, recorded positions and available goals for early English, Spanish and French seasons. These adapted records include per-row links to the Wikipedia articles and position sources under CC BY-SA 4.0. [Liverpool 1902/03](https://en.wikipedia.org/wiki/1902%E2%80%9303_Liverpool_F.C._season) · [Barcelona 1977/78](https://en.wikipedia.org/wiki/1977%E2%80%9378_FC_Barcelona_season) · [Saint-Étienne 1956/57](https://fr.wikipedia.org/wiki/Saison_1956-1957_de_l%27AS_Saint-%C3%89tienne) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

```sh
python3 backend/scripts/domestic/extend_history.py /tmp/fca-early-src
python3 backend/scripts/domestic/season_form.py
python3 backend/scripts/domestic/extend_history.py /tmp/fca-early-src --season 2026 --results /tmp/fca-current-results
npm --prefix backend run calibrate:leagues -- --write
```

Apply the Wikipedia roster supplements after rebuilding the historical catalogs and before the historical calibration.

For the current import, place `E0-2627.csv`, `SP1-2627.csv`, `I1-2627.csv`, `D1-2627.csv` and `F1-2627.csv` in the results directory. The import checks match scores shared by both sources and keeps the full fixture list available for simulation. Played fixtures alone contribute to current calibration and historical match counts. The saved 2026/27 results run through 6–7 December 2026 and the available player records through 8 November 2026. [Football-Data download page](https://www.football-data.co.uk/downloadm.php) · [11footy lineup release](https://github.com/fm-devlab/11footy-dataset/releases/tag/11footy-2026-11-10)

The historical and in-progress fits and their holdout results are in [early-league-calibration.json](backend/db/reference/early-league-calibration.json).

To regenerate the open supplements, keep the downloaded archive and HTML responses intact. The local copies are in `backend/db/sources/historical-rosters.local/raw/`. Unpack the release to a separate folder and run the following with DuckDB and Beautiful Soup available in Python.

```sh
python3 backend/scripts/domestic/backfill_open_rosters.py backend/db/sources/historical-rosters.local/raw /tmp/openfootballbase
```

The importer reads the open supplements after higher-priority rosters. It checks the recorded division, club and season, preserves distinct transfer stints and retains existing cards for possible same-club duplicates. It checks normalized names and birth dates within one day in that club-season. Wikidata identities and unique Transfermarkt IDs come from the release. The card evidence preserves the original role and tags positions inferred from career records. Early half-back and inside-forward labels map to playable slots using the season. Season totals alone carry reduced chemistry weight.

The Wikipedia season importer reads the local `wikimedia-seasons` snapshots, their `sources.json` manifest and the reviewed individual totals in `career-totals.json`. Run it with Beautiful Soup available in Python.

```sh
python3 backend/scripts/domestic/backfill_wiki_rosters.py backend/db/sources/historical-rosters.local/raw/wikimedia-seasons /tmp/fca32-wiki-rosters
python3 backend/scripts/domestic/import_roster_supplements.py /tmp/fca32-wiki-rosters --out /tmp/fca32-catalog-copies
```

The incremental importer stages copies for review. The new cards carry provisional ratings and preserve unknown appearances-related statistics such as minutes and starts. After installing the copies, pass the generated `changed-editions.json` to `npm --prefix backend run calibrate:history -- --editions <path> --write` to refresh the affected seasons.
For a full rebuild, calibrate all historical editions with `npm --prefix backend run calibrate:history -- --write` after installing those copies.

## Card profiles

The World Cup and Champions League databases include a `game_card_profiles` table and a `game_enriched_cards` view. The game API and static preview expose the edition rating as `ovr` and the source rating as `archive_ovr`. The career tier uses the player's prime OVR in that competition. The peak bands are Normal 1–86, Heroes 87–89, Legends 90–92, Immortals 93–95, and Gods 96–99. Editions rated 96–99 use the sub-ranks Demigod, Divine, Deity, and The Eternal. These sub-ranks have no quotas.

The supplied competition-specific peaks live in `backend/db/reference/competition_ratings.json`. Listed players are matched by archive ID and date of birth. Prime editions use the supplied peak. Other editions use a lower OVR based on the archive rating, playing record, awards, and hand-reviewed edition adjustments. Editions with limited playing time can fall to the player's floor. Heroes can fall to 85. Legends, Immortals, and Gods normally have a floor of 90, with named exceptions for players such as Messi and Marquinhos. Cristiano Ronaldo peaks at 94 in the World Cup and 97 in the Champions League. An unlisted player needs a standout performance or individual award in the same competition and supporting editions to reach 90. Modeled peaks cap at Immortals. A World Cup career ending before 1950 and a single-edition career cap at 95. Players marked provisional cap at 97. Only manually ranked and retired players can reach 98 or 99. [FIFA World Cup edition histories](https://www.fifa.com/es/articles/todos-los-mundiales-de-la-historia-campeones-sedes-y-mejores-jugadores) · [UEFA European Cup and Champions League history](https://www.uefa.com/uefachampionsleague/history/)

Playable roles come from detailed archive entries, dated EA position snapshots, historical profiles, and name-and-birth-date matches to Transfermarkt career positions. Where detailed roles are unavailable, the card labels them as estimated. Picks, swaps, and AI lineup construction use these same roles. Run `python3 backend/scripts/enrich_cards.py` to rebuild both profile tables and refresh the static preview’s card shards and showcase from the bundled inputs.
