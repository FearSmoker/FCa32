# FCa32

FCa32 is a football draft and simulation game you can play solo or with friends. Build a starting XI from historical squads, choose a tactical identity, and see how your team fares across a World Cup, a Champions League campaign, or a full domestic league season.

## Playing FCa32

| Mode | How it works |
| --- | --- |
| **Solo draft** | Choose a competition, formation, mindset, and playstyle. Roll a historical squad, pick an eligible player, and repeat until your XI is full. |
| **Free Mode** | Play solo or create or join a room with friends. Each manager shortlists 1–11 archive squads and builds an XI at their own pace. |
| **With Friends** | Create a room, share the invite, and compete in a timed draft and shared campaign. Rooms support up to eight human managers, subject to the competition format. |
| **Manage a club** | Choose an available club and season in a domestic league. Play that edition’s schedule and, after finishing, run the season again with your XI’s accumulated familiarity. |

The domestic competitions are the **Premier League, La Liga, Bundesliga, Serie A, and Ligue 1**. Historical squad coverage varies by edition, so the league setup shows which seasons support a custom draft and which clubs have usable rosters. The World Cup and Champions League also offer a daily draft. Classic shows player ratings while you pick. From Memory hides the ratings until the lineup is locked. Choose the draft mode when creating a room.

Roll after each pick to reveal the next roster. Before kickoff, **Restart Fresh Draft** gives you a new XI with your existing settings. In a room, this affects only your own XI. **Reset draft** clears an unplayed solo draft and returns you to the Hub. Anyone can leave a room. The host can dissolve it for everyone.

Before kickoff, check the pitch for eligible positions and chemistry links. The Tactics Lab shows the XI’s movement, archive win/draw/loss rates, and estimated odds for the selected tactics. Choose **Locked tactics** or **Editable tactics** when creating a draft or room. Editable campaigns let each manager prepare their own XI between fixtures in Manual mode. Automatic mode advances without the tactics screen.

After kickoff, watch fixtures at **Slow**, **Normal**, **Fast**, or **Ultra** speed and open the full standings, knockout bracket, or match replays. Your final sticker records the XI, standout scorers, and the stage or league position you reached. Completed stickers contribute to your album and scorer totals.

## Run locally

Install **Node.js 24 or newer** and **Redis**. The development launcher uses `redis-server` from your `PATH`. On macOS, Homebrew provides Redis.

```sh
git clone --depth 1 https://github.com/FearSmoker/FCa32.git
cd FCa32
npm run data:fetch
npm ci
npm run dev
```

