# Implementation plan — `ludo-custom`

Spec: `plan/ludo-game.md` (repo `/home/rakesh/workstation/projects/ludo-custom`).
Current repo is a prototype: scaffold, schema, partial engine, and a text-only canvas UI. This plan reorganizes implementation around the spec, with the engine as a tested foundation shared by local and online modes.

## Target architecture

```
src/
  main.js               # bootstrap + screen switching
  engine/               # pure JS, no DOM/Supabase imports
    constants.js        # colors, safe squares, start indexes, path lengths
    board.js            # 52-square track, home columns, base/center coordinates
    dice.js             # DiceMachine (custom dice rules)
    rules.js            # legalMoves, applyMove, capture, block, home, win
    turn.js             # turn flow reducer: roll → move → extra rolls → next player
    state.js            # createGame, serialize/deserialize persisted state
  render/
    board.js            # static canvas board (15×15 grid)
    tokens.js           # token drawing, stacking offsets, animation, hit-testing
  ui/
    screens.js          # home / lobby / game / win overlays
    lobby.js            # create/join, name + color, ready, start
    game-ui.js          # dice button, legal-move highlighting, timer, status
  modes/
    local.js            # in-memory adapter, 2–4 hot-seat players
    online.js           # Supabase room/sync/turn-lock/reconnect adapter
  net/
    room.js             # room + player CRUD, room code generation
    sync.js             # realtime subscription, CAS persist, retry
    presence.js         # heartbeat, disconnect detection, timeout skip
  supabase.js
tests/
  dice.test.js
  rules.test.js
  turn.test.js
supabase/schema.sql
```

**Single state contract** used by both modes, matching `game_state`:

```js
{
  players: [{ id, name, color }],          // turn order = Red→Green→Yellow→Blue
  tokens: { [pid]: [4 numbers] },          // -1 base, 0..50 outer track, 51..55 home column, 56 center
  current: pid,
  phase: 'roll' | 'move' | 'gameover',
  dice: {
    rolls: [], extraRolls: 0, sixStreak: 0, lastRoll: null, // persisted in `dice` jsonb
    turnSnapshot: { tokens }              // rolling back on 6,6,6
  },
  winner: pid | null,
  deadlineAt: ISO timestamp | null         // 15s decision timer
}
```

Track submission: `(START[color] + pos) % 52` for `pos 0..50`; safe squares `[0,8,13,21,26,34,39,47]`. A token passes 51 outer squares on its own relative path (one absolute square is skipped before its home entry), then 5 home cells and the center: 57 positions, 56 steps from start.

---

## Phase 0 — Prep and cleanup — DONE (`5fa34a3`)
- Remove Vite boilerplate (`src/counter.js`, `src/assets/*`, `public/favicon.svg`, `public/icons.svg`).
- Add Vitest as dev dependency; add `test` script.
- Add `.env` to `.gitignore`; initialize git (optional, but recommended before big rewrites).
- Add README: local setup, Supabase SQL step, env vars, deploy.
- **Gate:** clean project, `npm run dev` and `npm test` work.

## Phase 1 — Engine + unit tests (foundation) — DONE (`425bd42`, 32 tests)
1. **Board/constants:** explicit 52-square coordinate graph, home columns, bases, center; one source of truth for engine and renderer.
2. **Dice + turn reducer:** rewrite existing `DiceMachine` logic into a strict state machine:
   - roll 1–5 ends roll sequence after its move;
   - 6 / 6,6 grant extra roll; 6,6,6 voids the sequence → re-roll;
   - re-roll after void: 6 continues, 1–5 ends turn as a single move;
   - 6,6,5 ends; 6,6,6+4 → only 4; 6,6,6+6,4 → 6 and 4;
   - extra-roll credit counter: +1 for rolling 6, +1 capture (“cut”), +1 token home (6+cut = 2 extra rolls); turn ends when rolls and credits are exhausted.
3. **Move rules:** leave base only on 6; separate move per die; no summing; own-token blocking; stacking; opponent pass-over; capture and return to base; 8 safe squares; exclusive home columns; exact roll to enter home column/center; overshoot invalid; optional captures; no legal move skips that die (not necessarily whole turn); win when all 4 tokens reach center; must move if legal move exists.
4. **Turn timer hook:** `deadlineAt` set when a player must act; `skipTurn(state)` used by timeout/disconnect.
5. **Tests** covering every rule above before touching UI.
- **Gate:** all Vitest tests pass for dice, legality, capture/block/home, turn order (2/3/4 players), extra-roll stacking, triple-six rollback, win.

