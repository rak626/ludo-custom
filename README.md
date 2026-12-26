# Ludo Custom

A 2–4 player Ludo web game with local hot-seat play and room-based online multiplayer, built with vanilla HTML/CSS/JS + Vite and Supabase (Postgres + Realtime).

- Game rules and product spec: [`plan/ludo-game.md`](plan/ludo-game.md)
- Implementation plan: [`plan/ludo-implementation.md`](plan/ludo-implementation.md)

## Requirements

- Node.js 20+ (developed on Node 24)
- A free [Supabase](https://supabase.com) project for online mode (local hot-seat works without one)

## Local setup

```bash
npm install
cp .env.example .env
```

Fill in `.env` with your Supabase project credentials (Project Settings → API):

```dotenv
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<your-anon-key>
```

Start the dev server:

```bash
npm run dev
```

## Supabase setup

1. Create a Supabase project.
2. Open **SQL Editor** and run the contents of [`supabase/schema.sql`](supabase/schema.sql). The script is idempotent — re-run it whenever it changes. It creates/migrates `rooms`, `players`, and `game_state`, adds constraints, triggers, the `start_room` RPC, permissive `anon` RLS policies, and adds the tables to the `supabase_realtime` publication. If you ran the old prototype schema, clear out any stale test rows before testing online rooms.
3. Ensure `.env` has the project URL and anon key. Without them, the app disables online mode and only local play is available.

> **Security note:** online rooms use the room code as a shared secret with permissive `anon` policies (casual play only, no accounts). Do not store sensitive data in this project.

### Online lobby rules as implemented
- Host creates a 6-character room code; friends join with name + a free color (first-come-first-served, database-enforced).
- Colors and turn order follow Red → Green → Yellow → Blue among joined players.
- Host can start only when the host is ready and at least **2 players are ready**. Unready players are removed on start and return to Home with a notice.
- `{ playerId, roomCode }` is saved in localStorage; reloading the page validates the session and rejoins the lobby (or the started room).
- Live lobby updates use Supabase Realtime; the client also refetches on reconnects and tab visibility changes.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Vite dev server |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run Vitest unit tests once |
| `npm run test:watch` | Run Vitest in watch mode |

## Project layout

```
index.html              # app shell
src/
  main.js               # app entry + screen navigation
  style.css             # styles
  engine/               # pure rules: constants, board, dice, rules, turn
  render/               # canvas board + token drawing/animation helpers
  modes/local.js        # local hot-seat mode adapter
  online/session.js     # localStorage player session
  online/rooms.js       # rooms/players service over Supabase
  ui/lobby.js           # home + local setup screens
  ui/online-lobby.js    # create/join/lobby/started screens
  ui/game-ui.js         # game HUD controller
  supabase.js           # Supabase client (online disabled when env is missing)
tests/                  # Vitest tests (engine + online service with fake Supabase)
supabase/schema.sql     # database schema, triggers, RPC, RLS, realtime publication
plan/                   # game spec + implementation plan
```

Current status:
- **Local hot-seat mode** (2–4 players) is fully playable on the canvas board.
- **Online lobby** (Phase 3) is implemented: create/join room, color race handling, ready toggle, host start with ≥2 ready, realtime player list, session persistence/auto-rejoin, and a "Game started" staging screen for rooms in progress.
- **Online board sync/resilience** (Phase 4) is next: live gameplay over `game_state`, optimistic locking, heartbeats, reconnects, and timeout auto-skip.

## Deploy to Vercel

The app is a static Vite site, so no backend is required beyond Supabase.

1. Import the repository into Vercel.
2. Framework preset: **Vite** (build command `npm run build`, output directory `dist`).
3. Add environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for the target environment.
4. Deploy and verify online mode from a Vercel preview URL.
