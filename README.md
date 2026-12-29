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
2. Open **SQL Editor** and run the contents of [`supabase/schema.sql`](supabase/schema.sql). The script is idempotent — re-run it whenever it changes. It creates/migrates `rooms`, `players`, and `game_state`, adds constraints, triggers (including host promotion when the host disconnects), the `start_room` and `restart_room` RPCs, permissive `anon` RLS policies, and adds the tables to the `supabase_realtime` publication. If you ran the old prototype schema, clear out any stale test rows before testing online rooms. If you are upgrading an existing project to the default-ready lobby, re-run the script once more to pick up the new `is_ready` default and simplified `start_room` (new clients still work with the previous `start_room` because they explicitly insert `is_ready = true`).
3. Ensure `.env` has the project URL and anon key. Without them, the app disables online mode and only local play is available.

> **Security note:** online rooms use the room code as a shared secret with permissive `anon` policies (casual play only, no accounts). Do not store sensitive data in this project.

### Online rules as implemented
- Host creates a 6-character room code; friends join with a free color (first-come-first-served, database-enforced). Names are optional everywhere: leave the name blank and you get a colour-themed iconic name (e.g. Red → Blaze/Rocket/Comet, Green → Jade/Viper, Yellow → Sunny/Bolt, Blue → Marina/Wave), never colliding with a name already in the room.
- Colors and turn order follow Red → Green → Yellow → Blue among joined players.
- Everyone who joins is **ready by default** — there is no ready toggle. The host sees all joined players in the lobby and can start once at least **2 players** are in the room; the game starts with all currently joined players.
- `{ playerId, roomCode }` is saved in localStorage; reloading the page validates the session and rejoins the lobby (or the started room).
- Live lobby updates use Supabase Realtime; the client also refetches on reconnects, tab visibility changes, and a 3s polling fallback (protects against events missed during initial socket setup).
- Started rooms open the live canvas board. Every roll/move/skip is an optimistic-lock write to `game_state` guarded by `updated_at` + `current_turn`; stale tabs refresh, re-check the intent, and only retry if it is still legal.
- Game updates arrive over Supabase Realtime for `game_state` and `players`, with periodic polling + refetch on reconnect, tab visibility, and browser `online` as fallbacks.
- Each decision (roll or move) has a 15s deadline. Auto-play (always on, local and online): if the roll timer expires, the die rolls itself; a move with exactly one legal option plays itself ~0.8s after the move phase starts; if the move timer expires with several options, the best move auto-plays (capture → home → exit base → home lane → safe → farthest token) instead of skipping. Manual clicks before those moments always win. Only a player who is offline/backgrounded past expiry is skipped by the others.
- The die is drawn on the board beside each player (in their colour base, showing the current roll value to everyone). Rolling tumbles the active player's die; the active player's 15s timer runs as a coloured rectangle that drains around their die (green → amber → red, pulsing when low), There is no separate turn panel, status area, or Roll button: click/tap the active player's die on the board to roll (its draining timer rectangle shows whose turn it is), or let auto-play roll it at expiry.
- Clients heartbeat `players.last_seen` every 10s. A player whose heartbeat is older than 60s (or explicitly marked offline) is marked disconnected and their turns auto-skip; tokens and the seat stay in place so a refresh/reconnect can resume.
- Leaving mid-game keeps the room and the player's tokens but marks the seat disconnected; the room and remaining players continue. If the host leaves, the earliest-joined connected player is promoted to host. The in-game pill shows Live / Reconnecting / Offline.
- After a win, the host can press **New game**: `restart_room` resets tokens, dice, turn order, and deadline for players who are still connected (heartbeat within 60s). Disconnected/stale seats are removed (and return to Home with a notice). At least 2 connected players are required; otherwise the button stays disabled with a note and the server rejects the call.
- Local and online win overlays show **New game** and **Leave room**; errors surface inline in the overlay and as a toast. Touch targets on the canvas and legal destinations are enlarged on small screens.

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
  modes/online.js       # online mode adapter: CAS actions, sync, heartbeat, auto-skip
  online/session.js     # localStorage player session
  online/rooms.js       # rooms/players service over Supabase
  online/game-sync.js   # game_state/players/rooms queries, CAS, presence, restart RPC, realtime channel
  ui/lobby.js           # home + local setup screens
  ui/online-lobby.js    # create/join/lobby screens
  ui/game-ui.js         # game HUD controller
  supabase.js           # Supabase client (online disabled when env is missing)