## Phase 2 — Canvas renderer + local hot-seat mode — DONE
- Draw standard 15×15 Ludo board on canvas (bases, 52 track cells, home columns, center).
- Draw 4 tokens per color with stack offsets; highlight legal moves; click token/target to choose move; animate token movement and capture return.
- Build screens: Home (Local / Create / Join), local player setup (2–4 players, names and colors), Game HUD (turn, dice, timer, status), win overlay.
- Wire `modes/local.js`: hot-seat pass-and-play through the same turn reducer; local timer.
- **Gate:** complete 2-, 3-, and 4-player local games played through the UI; rules match Phase 1 tests.

## Phase 3 — Supabase schema + online lobby — DONE
- Update `supabase/schema.sql`:
  - unique `(room_id, color)` to make first-come-first-served color selection race-safe;
  - `turn_deadline` (or equivalent) and any needed turn fields in `game_state`;
  - `updated_at` handling for optimistic locking;
  - add `rooms`, `players`, `game_state` to `supabase_realtime` publication;
  - keep anon RLS policies per plan (casual, room-code-as-secret), documenting the limitation.
- Include a small "how to apply SQL" section in README.
- Build lobby UI: create room (6-char code, host), join by code, name input, color picker restricted to available colors, ready toggle, player list, host-only start with ≥2 ready, max 4, leave lobby.
- Persist `{ playerId, roomCode }` in localStorage; on page load validate and auto-rejoin lobby/room.
- **Gate:** two browser profiles create/join/ready/start; duplicate color race resolves cleanly; refresh returns to same lobby.

**Implemented (Phase 3):**
- `supabase/schema.sql` is idempotent: schema/migrations for `rooms`/`players`/`game_state`, unique `(room_id, color)`, triggers (`enforce_room_join`, `handle_player_leave`, `touch_room_updated_at`, `set_updated_at`), `start_room` RPC, permissive anon RLS (documented casual limitation), and realtime publication membership. Validated locally against Postgres 17 as `anon`.
- `src/online/session.js` + `src/online/rooms.js`: session persistence, room create/join/fetch/ready/touch/leave/start, code normalization, friendly error mapping, code collision retries, realtime subscription to the room row.
- UI: Home enables Create/Join when Supabase is configured; Create room screen; two-step Join screen with live color availability and duplicate-color recovery; Lobby with room code/copy, connection pill, 4 color slots, badges, ready toggle, host-only Start (requires host ready + ≥2 ready; unready removed on start), leave; auto-rejoin boot spinner; "Game started" staging screen for playing rooms (live board sync is Phase 4).
- Start rule confirmed: host must be ready and at least 2 players must be ready; unready players are removed on start and receive a "no longer in that room" notice.
- Gate verified with three isolated browser profiles against a mock Supabase backend (+ real client service code): create/join, realtime lobby updates, stale-color race recovery, host/guest ready, start removing unready player, refresh auto-rejoin, leave/session clearing, mobile layout (390px) without overflow, zero console errors. `tests/online.test.js` adds 13 unit tests with a fake Supabase client (45 tests total passing).

## Phase 4 — Online game sync + resilience (DONE)
- `modes/online.js` wraps engine actions with optimistic-lock writes:
  `update game_state ... where room_id = code and updated_at = expected and current_turn = myId`; on 0 rows → refetch, re-apply intent if still valid, retry (bounded).
- Subscribe to `game_state` and `players` changes via Supabase Realtime; on `SUBSCRIBED`, on `online` event, and on tab visibility change, refetch full state.
- Heartbeat: update `players.last_seen` every 10s and `is_connected = true`.
- Disconnect handling: any connected client that sees current player `last_seen` > 60s old attempts CAS skip; mark `is_connected = false`.
- Turn timeout: 15s deadline; on expiry attempt CAS skip to next player; clear dice/extra-roll state.
- Verify failure modes: host leaves (room persists, game continues), network drop/reconnect, mid-game refresh restores state, conflict retry.
- **Gate:** multi-tab 2–4 player online games; forced stale-write conflict resolves; closing one tab auto-skips after threshold; refresh mid-game resumes.

