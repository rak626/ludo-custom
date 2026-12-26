import { describe, expect, it } from 'vitest';
import {
  createGame, roll, move, skipTurn, isTimedOut, legalMoves,
  HOME_CENTER, TURN_TIME_MS,
} from '../src/engine/index.js';

function game(red = [-1, -1, -1, -1], green = [-1, -1, -1, -1], now = 0) {
  const s = createGame([
    { id: 'r', name: 'Red', color: 'Red' },
    { id: 'g', name: 'Green', color: 'Green' },
  ], { now });
  s.tokens.r = [...red];
  s.tokens.g = [...green];
  s.current = 'r';
  s.dice.turnSnapshot.tokens = { r: [...red], g: [...green] };
  return s;
}

function applyRoll(state, value, now = 0) {
  const res = roll(state, value, { now });
  return res;
}

describe('turn flow', () => {
  it('roll -> move -> next player for a non-six', () => {
    let s = game([-1, -1, -1, -1], [-1, -1, -1, -1], 0);
    const r1 = applyRoll(s, 6, 100);
    s = r1.state;
    expect(s.phase).toBe('move');
    expect(r1.event.moves.length).toBe(4);
    expect(s.deadlineAt).toBe(new Date(100 + TURN_TIME_MS).toISOString());

    const m1 = move(s, 0, { now: 200 });
    s = m1.state;
    expect(s.tokens.r[0]).toBe(0);
    expect(s.current).toBe('r');
    expect(s.phase).toBe('roll');
    expect(m1.event.extraRoll).toBe(true);
    expect(s.deadlineAt).toBe(new Date(200 + TURN_TIME_MS).toISOString());

    const r2 = applyRoll(s, 3, 300);
    s = r2.state;
    const m2 = move(s, 0, { now: 400 });
    s = m2.state;
    expect(s.tokens.r[0]).toBe(3);
    expect(s.current).toBe('g');
    expect(s.phase).toBe('roll');
    expect(s.dice.rolls).toEqual([]);
    expect(s.dice.turnSnapshot.tokens).toEqual(s.tokens);
  });

  it('rejects rolling during move phase and moving illegally', () => {
    let s = game();
    s = applyRoll(s, 3).state;
    expect(s.current).toBe('g');
    const inMove = applyRoll(game(), 6).state;
    expect(inMove.phase).toBe('move');
    expect(() => roll(inMove, 2)).toThrow();
    const fresh = applyRoll(game([2, 4, -1, -1]), 4);
    // Red token 0 at pos 2 is blocked by own token at 4, but token 1 can move.
    expect(fresh.state.phase).toBe('move');
    const blocked = applyRoll(game([2, 4, -1, -1]), 2);
    expect(blocked.state.phase).toBe('move');
    expect(() => move(blocked.state, 0, { now: 0 })).toThrow();
  });

  it('max natural sequence 6,6,5 ends the turn', () => {
    let s = game();
    s = applyRoll(s, 6).state;
    s = move(s, 0).state;
    expect(s.current).toBe('r');
    s = applyRoll(s, 6).state;
    expect(s.current).toBe('r');
    expect(s.phase).toBe('move');
    s = move(s, 0).state;
    expect(s.current).toBe('r');
    expect(s.phase).toBe('roll');
    s = applyRoll(s, 5).state;
    expect(s.phase).toBe('move');
    s = move(s, 0).state;
    expect(s.current).toBe('g');
    expect(s.phase).toBe('roll');
  });

  it('no legal move passes the turn immediately', () => {
    let s = game();
    const res = applyRoll(s, 3);
    s = res.state;
    expect(res.event).toMatchObject({ type: 'no-move', value: 3, turnEnded: true });
    expect(s.current).toBe('g');
    expect(s.phase).toBe('roll');
    expect(s.dice.rolls).toEqual([]);
  });

  it('six with no legal move still grants an extra roll', () => {
    // All red tokens at home except one at 56? Use blocked base: no, base+6 is legal.
    // Construct: tokens at 2,3,4,5 (all blocked) and roll 6 -> token at 5 can jump? Own at 2-4 blocks all.
    let s = game([2, 3, 4, 5, -1].slice(0, 4));
    // pos 5 rolling 6 passes none (dest 11) -> legal. Put all four tightly blocked on home lane:
    s = game([51, 52, 53, 54]);
    const res = applyRoll(s, 6);
    s = res.state;
    expect(res.event).toMatchObject({ type: 'no-move', extraRoll: true });
    expect(s.current).toBe('r');
    expect(s.phase).toBe('roll');
    expect(s.dice.extraRolls).toBe(1);
    expect(s.dice.lastRoll).toBe(6);
  });

  it('triple six restores the turn-start snapshot and resets the turn', () => {
    let s = game([-1, -1, -1, -1], [10, -1, -1, -1]);
    s = applyRoll(s, 6, 1000).state;
    s = move(s, 0, { now: 1100 }).state;
    expect(s.tokens.r[0]).toBe(0);
    s = applyRoll(s, 6, 1200).state;
    s = move(s, 0, { now: 1300 }).state;
    expect(s.tokens.r[0]).toBe(6);
    const res = roll(s, 6, { now: 2000 });
    s = res.state;
    expect(res.event.type).toBe('voided');
    expect(s.tokens.r).toEqual([-1, -1, -1, -1]);
    expect(s.tokens.g).toEqual([10, -1, -1, -1]);
    expect(s.current).toBe('r');
    expect(s.phase).toBe('roll');
    expect(s.dice).toMatchObject({ rolls: [], extraRolls: 0, sixStreak: 0, lastRoll: null });
    expect(s.deadlineAt).toBe(new Date(2000 + TURN_TIME_MS).toISOString());

    // After void, a 4 is the only roll that counts; from base it cannot move -> turn ends.
    const r4 = roll(s, 4, { now: 3000 });
    expect(r4.event).toMatchObject({ type: 'no-move', value: 4, turnEnded: true });
    expect(r4.state.current).toBe('g');
    expect(r4.state.dice.rolls).toEqual([]);
  });
});

