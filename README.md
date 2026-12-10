# FCa32

FCa32 is a football draft and simulation game you can play solo or with friends. Build a starting XI from historical squads, choose how they play, and see how they fare in a tournament or a full league season.

## How to play

1. **Pick a competition.** Choose the World Cup, the Champions League, or a domestic league. Leagues include the Premier League, La Liga, Bundesliga, Serie A, and Ligue 1.
2. **Build your XI.** Choose a formation, mindset, and playstyle. Roll historical squads and sign one player from each draw, or use **Free Mode** to choose squads directly. In leagues, select a season and draft your own XI or manage an available club from that season.
3. **Play solo or with friends.** Start a solo run, or use **With Friends** to create a room and invite other managers by link or room code.
4. **Simulate and review.** Lock in your lineup, watch the fixtures at your own pace, and review the standings or knockout bracket. The final sticker records your campaign and lineup.

## How the simulation works

- **Drafting.** A seeded draw selects a squad from the competition or season you chose. The game checks position eligibility and prevents the same player from occupying two slots, even when they have cards from different years.
- **Chemistry.** Players gain familiarity from recorded time together at clubs or national teams and from matches played together in a run. The engine combines this with role compatibility and weights links between positions on the pitch. Additional time together has diminishing returns.
- **Matches.** Player quality, position fit, formation, chemistry, and tactical fit determine attack, midfield, and defence ratings. The engine turns the matchup into expected scoring rates and uses a seeded, minute-by-minute simulation for shots, goals, penalties, and cards. Score changes and dismissals affect the remaining minutes.
- **Competitions.** The scheduler advances winners or updates the league table using the selected format’s rules. Domestic seasons use historical fixtures where available. A given seed and the same simulation inputs reproduce the result.

Historical coverage varies by competition and season. Some player positions and ratings are modeled where records are incomplete.

## Run locally

You’ll need **Node.js 24 or newer**, npm, and `redis-server` on your `PATH` for the development launcher.

```sh
git clone https://github.com/FearSmoker/FCa32.git
cd FCa32
gzip -dk backend/db/UCL_Player_Dataset.sqlite.gz
npm install
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The development launcher starts the frontend and backend together. The Champions League catalog is compressed in Git to fit GitHub’s file limit. Unpack it once in each fresh checkout.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the frontend and backend for local development |
| `npm test` | Run the backend tests |
| `npm run typecheck` | Check the frontend TypeScript types |
| `npm run build` | Build the frontend into `frontend/dist` |
| `npm start` | Serve the production frontend and API after a build |

## Project structure

- [`frontend/`](frontend/) — React, TypeScript, and Vite. Contains the draft board, historical squad browser, match playback, and multiplayer interface.
- [`backend/src/`](backend/src/) — Node.js API, match engine, competition scheduler, and room logic.
- [`backend/db/`](backend/db/) — Read-only SQLite catalogs and reference data. The backend stores sessions and room state in a separate SQLite database. Set `FCA_STATE_FILE` to choose where that database lives.
- [`backend/test/`](backend/test/) — Tests for the engine, competitions, and API.