**Implemented (Phase 4):**
- `src/online/game-sync.js`: `fetchGame` (game_state + players), `casUpdateGame` guarded by `room_id` + `updated_at` + `current_turn`, `heartbeat`, `markPlayerOffline` (explicit or conditional stale `last_seen < now - 60s`), and `subscribeGame` Realtime channel for `game_state` + `players`.
- `src/modes/online.js`: maps DB rows ↔ engine state; optimistic `roll`/`move` intents retry only while still legal after refetch (bounded), derive UI events from remote state changes (rolls, moves/captures/home, voided triple-six, timeout/disconnect skips), 15s timeout auto-skip via CAS, 10s heartbeats, periodic offline scan, Realtime + poll/visibility/`online` refetch with stale-response guard so an in-flight refresh cannot roll the version back after our own CAS commit, reconnect statuses, and `leave()` marking the seat disconnected without deleting tokens.
- `src/modes/local.js` emits `(state, event, prev)` for shared UI animation; `src/ui/game-ui.js` accepts an injected mode, supports online HUD (Room badge, Leave room, Live/Reconnecting/Offline pill, waiting states, remote animations, disabled controls when not your turn), and no local Play again in online mode. `src/main.js` boots/rejoins playing rooms directly into the online canvas game and loads game state when the host starts from the lobby. Old Phase 3 "Game started" staging screen removed.
- No schema change was required for Phase 4.
- Validation: `tests/online-mode.test.js` adds 13 tests (state mapping, CAS retry/drop on stale intents, remote event derivation, triple-six/capture/timeout/disconnected/heartbeat/leave/reconnect). Full suite: 59 tests passing. Multi-profile browser gate (2 players + a second host tab, mock Supabase backend + real client code): lobby → live online game, synced rolls/moves/extra turns, refresh mid-game restores state, stale-tab concurrent roll commits once and both tabs converge, 15s timeout auto-skip, stale/disconnected current player auto-skipped, host leaves mid-game (room/tokens persist, offline host turns auto-skip, guest continues), session clearing, zero console errors; `npm run build` passes.

## Phase 5 — Game lifecycle and polish (DONE)
- Win overlay with winner, **New game** (host resets `game_state` for current players) and **Leave room**.
- Leave behavior: remove from `players` in lobby; mid-game mark disconnected and auto-skip (tokens remain).
- Error/toast states for Supabase failures, room not found, room full.
- Responsive canvas scaling and basic mobile/touch hit-testing cleanup.
- **Gate:** win → new game and leave flows work in local and online modes.

**Implemented (Phase 5):**
- Schema: `restart_room(p_room_id, p_host_id)` RPC (host-only, requires `playing` + game over, keeps only players connected with heartbeat within 60s, requires ≥2 remaining or rolls back, resets tokens/dice/turn order/deadline and returns state + full player rows) and `handle_host_disconnect` trigger promoting the earliest remaining connected player to host when the host marks `is_connected = false`. RLS/grants/publication unchanged; `restart_room` granted to `anon`. SQL validated twice for idempotency + transactional tests on local Postgres (`ludo_test`).
- `src/online/rooms.js` (`restartRoom`, new error codes/messages), `src/online/game-sync.js` (`fetchGame` now also returns `room`, `restartGame` RPC, rooms Realtime handler), `src/modes/online.js` (`initialRoom`/`room`/`hostId`, `isHost`, `connectedCount`, `newGame()` with reset event, `removed` event when dropped from a new game, `host` event on promotion, remote `reset` detection, stale-refresh guard retained).
- `src/ui/game-ui.js`: win overlay **New game** (host-only online; disabled with note when <2 connected; guest sees waiting note), `Leave room`, inline `win-error`, remote reset toast, host-promotion status, removed-player callback, join/action error toasts, cursor hover feedback, enlarged legal-target hit radius (`0.62 * CELL`) and token hit radius (`max(rPx + 8, 0.52 * CELL)`); local mode resets via same button. `src/render/tokens.js` updated hit test. `src/style.css` adds win note/error, toast, mobile win-action stack.
- `src/main.js`: passes initial room info and handles removed-player notice + session clear.
- Tests: extended fake Supabase (host promotion on disconnect, `restart_room` RPC); new `online-mode` tests for host new-game reset + remote reset event, rejection with <2 connected players, host promotion event, removed event and player cleanup; service/error mapping tests. Full suite: 64 tests passing.
- Browser gate (mock Supabase backend + three real Chromium profiles): 3-player online win → overlay → host **New game** keeps all 3 and resets board; second win with one player marked offline/stale → **New game** removes that player (returned Home with notice, session cleared) and resets 2-player game; host leaves mid-game (session cleared, seat kept offline, remaining player promoted to host and gets turn via auto-skip); host with one connected player sees disabled **New game** and explanatory note; room-not-found join error; local win → New game regenerates board; mobile 390px token/target offset taps register and no overflow; zero console errors.
- `npm run build` passes (65 modules, JS 285.7 kB, CSS 19.2 kB).

