import {
  describe, it, expect, afterEach,
} from 'vitest';
import { createRoomsService } from '../src/online/rooms.js';
import { createGameSync } from '../src/online/game-sync.js';
import {
  createOnlineMode, stateFromRow, toDbPatch, deriveEvent, sortPlayerRows,
} from '../src/modes/online.js';
import {
  createGame, roll as applyRoll, move as applyMove,
} from '../src/engine/index.js';
import { createFakeSupabase, memoryStorage } from './helpers/fake-supabase.js';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const activeModes = [];
afterEach(() => {
  while (activeModes.length) activeModes.pop().cleanup();
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setupGame(colors = ['Red', 'Green']) {
  const fake = createFakeSupabase();
  const storage = memoryStorage();
  const clock = { t: T0 };
  let seq = 0;
  const now = () => new Date(clock.t);
  const service = createRoomsService(fake.client, {
    storage, now, idFactory: () => `p${++seq}`,
  });
  const host = await service.createRoom({ name: colors[0], color: colors[0] });
  const code = host.code;
  const pids = [host.playerId];
  for (const color of colors.slice(1)) {
    const joined = await service.joinRoom({ code, name: color, color });
    pids.push(joined.playerId);
    await service.setReady(code, joined.playerId, true);
  }
  await service.setReady(code, host.playerId, true);
  await service.startRoom(code, host.playerId);
  const sync = createGameSync(fake.client, { now });
  const row = () => fake.db.gameState.get(code);
  const rows = () => [...fake.db.players.values()];

  function setTokens(tokens) {
    const r = row();
    r.tokens = tokens;
    r.dice = { ...r.dice, turnSnapshot: { tokens: JSON.parse(JSON.stringify(tokens)) } };
  }

  async function mode(pid, opts = {}) {
    const m = createOnlineMode({
      sync, code, playerId: pid, initialRow: row(), initialPlayers: rows(),
      now: () => clock.t, rng: () => 0.2,
      heartbeatMs: 3_600_000, pollMs: 3_600_000, staleScanMs: 1e15,
      ...opts,
    });
    activeModes.push(m);
    await m.refresh();
    return m;
  }

  return {
    fake, storage, clock, code, pids, service, sync, mode, row, rows, setTokens,
    hostId: host.playerId, syncRow: async () => (await sync.fetchGame(code)).row,
  };
}

function startTwoPlayerTokens(g, red = [10, -1, -1, -1], green = [10, -1, -1, -1]) {
  const [p1, p2] = g.pids;
  g.setTokens({ [p1]: red, [p2]: green });
  return { p1, p2 };
}

describe('state row mapping', () => {
  it('maps DB rows to engine state and back, sorting players by color', () => {
    const rows = [
      { id: 'b', name: 'Bee', color: 'Green', joined_at: '2026-01-01T00:00:02Z' },
      { id: 'a', name: 'Ay', color: 'Red', joined_at: '2026-01-01T00:00:01Z' },
    ];
    const tokens = { a: [-1, -1, -1, -1], b: [-1, -1, -1, -1] };
    const row = {
      current_turn: 'a', phase: 'roll', tokens,
      dice: { rolls: [], extraRolls: 0, sixStreak: 0, lastRoll: null, turnSnapshot: { tokens } },
      winner: null, turn_deadline: '2026-01-01T00:00:15.000Z', updated_at: 'v1',
    };
    const state = stateFromRow(row, rows);
    expect(state.players.map((p) => p.id)).toEqual(['a', 'b']);
    expect(state.current).toBe('a');
    expect(state.deadlineAt).toBe('2026-01-01T00:00:15.000Z');
    expect(toDbPatch(state)).toMatchObject({
      current_turn: 'a', phase: 'roll', winner: null, turn_deadline: '2026-01-01T00:00:15.000Z',
    });
    expect(sortPlayerRows(rows).map((p) => p.color)).toEqual(['Red', 'Green']);
  });

  it('derives remote events for moves, no-move turns, and triple-six void', () => {
    let state = createGame([{ id: 'a', name: 'A', color: 'Red' }, { id: 'b', name: 'B', color: 'Green' }], { now: T0 });
    const afterNoMove = applyRoll(state, 4, { now: T0 }).state;
    expect(afterNoMove.current).toBe('b');
    const skipEv = deriveEvent(state, afterNoMove, { now: T0 });
    expect(skipEv).toMatchObject({ type: 'skipped', skipped: 'a', next: 'b', reason: 'turn' });

    state = { ...state, tokens: { a: [10, -1, -1, -1], b: [10, -1, -1, -1] } };
    state.dice.turnSnapshot = { tokens: JSON.parse(JSON.stringify(state.tokens)) };
    const rolled = applyRoll(state, 2, { now: T0 });
    const moved = applyMove(rolled.state, 0, { now: T0 });
    const ev = deriveEvent(rolled.state, moved.state, { now: T0 });
    expect(ev).toMatchObject({ type: 'moved', token: 0, from: 10, to: 12, die: 2, actor: 'a' });
  });
});

describe('online turn sync over CAS and realtime', () => {
  it('syncs roll and move between two clients through Realtime notifications', async () => {
    const g = await setupGame();
    const { p1, p2 } = startTwoPlayerTokens(g);
    const red = await g.mode(p1, { rng: () => 0.2 });
    const green = await g.mode(p2);
    const redEvents = [];
    const greenEvents = [];
    red.subscribe((s, ev) => redEvents.push(ev));
    green.subscribe((s, ev) => greenEvents.push(ev));

    const rolled = await red.roll();
    expect(rolled.event).toMatchObject({ type: 'move', value: 2, actor: p1, byMe: true });
    expect(red.state.phase).toBe('move');
    expect(g.row().phase).toBe('move');

    g.fake.emitGameChange(g.code);
    await sleep(80);
    expect(green.state.phase).toBe('move');
    expect(green.state.dice.lastRoll).toBe(2);
    expect(greenEvents.at(-1)).toMatchObject({ type: 'move', value: 2, actor: p1, remote: true });
    expect(green.isMyTurn()).toBe(false);
    expect(await green.roll()).toBeNull();

    const moved = await red.move(0);
    expect(moved.event).toMatchObject({ type: 'moved', token: 0, from: 10, to: 12, die: 2, actor: p1 });
    expect(red.state.current).toBe(p2);
    expect(red.state.tokens[p1][0]).toBe(12);

    g.fake.emitGameChange(g.code);
    await sleep(80);
    expect(green.state.current).toBe(p2);
    expect(green.state.tokens[p1][0]).toBe(12);
    expect(greenEvents.at(-1)).toMatchObject({
      type: 'moved', token: 0, from: 10, to: 12, die: 2, actor: p1, turnEnded: true, remote: true,
    });
    expect(redEvents.length).toBe(2);
    expect(red.connection).toBe('live');
    expect(green.connection).toBe('live');
  });

  it('rejects a stale roll from a second tab, refreshes, and drops the invalid intent', async () => {
    const g = await setupGame();
    const { p1 } = startTwoPlayerTokens(g);
    const tabA = await g.mode(p1, { rng: () => 0.2 });
    const tabB = await g.mode(p1, { rng: () => 0.99 });
    const eventsB = [];
    tabB.subscribe((s, ev) => eventsB.push(ev));

    const resA = await tabA.roll();
    expect(resA.event.value).toBe(2);
    expect(g.row().dice.rolls).toEqual([2]);

    const resB = await tabB.roll();
    expect(resB).toBeNull();
    expect(g.row().dice.rolls).toEqual([2]);
    expect(g.row().phase).toBe('move');
    expect(tabB.state.phase).toBe('move');
    expect(tabB.version).toBe(g.row().updated_at);
    expect(eventsB.at(-1)).toMatchObject({ type: 'move', value: 2, remote: true, actor: p1 });
    expect(eventsB.some((e) => e.byMe)).toBe(false);
  });

  it('retries the same roll after a stale version when the intent is still legal', async () => {
    const g = await setupGame();
    const { p1 } = startTwoPlayerTokens(g);
    const red = await g.mode(p1, { rng: () => 0.5 });
    const events = [];
    red.subscribe((s, ev) => events.push(ev));
    const oldVersion = red.version;

    // Another writer touches only the deadline; the turn is still Red's roll.
    await g.fake.client.from('game_state')
      .update({ turn_deadline: '2026-01-01T00:00:14.000Z' })
      .eq('room_id', g.code);
    expect(g.row().updated_at).not.toBe(oldVersion);

    const res = await red.roll();
    expect(res.event).toMatchObject({ type: 'move', value: 4, byMe: true });
    expect(res.event.remote).toBe(false);
    expect(g.row().dice.rolls).toEqual([4]);
    expect(g.row().phase).toBe('move');
    expect(events.length).toBe(1);
  });

  it('invalidates a stale move intent when the turn has already advanced', async () => {
    const g = await setupGame();
    const { p1, p2 } = startTwoPlayerTokens(g);
    const tabA = await g.mode(p1, { rng: () => 0.2 });
    const tabB = await g.mode(p1, { rng: () => 0.2 });
    await tabA.roll();
    await tabB.refresh();
    expect(tabB.state.phase).toBe('move');

    const moved = await tabA.move(0);
    expect(moved.state.current).toBe(p2);

    // tabB still has phase 'move' and the previous version.
    const resB = await tabB.move(0);
    expect(resB).toBeNull();
    expect(g.row().current_turn).toBe(p2);
    expect(g.row().tokens[p1]).toEqual([12, -1, -1, -1]);
    expect(tabB.state.current).toBe(p2);
    expect(tabB.state.phase).toBe('roll');
    expect(tabB.version).toBe(g.row().updated_at);
  });
});

describe('online special rolls and captures', () => {
  it('voids three consecutive 6s, restores the snapshot, and syncs the rollback', async () => {
    const g = await setupGame();
    const { p1, p2 } = startTwoPlayerTokens(g);
    const red = await g.mode(p1, { rng: () => 0.99 });
    const green = await g.mode(p2);
    const greenEvents = [];
    green.subscribe((s, ev) => greenEvents.push(ev));

    expect((await red.roll()).event).toMatchObject({ type: 'move', value: 6 });
    expect((await red.move(0)).event).toMatchObject({ type: 'moved', to: 16, extraRoll: true });
    expect(red.state.current).toBe(p1);
    expect((await red.roll()).event).toMatchObject({ type: 'move', value: 6 });
    expect((await red.move(0)).event).toMatchObject({ type: 'moved', to: 22, extraRoll: true });
    expect(red.state.dice.sixStreak).toBe(2);

    g.fake.emitGameChange(g.code);
    await sleep(80);
    expect(green.state.tokens[p1][0]).toBe(22);

    const voided = await red.roll();
    expect(voided.event).toMatchObject({ type: 'voided', value: 6, actor: p1 });
    expect(red.state.current).toBe(p1);
    expect(red.state.phase).toBe('roll');
    expect(red.state.tokens[p1]).toEqual([10, -1, -1, -1]);
    expect(red.state.dice).toMatchObject({ rolls: [], extraRolls: 0, sixStreak: 0, lastRoll: null });
    expect(g.row().tokens[p1]).toEqual([10, -1, -1, -1]);
    expect(g.row().current_turn).toBe(p1);

    g.fake.emitGameChange(g.code);
    await sleep(80);
    expect(green.state.tokens[p1]).toEqual([10, -1, -1, -1]);
    expect(green.state.phase).toBe('roll');
    expect(greenEvents.at(-1)).toMatchObject({ type: 'voided', value: 6, remote: true });
  });

  it('syncs a capture with extra-roll credits to the opponent', async () => {
    const g = await setupGame();
    const { p1, p2 } = startTwoPlayerTokens(g, [10, -1, -1, -1], [3, -1, -1, -1]);
    const red = await g.mode(p1, { rng: () => 0.99 });
    const green = await g.mode(p2);
    const greenEvents = [];
    green.subscribe((s, ev) => greenEvents.push(ev));

    expect((await red.roll()).event).toMatchObject({ type: 'move', value: 6 });
    const moved = await red.move(0);
    expect(moved.event).toMatchObject({
      type: 'moved', token: 0, from: 10, to: 16, die: 6, captured: true,
      home: false, extraRoll: true, extraRolls: 2, actor: p1,
    });
    expect(moved.event.capturedTokens).toEqual([{ pid: p2, tokenIndex: 0, color: 'Green' }]);
    expect(red.state.tokens[p2][0]).toBe(-1);
    expect(red.state.current).toBe(p1);
    expect(red.state.phase).toBe('roll');
    expect(red.state.dice.extraRolls).toBe(2);
    expect(g.row().tokens[p2][0]).toBe(-1);

    g.fake.emitGameChange(g.code);
    await sleep(80);
    expect(green.state.tokens[p1][0]).toBe(16);
    expect(green.state.tokens[p2][0]).toBe(-1);
    expect(green.state.dice.extraRolls).toBe(2);
    expect(greenEvents.at(-1)).toMatchObject({
      type: 'moved', token: 0, from: 10, to: 16, captured: true, extraRolls: 2,
      actor: p1, remote: true,
    });
    expect(greenEvents.at(-1).capturedTokens).toEqual([{ pid: p2, tokenIndex: 0, color: 'Green' }]);
  });
});

describe('online timers, presence and resilience', () => {
  it('auto-skips an expired turn via CAS and emits a timeout event', async () => {
    const g = await setupGame();
    const { p1, p2 } = startTwoPlayerTokens(g);
    const green = await g.mode(p2);
    const events = [];
    green.subscribe((s, ev) => events.push(ev));

    g.clock.t = T0 + 16_000; // 15s deadline expired; last_seen is still fresh (<60s)
    const pending = green.tick();
    expect(pending).toBeTruthy();
    await pending;
    expect(g.row().current_turn).toBe(p2);
    expect(g.row().phase).toBe('roll');
    expect(g.row().dice.rolls).toEqual([]);
    expect(g.row().tokens).toEqual({ [p1]: [10, -1, -1, -1], [p2]: [10, -1, -1, -1] });
    expect(green.state.current).toBe(p2);
    expect(events.at(-1)).toMatchObject({
      type: 'skipped', skipped: p1, next: p2, reason: 'timeout', actor: null,
    });
  });

  it('auto-skips a disconnected player after 60s stale presence without removing tokens', async () => {
    const g = await setupGame();
    const { p1, p2 } = startTwoPlayerTokens(g);
    const green = await g.mode(p2);
    const events = [];
    green.subscribe((s, ev) => events.push(ev));

    await g.sync.markPlayerOffline(g.code, p1, { explicit: true, offlineMs: 60_000 });
    await green.refresh();
    expect(green.tick()).toBeTruthy();
    await sleep(20);
    expect(g.row().current_turn).toBe(p2);
    expect(g.row().tokens[p1]).toEqual([10, -1, -1, -1]);
    expect(events.at(-1)).toMatchObject({
      type: 'skipped', skipped: p1, next: p2, reason: 'disconnected', actor: null,
    });
  });

  it('heartbeat refreshes last_seen and reconnects the player', async () => {
    const g = await setupGame();
    const { p1 } = startTwoPlayerTokens(g);
    const red = await g.mode(p1);
    const row = g.fake.db.players.get(p1);
    row.is_connected = false;
    row.last_seen = new Date(T0 - 120_000).toISOString();
    g.clock.t = T0 + 10_000;
    await red.heartbeat();
    expect(row.is_connected).toBe(true);
    expect(row.last_seen).toBe(new Date(T0 + 10_000).toISOString());
  });

  it('leave marks the player offline but keeps the room, game state and tokens', async () => {
    const g = await setupGame();
    const { p1, p2 } = startTwoPlayerTokens(g);
    const red = await g.mode(p1);
    const green = await g.mode(p2);
    await red.leave();
    const row = g.fake.db.players.get(p1);
    expect(row.is_connected).toBe(false);
    expect(Date.parse(row.last_seen)).toBeLessThan(T0 - 60_000);
    expect(g.fake.db.rooms.get(g.code).status).toBe('playing');
    expect(g.row().tokens[p1]).toEqual([10, -1, -1, -1]);
    expect(g.fake.db.players.has(p2)).toBe(true);
    await green.refresh();
    expect(green.tick()).toBeTruthy();
    await sleep(20);
    expect(g.row().current_turn).toBe(p2);
    await expect(red.leave()).resolves.toBeUndefined();
  });

  it('recovers from a transient network failure and catches up missed realtime updates', async () => {
    const g = await setupGame();
    const { p1, p2 } = startTwoPlayerTokens(g);
    const red = await g.mode(p1, { rng: () => 0.2 });
    const green = await g.mode(p2);
    const statuses = [];
    green.subscribeStatus((s) => statuses.push(s));
    const events = [];
    green.subscribe((s, ev) => events.push(ev));

    g.fake.db.failNext = { table: 'game_state', error: { message: 'Failed to fetch' } };
    await expect(green.refresh()).rejects.toThrow();
    expect(green.connection).toBe('reconnecting');
    expect(statuses.at(-1)).toBe('reconnecting');

    await red.roll(); // advances the DB; no Realtime notification delivered
    expect(green.state.phase).toBe('roll');
    await green.refresh();
    expect(green.connection).toBe('live');
    expect(statuses.at(-1)).toBe('live');
    expect(green.state.phase).toBe('move');
    expect(green.state.dice.lastRoll).toBe(2);
    expect(events.at(-1)).toMatchObject({ type: 'move', value: 2, actor: p1, remote: true });
    expect(red.state.phase).toBe('move');
  });

  it('ignores a slow refresh that resolves after our own CAS commit', async () => {
    const g = await setupGame();
    const { p1 } = startTwoPlayerTokens(g);
    const red = await g.mode(p1, { rng: () => 0.2 });
    const events = [];
    red.subscribe((s, ev) => events.push(ev));
    const originalFetch = g.sync.fetchGame.bind(g.sync);
    let release = null;
    let first = true;
    g.sync.fetchGame = async (code) => {
      const snapshot = await originalFetch(code);
      if (first) {
        first = false;
        return new Promise((resolve) => { release = () => resolve(snapshot); });
      }
      return snapshot;
    };
    const slowRefresh = red.refresh();
    while (!release) await sleep(0);
    await red.roll();
    expect(red.state.phase).toBe('move');
    expect(g.row().phase).toBe('move');
    release();
    await slowRefresh;
    expect(red.state.phase).toBe('move');
    expect(red.state.dice.lastRoll).toBe(2);
    expect(red.version).toBe(g.row().updated_at);
    expect(events.map((e) => e.type)).toEqual(['move']);
  });
});

describe('lifecycle: new game, host migration and removal', () => {
  it('host starts a new game after a win and remote clients receive a reset event', async () => {
    const g = await setupGame();
    const [p1, p2] = g.pids;
    g.setTokens({ [p1]: [56, 56, 56, 55], [p2]: [-1, -1, -1, -1] });
    const red = await g.mode(p1, { rng: () => 0 });
    const green = await g.mode(p2);
    await red.roll();
    await red.move(3);
    expect(red.state.phase).toBe('gameover');
    expect(red.state.winner).toBe(p1);
    expect(red.isHost()).toBe(true);
    expect(green.isHost()).toBe(false);
    await green.refresh();
    expect(green.state.phase).toBe('gameover');

    const redEvents = [];
    const greenEvents = [];
    red.subscribe((s, ev) => redEvents.push(ev));
    green.subscribe((s, ev) => greenEvents.push(ev));
    await expect(green.newGame()).resolves.toBeNull();

    const res = await red.newGame();
    expect(res.event).toMatchObject({ type: 'reset', reason: 'new-game', actor: p1, byMe: true });
    expect(res.state.phase).toBe('roll');
    expect(res.state.winner).toBeNull();
    expect(res.state.current).toBe(p1);
    expect(res.state.tokens[p1]).toEqual([-1, -1, -1, -1]);
    expect(res.state.tokens[p2]).toEqual([-1, -1, -1, -1]);
    expect(g.row().phase).toBe('roll');
    expect(g.row().winner).toBeNull();

    await green.refresh();
    expect(green.state.phase).toBe('roll');
    expect(green.state.tokens[p1]).toEqual([-1, -1, -1, -1]);
    expect(greenEvents.at(-1)).toMatchObject({ type: 'reset', reason: 'new-game', remote: true });
    expect(redEvents.map((e) => e.type)).toEqual(['reset']);
  });

  it('rejects new game with too few connected players and keeps the finished game', async () => {
    const g = await setupGame();
    const [p1, p2] = g.pids;
    g.setTokens({ [p1]: [56, 56, 56, 55], [p2]: [-1, -1, -1, -1] });
    const red = await g.mode(p1, { rng: () => 0 });
    const green = await g.mode(p2);
    await red.roll();
    await red.move(3);
    await g.sync.markPlayerOffline(g.code, p2, { explicit: true });
    await red.refresh();
    expect(red.connectedCount()).toBe(1);
    await expect(red.newGame()).rejects.toThrow(/2 connected players/i);
    expect(g.row().phase).toBe('gameover');
    expect(g.row().winner).toBe(p1);
    expect(g.fake.db.players.has(p2)).toBe(true);
    expect(green.connection).toBeTruthy();
  });

  it('promotes a new host when the host leaves and notifies the remaining player', async () => {
    const g = await setupGame();
    const [p1, p2] = g.pids;
    const red = await g.mode(p1);
    const green = await g.mode(p2);
    const events = [];
    green.subscribe((s, ev) => events.push(ev));
    await red.leave();
    await green.refresh();
    expect(g.fake.db.rooms.get(g.code).host_id).toBe(p2);
    expect(green.isHost()).toBe(true);
    expect(events.some((e) => e.type === 'host')).toBe(true);
  });

  it('emits removed when the player is dropped by the host starting a new game', async () => {
    const g = await setupGame(['Red', 'Green', 'Yellow']);
    const [p1, p2, p3] = g.pids;
    g.setTokens({ [p1]: [56, 56, 56, 55], [p2]: [-1, -1, -1, -1], [p3]: [-1, -1, -1, -1] });
    const red = await g.mode(p1, { rng: () => 0 });
    const green = await g.mode(p2);
    const yellow = await g.mode(p3);
    await red.roll();
    await red.move(3);
    await g.sync.markPlayerOffline(g.code, p3, { explicit: true });
    await yellow.refresh();
    await red.refresh();
    expect(red.connectedCount()).toBe(2);
    await red.newGame();
    const events = [];
    yellow.subscribe((s, ev) => events.push(ev));
    await yellow.refresh();
    expect(events.at(-1)).toMatchObject({ type: 'removed', remote: true });
    expect(g.fake.db.players.has(p3)).toBe(false);
    expect(g.fake.db.players.has(p1)).toBe(true);
    expect(g.fake.db.players.has(p2)).toBe(true);
    expect(g.fake.db.gameState.get(g.code).tokens[p3]).toBeUndefined();
    await green.refresh();
    expect(green.state.phase).toBe('roll');
  });
});