describe('extra rolls and special dice outcomes', () => {
  it('after a void, 6 and 4 both count as separate moves', () => {
    let s = game();
    s = applyRoll(s, 6).state; s = move(s, 0).state;
    s = applyRoll(s, 6).state; s = move(s, 0).state;
    const voided = roll(s, 6, { now: 5000 });
    s = voided.state;
    expect(voided.event.type).toBe('voided');

    const r6 = roll(s, 6, { now: 5100 });
    s = r6.state;
    expect(s.tokens.r).toEqual([-1, -1, -1, -1]);
    expect(s.phase).toBe('move');
    s = move(s, 1, { now: 5200 }).state;
    expect(s.tokens.r[1]).toBe(0);
    expect(s.current).toBe('r');

    const r4 = roll(s, 4, { now: 5300 });
    s = r4.state;
    expect(r4.event.type).toBe('move');
    expect(s.dice.rolls).toEqual([6, 4]);
    s = move(s, 1, { now: 5400 }).state;
    expect(s.tokens.r[1]).toBe(4);
    expect(s.current).toBe('g');
  });

  it('6 + capture grants two extra rolls', () => {
    // Red token at pos 0 rolls 6 -> pos 6 (abs 6); Green token at pos 45 -> abs 6.
    let s = game([0, -1, -1, -1], [-1, -1, -1, 45]);
    s = applyRoll(s, 6, 100).state;
    const res = move(s, 0, { now: 200 });
    s = res.state;
    expect(res.event.captured).toBe(true);
    expect(res.event.capturedTokens).toHaveLength(1);
    expect(s.tokens.g).toEqual([-1, -1, -1, -1]);
    expect(s.tokens.r[0]).toBe(6);
    expect(s.dice.extraRolls).toBe(2);
    expect(s.current).toBe('r');
    expect(s.phase).toBe('roll');

    // First extra roll (1) has a legal move; second extra roll (2) also.
    const a = roll(s, 1, { now: 300 });
    s = a.state;
    expect(s.dice.extraRolls).toBe(1);
    s = move(s, 0, { now: 400 }).state;
    expect(s.tokens.r[0]).toBe(7);
    expect(s.current).toBe('r');
    expect(s.phase).toBe('roll');

    const b = roll(s, 2, { now: 500 });
    s = b.state;
    expect(s.dice.extraRolls).toBe(0);
    s = move(s, 0, { now: 600 }).state;
    expect(s.tokens.r[0]).toBe(9);
    expect(s.current).toBe('g');
  });

  it('reaching home center grants an extra roll', () => {
    let s = game([50, -1, -1, -1]);
    s = applyRoll(s, 6, 100).state;
    const res = move(s, 0, { now: 200 });
    s = res.state;
    expect(s.tokens.r[0]).toBe(HOME_CENTER);
    expect(res.event.home).toBe(true);
    expect(s.current).toBe('r');
    expect(s.phase).toBe('roll');
    expect(s.dice.extraRolls).toBe(2); // one for rolling 6, one for reaching home
  });

  it('rolling a four that lands on a safe square does not capture', () => {
    // Red token at pos 2 -> +6 = pos 8 (safe abs 8); Green pos 47 -> abs 8.
    let s = game([2, -1, -1, -1], [-1, -1, -1, 47]);
    // Roll 6, then treat as direct move check via legalMoves and a custom state.
    s.dice.lastRoll = 6;
    s.phase = 'move';
    const res = move(s, 0, { now: 10 });
    expect(res.event.captured).toBe(false);
    expect(res.state.tokens.g[3]).toBe(47);
    expect(res.state.tokens.r[0]).toBe(8);
  });
});