## Phase 6 — Validation and deploy (DONE)
- Run unit tests + manual smoke checklist: 2/3/4 players local and online, capture, block/stack, home exact count, triple six, extra-roll stacking, disconnect/timeout, reconnection.
- Add `vercel.json` only if needed (static Vite app usually needs none); document `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` for Vercel.
- Deploy preview, test with two devices/browsers.
- **Gate:** Vercel preview playable end-to-end.

**Validation and deploy (Phase 6 complete):**
- `npm test`: 64 tests passing (5 files). Added regression assertion that remote no-move turn passes classify as `skipped` with reason `turn` (not `timeout`/`disconnected`), so normal turns keep the correct status message.
- Production build + `npm run preview` local smoke (headless Chromium): 2-player full deterministic game through win overlay → **New game** reset → Home; 2/3/4-player local setup order checks; triple-six void rollback UI and no-move pass message; zero console errors.
- Mock-realtime multi-browser smoke (mock Supabase backend + 4 isolated Chromium profiles): 4-player online create/join/ready/start, turn-gated rolls/moves synced to all tabs; 2-player online conflict/CAS retry, mid-game refresh, timeout auto-skip, stale presence auto-skip, host leave + guest continuation, guest leave; lifecycle run (online New game with stale-seat removal, host promotion, local New game); mobile touch hit-area checks; all passed with zero console errors.
- Hosted Supabase validation (production build using `.env`, two real Chromium profiles, live project): re-ran updated schema objects present; full flow passed — create room, join, live lobby sync, ready, host start, deterministic synced host/guest turns (base exits, extra rolls, turn passes), host mid-game refresh auto-rejoin restoring turn/tokens/session, post-refresh move synced, guest/host leave clearing sessions; zero console errors/warnings. Lobby polling fallback (3s, visible tabs) added to `src/ui/online-lobby.js` after observing a missed initial Realtime event during socket setup; cleanup clears the interval. Test rooms created during validation were deleted.
- `vercel.json` not added — Vite static app with no client-side routes works with Vercel's Vite preset. Vercel env vars documented in README.
- **Vercel production deployment:** linked/created project `rak626s-projects/ludo-custom` via Vercel CLI, set `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` for Production and Preview, deployed with `vercel --prod --yes`. Live URL: **https://ludo-custom.vercel.app**. `.gitignore` now ignores `.vercel` (local project link/token files stay untracked).
- **Live Vercel end-to-end verification (two real Chromium profiles against production URL + hosted Supabase):** passed — create/join room, live lobby, ready/start, synced host and guest rolls/moves (base exit, extra rolls, turn passes), host mid-game refresh auto-rejoin restoring turn/tokens/session, post-refresh move synced, guest/host leave clears sessions, zero console errors/warnings. Test room deleted after verification.
- **Phase 6 gate met:** production URL playable end-to-end with real hosted Supabase.

**Dependency order:** `0 → 1 → {2, 3} → 4 → 5 → 6` (Phases 2 and 3 can be done in parallel since both depend only on Phase 1; Phase 4 needs both).

---

## Rule/design decisions (adopted defaults, implemented in Phase 1)