tests/                  # Vitest tests (engine + online service + online sync with fake Supabase)
supabase/schema.sql     # database schema, triggers, RPC, RLS, realtime publication
plan/                   # game spec + implementation plan
```

Current status:
- **Local hot-seat mode** (2–4 players) is fully playable on the canvas board.
- **Online lobby** (Phase 3) is implemented: create/join room, color race handling, everyone ready by default with no ready toggle, host start with all joined players (minimum 2), realtime player list, and session persistence/auto-rejoin.
- **Online gameplay** (Phase 4) is implemented: live board sync over `game_state`, optimistic locking + conflict retry, Realtime with poll/visibility fallback, 15s timeout auto-skip, 10s heartbeats, stale/disconnected auto-skip, mid-game refresh/rejoin, and host-leave persistence. Connection status is shown in-game.
- **Game lifecycle and polish** (Phase 5) is implemented: host-only online **New game** after a win (keeps connected players, removes stale seats, requires ≥2 connected), host promotion on host leave, local new-game reset, win overlay notes/errors/toasts, responsive win actions, and enlarged touch hit areas for tokens and legal targets.
- **Validation and deploy** (Phase 6): unit tests (64), production-preview local smoke, multi-browser online smoke against the mock backend, and a live two-browser end-to-end run against the hosted Supabase project all pass. Deployed to Vercel: **https://ludo-custom.vercel.app** (production deployment verified live with two browsers).

## Smoke validation (Phase 6)

| Area | Covered by | Result |
|---|---|---|
| Rules: dice streaks/void, blocks, stacking, capture, exact home, extra rolls, win | Vitest (`tests/`) | 64 passed |
| Local hot-seat 2/3/4 players, full 2-player game, triple-six UI, New game, Home | Production `npm run preview` + headless Chromium | Passed |
| Online lobby + gameplay 2/3/4 players, turn-gated controls, HUD sync | Multi-profile Chromium + mock Supabase backend | Passed |
| Stale-write conflict, refresh resume, 15s timeout skip, stale/disconnected auto-skip, host leave, host New game, removed stale seats | Unit tests + multi-profile browser runs | Passed |
| Responsive layout 390/900/1280 + enlarged touch targets | Headless Chromium | Passed |
| Hosted Supabase live end-to-end (two real Chromium profiles: lobby create/join/start → synced rolls/moves → mid-game refresh → leave) | Production build + hosted project | Passed, zero console errors |
| Live Vercel production end-to-end (https://ludo-custom.vercel.app, two browsers, hosted Supabase) | CDP smoke test against production URL | Passed, zero console errors |

## Deploy to Vercel

**Live URL:** https://ludo-custom.vercel.app

The app is a static Vite site, so no backend is required beyond Supabase and no `vercel.json` is needed (Vercel auto-detects Vite; there are no client-side routes to rewrite).

1. Apply the latest [`supabase/schema.sql`](supabase/schema.sql) in the hosted Supabase SQL Editor before going live.
2. Deploy from this directory with the Vercel CLI (`npx vercel --prod --yes`), or import the repository into Vercel.
3. Framework preset: **Vite** (build command `npm run build`, output directory `dist`).
4. Set environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for Preview and Production (already configured on the `rak626s-projects/ludo-custom` Vercel project), then redeploy.
5. Open the deployed URL in at least two browsers/devices, create a room, join, and play a few turns to confirm hosted Realtime and `game_state` writes.