describe('win, skip and timeout', () => {
  it('moving the fourth token to center wins the game', () => {
    let s = game([55, 56, 56, 56]);
    s = applyRoll(s, 1, 100).state;
    const res = move(s, 0, { now: 200 });
    s = res.state;
    expect(res.event.type).toBe('win');
    expect(s.winner).toBe('r');
    expect(s.phase).toBe('gameover');
    expect(s.deadlineAt).toBeNull();
    expect(s.tokens.r.every((p) => p === HOME_CENTER)).toBe(true);
    expect(() => roll(s, 6)).toThrow();
    expect(isTimedOut(s, Date.now() + 999999)).toBe(false);
  });

  it('skipTurn forfeits the rest of the turn and advances to next color', () => {
    let s = game([-1, -1, -1, -1], [1, -1, -1, -1]);
    s = applyRoll(s, 6, 0).state;
    s = move(s, 0, { now: 100 }).state;
    expect(s.phase).toBe('roll');
    const res = skipTurn(s, { now: 200, reason: 'timeout' });
    s = res.state;
    expect(res.event).toMatchObject({ type: 'skipped', skipped: 'r', next: 'g', reason: 'timeout' });
    expect(s.current).toBe('g');
    expect(s.phase).toBe('roll');
    expect(s.dice.rolls).toEqual([]);
    expect(s.deadlineAt).toBe(new Date(200 + TURN_TIME_MS).toISOString());
  });

  it('isTimedOut uses the deadline and resets on each decision', () => {
    let s = game([-1, -1, -1, -1], [-1, -1, -1, -1], 1000);
    expect(isTimedOut(s, 1000 + TURN_TIME_MS - 1)).toBe(false);
    expect(isTimedOut(s, 1000 + TURN_TIME_MS)).toBe(true);
    s = applyRoll(s, 6, 5000).state;
    expect(isTimedOut(s, 1000 + TURN_TIME_MS)).toBe(false);
    expect(isTimedOut(s, 5000 + TURN_TIME_MS)).toBe(true);
  });

  it('passes turn in color order skipping absent colors', () => {
    let s = createGame([
      { id: 'r', color: 'Red' },
      { id: 'y', color: 'Yellow' },
      { id: 'b', color: 'Blue' },
    ], { now: 0 });
    // Red has no legal move on 3 -> turn goes to Yellow (no Green player).
    const res = roll(s, 3, { now: 0 });
    s = res.state;
    expect(s.current).toBe('y');
  });
});