1. **Triple 6 and moves timing:** rolls apply immediately as moves (roll → move → extra roll). A third consecutive 6 restores the turn-start token snapshot, resets the dice/extra-roll state, and forces the same player to re-roll. Re-roll 6 continues; 1–5 ends the turn after its move. Matches “6,6,6 voided”, “three 6s + 4 → only 4 counts”, “three 6s + 6,4 → both count”.
2. **Own-token block vs stacking:** own tokens block passing and landing, except landing/stacking is allowed on any safe square (including own start) and all finished tokens stack in the center. Stacks do not block opponents; opponents pass over everything and are captured only when landing on an unsafe square. Home-column cells block passing/landing; center stacks.
3. **Timer:** 15s per decision (roll/move), deadline reset on each new decision, applied in local and online modes; timeout skips the remaining turn.

   **Dice/timer display (post-launch update):** the central HUD die and timer bar were removed. `src/render/dice.js` draws a canvas die at the centre of each joined player's base (pips tinted by player colour, blank face between turns, current `state.dice.lastRoll` during the move phase so every client sees the same result). A roll event tumbles the active player's die (~560ms face-cycling/rotation, common to all viewers; other dice keep the previous value until it settles). The active player's timer is a rounded-rectangle perimeter around their die that drains clockwise over 15s (green → amber → red/pulsing ≤5s) with a shine band sweeping the die face; the numeric countdown remains in the turn panel. Canvas redraw on the 100ms tick (when no token/die animation is running) advances the timer rectangle. **Turn-panel removal (follow-up):** the whole HUD turn panel (turn title, timer row, status box, Roll button) and the Movable-token legend were removed at user request. Rolling is done by clicking the active player's die on the canvas (the under-board Roll button and status line were removed entirely after user feedback; the die's timer rectangle + pointer cursor mark it as the tap target). **Auto-play (follow-up):** `autoPlay()` runs in the game-ui 100ms tick before `mode.tick()` (deferred while an action is in flight so timeout-skip cannot race our own CAS). Roll phase at expiry → `handleRoll()`; move phase with one legal move → `executeMove` 800ms after that decision was first seen; move phase with several moves at expiry → `executeMove(pickBestMove(...))` from new `src/ui/auto-play.js` (capture > home > exit base > home lane > safe > farthest advance > lowest token; exclusive tiers). Only the active player's client acts (`isMyTurn` gate); offline players still fall back to others' expiry skip. Verified in headless Chromium: single-move auto-play passes the turn unaided (desktop + mobile), and a fully AFK turn auto-rolled at 15s and auto-played the best move at 30s instead of skipping — zero console errors. Unit tests: 71 passing (7 new for `pickBestMove`)., clicking the active player's die on the canvas also rolls (pointer cursor over the die), a numeric countdown pill was briefly drawn under the die, then removed (timer shown only by the draining rectangle), the active player is shown by the highlighted player card, and the game grid no longer has a `turn` area. Verified in headless Chromium desktop + mobile: panel/legend absent, die-click roll works, forced-6 move + extra roll works, no overflow, zero console errors. Verified in headless Chromium at desktop (1280×1000) and mobile (390×844): no central die/timer bar, forced-6 roll shows pips + timer rectangle on the active die, status/timer text correct, no horizontal overflow, zero console errors. 64 unit tests pass.
4. **Leave mid-game:** keep the player row/tokens and mark disconnected (skip turns) rather than deleting, so reconnection can resume (online, Phase 4).
6. **Optional names (post-launch update):** name entry is no longer mandatory in local setup, create-room, or join-room. Blank names get a colour-themed iconic suggestion from `src/ui/player-names.js` (`suggestName(color, taken)` skips names already used in the room; local setup defaults are Blaze/Jade/Sunny/Marina and cleared fields suggest on submit). The online service still requires a non-empty name (`INVALID_NAME`) — the UI always resolves a suggestion before calling it. Verified in headless Chromium: cleared local names became themed names, blank-name host/guest joined a hosted room with distinct themed names, zero console errors; unit tests 74 passing.
5. **Lobby readiness (post-launch update):** everyone who joins is ready by default and there is no ready toggle. The host sees all joined players and can start once at least 2 players are in the room; the game starts with all currently joined players. `start_room` no longer checks or deletes based on `is_ready`; the `players.is_ready` schema default is now `true`, and the client inserts `is_ready: true` for each join (compatible with older `start_room` functions until the schema is re-run). Verified live: pushed `a6124e6` to `main`, Vercel auto-deployed, and a 3-player production run (three Chromium profiles on hosted Supabase) confirmed no ready button, host seeing all joined players, start with all 3 members, and synced host rolls/moves with zero console errors. Unit tests: 64 passing; mock 3-player browser lobby/start test passed.
