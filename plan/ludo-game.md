# Ludo Game (Web + Supabase)

## Goal
Build a 2–4 player Ludo web game with local hot-seat and room-based online multiplayer, custom dice rule, deployable free on Vercel. Humans only (no AI).

## Tech Stack
- Frontend: Vanilla HTML/CSS/JS + Vite (Canvas board + token animation; DOM lobby/UI)
- Backend/Realtime: Supabase free tier (Postgres + Realtime subscriptions, anonymous)
- Deploy: Vercel (static site)

## Architecture
- Single Vite app on Vercel; Supabase client SDK in browser; no separate backend.
- Room = row in `rooms`; game state = row in `game_state`; players subscribe via Supabase Realtime.
- Local mode: same engine, in-memory state, no sync.

## Data Model (Supabase)
- `rooms(id text PK, status text, max_players int, host_id uuid, created_at timestamptz)` — id = 6-char alphanumeric room code.
- `players(id uuid PK, room_id text FK, name text, color text, turn_order int, is_ready bool, last_seen timestamptz, is_connected bool)`
- `game_state(room_id text PK FK, current_turn uuid, phase text, dice text, tokens jsonb, winner uuid, updated_at timestamptz)`

Colors: Red, Green, Yellow, Blue (4 fixed). Unused colors excluded for <4 players. First-come-first-served color selection.

## Custom Dice Rule (per-roll, separate moves)
- Roll 1–6. On 6 → extra roll.
- 6,6 → extra roll.
- 6,6,6 → voided (null & void) → re-roll.
  - re-roll 6 → continue (extra roll).
  - re-roll 1–5 → turn ends; that value is a separate move.
- Max natural sequence: 6,6,5 then turn ends.
- Three 6s + 4 → only the 4 counts (one separate move).
- Three 6s + 6,4 → 6 and 4 count (two separate moves).
- Each roll is a separate token move (not summed).

## Game Rules
- 4 tokens per color; leave base on 6 onto starting square.
- Opponent tokens don't block passage (can pass over); landing on them captures.
- Own tokens block both passing and landing.
- Stacking allowed (own tokens can share a square; creates a block on main track).
- Landing on opponent token captures → returns to base.
- Cutting grants an extra roll; stacks with the 6-rule extra roll (6 + cut = 2 extra rolls).
- Capturing is optional (player may choose any legal move).
- Standard Ludo safe squares (8 total: starting squares + midpoints) can't be captured.
- Home columns are exclusive to owning color (opponents can't enter).
- Getting a token home (center) grants an extra roll.
- Turn order: color order among joined players (Red→Green→Yellow→Blue).
- Turn timer: 15s per turn; auto-skip on timeout (same as disconnect handling).
- Must move if any legal move exists (can't voluntarily pass).
- Exact count required to enter home column and reach center; overshoot = invalid move for that token.

## Room Flow
- Host creates room → gets 6-char code → shares.
- Others join by code → pick name + available color → ready.
- Host can start with ≥2 ready players.
- Max 4 players.

## Security / Access
- RLS: anon can read/write rows where room code is known (room code = shared secret). Acceptable for casual game.

## Concurrency / Turn Locking
- Move applied only if `current_turn == player_id` and `updated_at` matches (optimistic lock). On conflict, client re-fetches and retries.

## Reconnection
- Persist `player_id` + `room_code` in localStorage. On load, if present, auto-rejoin room as same player.
- Supabase Realtime auto-reconnects on network drop; missed updates recovered via replay + final fetch.

## Disconnected Player Handling
- Heartbeat every 10s (update `last_seen`). If no heartbeat for 60s → mark `is_connected = false`, auto-skip their turns. Tokens remain. Player can reconnect and resume.

## Failure Modes
- Host leaves → room persists in DB; others continue.
- Network drop → auto-reconnect + skip turns if offline >60s.
- Mid-game refresh → auto-rejoin restores state.

## Implementation Tasks
1. Scaffold Vite project + Supabase client + env config.
2. Supabase schema + RLS (anon scoped by room code).
3. Game engine (pure JS): board graph (52 outer + home columns), token positions, legal moves, capture, home, win check, dice rule state machine.
4. Canvas board renderer + token animation + click hit-testing.
5. DOM lobby: create/join room by code, name + color selection (first-come-first-served), ready, start.
6. Local hot-seat mode wiring.
7. Online mode: realtime sync of game_state; turn locking; reconnection; heartbeat.
8. Win screen + new game / leave room.
9. Vercel config + deploy.

## Validation
- Unit tests for dice state machine and move legality (no-legal-move pass, capture, block, home exact count).
- Manual 2/3/4 player local + online smoke test.
- Vercel preview deploy smoke test.