Open [FCa32 at localhost:5173](http://127.0.0.1:5173). Vite serves the frontend and proxies `/api` to the Node backend on port `8000`. The launcher starts its own Redis instance on port `6380`. Use a second browser profile or an incognito window to join a local room as a different manager.

| Command | Purpose |
| --- | --- |
| `npm run data:fetch` | Download the pinned historical catalogs and verify their SHA-256 checksums |
| `npm run dev` | Start the frontend and backend together |
| `npm run dev:frontend` / `npm run dev:backend` | Run each service in its own terminal |
| `npm test` | Run the backend test suite |
| `npm run typecheck` | Check frontend TypeScript types |
| `npm run build` | Produce the frontend build in `frontend/dist` |
| `npm start` | Serve the frontend build and API on the same origin |

For a production-style run, build the frontend and then run `npm start`. The server binds to `127.0.0.1:8000` by default. `/api/v1/health` provides a readiness check. See the [Azure deployment guide](DEPLOYMENT.md) for the systemd service, private environment file, persistent saves, and optional Redis and MongoDB setup. The [API contract](API_CONTRACT.md) covers requests, responses, and data imports.

## How the algorithms work

### 1. Historical squads and draft eligibility

Each card represents a player at a specific club or national team in a specific season or edition. The card carries that edition’s rating, positions, and evidence available from the archive. The simulation adapter can link careers across catalogs using stable source IDs or an unambiguous name or alias with an exact birth date. This allows a club partnership and a national-team partnership to contribute to chemistry across competitions.

The draft uses a seeded shuffle derived from the session seed, draw number, and reroll action. Before accepting a draw, the backend checks that the squad can supply at least one player for an open role the manager can still fill. It validates each pick against the current draw, the formation slot, and identities already selected. The same player can have several era cards, but can occupy only one slot in an XI. Rerolls are limited per pick, and league draws use the selected season. In Free Mode, managers can select the source squad directly.

The same position rules drive the pitch, eligible-slot highlights, and server validation. Use Roll Squad before each pick. In Free Mode, the next roll opens the last selected squad unless you choose a different one. Each accepted pick updates the draft revision and the lineup’s ratings and chemistry. [Draft routes](backend/src/routes/game.mjs) · [Position rules](frontend/src/config/positionRules.ts) · [Archive adapter](backend/src/game/engine/adapter.mjs)

### 2. Chemistry and familiarity

Chemistry is calculated in pairs. The engine looks for shared club seasons and national-team editions, giving stronger weight to observed time together on the pitch. Unresolved overlap and roster-only records contribute weaker evidence. If two sources describe the same season, the adapter uses the stronger evidence once. It also discounts seasons far from the two selected card editions.

At pair level, familiarity follows a saturation curve. In the formulas below, `shared` is the weighted historical overlap, `played` is the number of matches logged together during the campaign, and `matchesPerSeason` and `saturation` are engine parameters.

```text
experience  = shared + played / matchesPerSeason
familiarity = 1 − exp(−experience / saturation)
link        = clamp(1 − (1 − roleFit) × (1 − 0.9 × familiarity) × (1 − affinity)
                    + partnershipBonus, 0, 1)
```

`roleFit` accounts for complementary roles and the engine’s player attributes. `affinity` provides a smaller national or language contribution. To rate the XI, the engine weakens links for positional mismatches, prioritizes nearby roles and the central spine, and blends a weighted pitch score with a smaller average across all pairs. It measures and subtracts the formation’s structural bias against a reference 4-3-3. Attack, midfield, and defence therefore receive their own chemistry contribution.

The display maps the calibrated neutral point to **50**, strong familiarity to roughly **90**, and exceptional familiarity to **100**. The simulation uses the raw chemistry against the calibrated neutral point with a capped effect on each team line. Championship results and the on-pitch familiarity evidence serve different parts of the model. [Chemistry engine](backend/src/game/engine/football-engine.mjs) · [Evidence weighting](backend/src/game/engine/adapter.mjs)

### 3. Team ratings and tactics

The engine starts with the players’ edition ratings adjusted for position. It aggregates them into **attack**, **midfield**, and **defence**, with goalkeeper ability contributing to defence. Each line combines player quality, formation presence, chemistry, and playstyle fit. Playstyle fit evaluates both the shape and the roles available to execute the chosen style. The engine weights attack, midfield, and defence into an overall strength score for comparisons and cup seeding.

Mindset and playstyle also affect the fixture itself through factors such as attacking commitment, tempo, and the matchup between styles. Historical club results supply a baseline when lineups are incomplete, while the available players still inform the XI. In some sparse historical fixtures, the engine can generate a team event without guessing the player responsible. [Team ratings](backend/src/game/engine/football-engine.mjs) · [Historical club models](backend/src/game/historical-clubs.mjs)

### 4. Match simulation and probability

The match engine converts both teams’ ratings into regulation-time scoring rates. It applies an exponential adjustment for the attack-versus-defence and midfield gaps, then factors in the competition’s scoring baseline, the tactical matchup, both teams’ tempo and mindset, and venue. Seeded form and goalkeeper form add match-to-match variation. The base rate for each side is bounded between `0.15` and `5` expected goals per 90 minutes.

Live match results come from a **minute-by-minute event simulator**. Each minute uses the current rate and match state to sample shots, penalty incidents, and bookings. It assigns scorers and assists using weighted football roles, adjusts rates as teams lead or trail and when a player is sent off, and records the events that drive the replay. Decisive matches can go to extra time and then a shootout. In two-legged ties, the second leg starts with the first leg’s aggregate margin. The tactics lab applies halftime changes to the remaining minutes of a separate practice fixture.

The separate **pre-match probability model** uses independent Poisson goal distributions to calculate regulation win, draw, and loss probabilities. These estimates summarize a matchup. The event engine generates the actual result and its timeline. The same seed, inputs, and engine configuration reproduce the same simulation. [Match engine](backend/src/game/engine/football-engine.mjs) · [Fixture integration](backend/src/game/simulation.mjs)

**Realistic**, **Skillful**, **Arcade**, and **Mastermind** tune the influence of team strength, tactics, and match-to-match form. The engine loads stored calibration profiles by competition and, for domestic leagues, by edition where available. Those profiles let league scoring rates, draws, and home advantage vary across eras. [Engine profiles](backend/db/reference/engine-calibration.json) · [League calibration](backend/db/reference/league-era-calibration.json) · [Earlier era calibration](backend/db/reference/early-league-calibration.json)

### 5. Schedules, qualification, and replay

- **World Cup.** Full campaigns use 48 teams in 12 groups of four. The top two of each group and the eight best third-placed teams advance. The scheduler uses the stored third-place allocation table to build the Round of 32, then runs a single-legged bracket and a third-place match.
- **Champions League.** Full campaigns use 36 teams in four pots. The scheduler gives each club eight distinct opponents with one home and one away fixture against each pot. It searches within the pots for assignments with fewer association conflicts and tries to reduce repeated home or away fixtures. The top eight go directly to the Round of 16 and places 9–24 enter playoffs. Knockout rounds use two legs through the semifinals, followed by a single neutral final.
- **Domestic leagues.** Seasons use the archive’s fixtures and participants where available. A drafted XI takes a club slot on that calendar, with each manager assigned a distinct slot in a multiplayer season. The scheduler handles edition-specific rules such as two-point wins, goal average, points per game, regional phases, or split tables where supported. The next-season option carries forward the XI and its accumulated familiarity.

The backend stores generated scores, events, table snapshots, and bracket results. Replay and reconnection therefore use the original simulation. The client’s speed control changes its playback clock, so each manager can watch the same fixture at their own pace. The host controls shared stage progression. Draft turns and deadlines are server-owned, and revision checks keep stale client actions from overwriting a newer pick. [Competition scheduler](backend/src/game/tournament.mjs) · [Playback clock](frontend/src/state/playbackClock.ts) · [API and room behavior](API_CONTRACT.md)

## Databases and saved games

| Path | Contents |
| --- | --- |
| `backend/db/WorldCup_Player_Dataset.sqlite` | World Cup editions, squads, cards, and match evidence |
| `backend/db/UCL_Player_Dataset.sqlite` | Champions League and European Cup data in its original SQLite format |
| `backend/db/{premier-league,la-liga,bundesliga,serie-a,ligue-1}.sqlite` | Domestic fixtures, teams, players, ratings, and season rules |
| `backend/db/reference/` | Calibration profiles, competition rules, and normalized roster references |
| `backend/db/saved-games.sqlite` | Anonymized SQLite snapshot with saved drafts, rooms, tournament timelines, and stickers |
| `backend/db/.fca-state/game.sqlite` | Default location for live, writable game state on your machine |

The seven original SQLite catalogs are published in [GitHub Releases](https://github.com/FearSmoker/FCa32/releases). The [catalog manifest](backend/db/catalog-release.json) pins the release, byte counts, and SHA-256 checksums. `npm run data:fetch` downloads missing catalogs into `backend/db/` and verifies existing files. It reuses catalogs that already match, so code-only deployments can keep the files on the VM's persistent disk.

When upgrading to a new catalog version, stop the backend and back up any local catalog edits. Run `npm run data:fetch -- --replace`, then start the backend. The downloader checks every new file before installing the set. It only reads or writes the catalog filenames in the manifest. The writable game database belongs at a separate private path, such as `/var/lib/fca32/game.sqlite` on the VM.

To publish an updated data set, attach the seven SQLite files to a new GitHub Release and update the manifest to that release with its exact file sizes and SHA-256 checksums. The backend reads SQLite files from disk when it starts. Deploy the manifest and fetch the matching files before starting the new release.

Inspect the anonymized saved-game snapshot with SQLite:

```sh
sqlite3 -readonly backend/db/saved-games.sqlite 'SELECT count(*) FROM stickers;'
```

The saved-game snapshot uses replacement browser, session, room, and tournament identifiers. Custom manager and room names are anonymized, and room password hashes and salts are removed. It is an archive for inspection. To keep original ownership and resume active saves across deployments, back up your live database privately and keep `FCA_STATE_FILE` pointed at its persistent location.

The Git repository contains the generated calibration and reference data, the two Ballon d’Or lookup inputs used by the card loader, and the game’s processed preview data. Bulk source downloads for rebuilding the catalogs are managed separately. Historical results and roster coverage vary. The data model distinguishes recorded evidence from estimates and uses fallback ratings when some records are absent. Dataset citations and import details are in the [API contract](API_CONTRACT.md#league-catalogs-and-calibration).

## Project layout

- [`frontend/`](frontend/) contains the React and TypeScript UI, pitch, draft and room flows, match playback, historical browser, and stickers.
- [`backend/src/`](backend/src/) contains the Node HTTP API, catalog and save storage, competition logic, and simulation engine. The game shares formation and position definitions with the frontend.
- [`backend/scripts/`](backend/scripts/) contains development launchers and data import, enrichment, and calibration tools.
- [`backend/test/`](backend/test/) covers the API, draft and room behavior, historical leagues, and simulation rules.
