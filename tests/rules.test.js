import { describe, expect, it } from 'vitest';
import { createGame, legalMoves, absSquare, HOME_CENTER, COLORS } from '../src/engine/index.js';

function make(red = [-1, -1, -1, -1], green = [-1, -1, -1, -1], now = 0) {
  const s = createGame([
    { id: 'g', name: 'G', color: 'Green' },
    { id: 'r', name: 'R', color: 'Red' },
  ], { now });
  s.tokens.r = [...red];
  s.tokens.g = [...green];
  return s;
}

describe('createGame', () => {
  it('sorts players by color order and initializes tokens', () => {
    const s = createGame([
      { id: 'y', color: 'Yellow' },
      { id: 'b', color: 'Blue' },
      { id: 'r', color: 'Red' },
    ], { now: 1000 });
    expect(s.players.map((p) => p.color)).toEqual(['Red', 'Yellow', 'Blue']);
    expect(s.current).toBe('r');
    expect(s.tokens.r).toEqual([-1, -1, -1, -1]);
    expect(s.phase).toBe('roll');
    expect(s.deadlineAt).toBe(new Date(16000).toISOString());
    expect(s.dice.turnSnapshot.tokens).toEqual(s.tokens);
  });

  it('rejects invalid player counts and duplicate colors', () => {
    expect(() => createGame([{ id: 'a', color: 'Red' }])).toThrow();
    expect(() => createGame([
      { id: 'a', color: 'Red' }, { id: 'b', color: 'Red' },
    ])).toThrow();
  });
});

describe('legalMoves', () => {
  it('only leaves base on a 6', () => {
    const s = make();
    expect(legalMoves(s, 'r', 1)).toHaveLength(0);
    const moves = legalMoves(s, 'r', 6).filter((m) => m.from === -1);
    expect(moves).toHaveLength(4);
    expect(moves[0]).toMatchObject({ to: 0, capture: false, home: false });
  });

  it('each die is a separate move, not summed', () => {
    const s = make([10, -1, -1, -1]);
    expect(legalMoves(s, 'r', 3).filter((m) => m.from === 10)).toEqual([
      { token: 0, from: 10, to: 13, capture: false, home: false },
    ]);
    expect(legalMoves(s, 'r', 2).filter((m) => m.from === 10)[0].to).toBe(12);
  });

  it('allows stacking on own starting square', () => {
    const s = make([0, -1, -1, -1]);
    const moves = legalMoves(s, 'r', 6).filter((m) => m.from === -1);
    expect(moves).toHaveLength(3);
    expect(moves[0].to).toBe(0);
  });

  it('allows stacking on safe squares but blocks landing elsewhere', () => {
    const onSafe = make([2, 8, -1, -1]);
    expect(legalMoves(onSafe, 'r', 6).some((m) => m.token === 0 && m.to === 8)).toBe(true);
    const notSafe = make([2, 5, -1, -1]);
    expect(legalMoves(notSafe, 'r', 3).some((m) => m.token === 0 && m.to === 5)).toBe(false);
  });

  it('blocks passing over own tokens', () => {
    const s = make([2, 4, -1, -1]);
    const move = legalMoves(s, 'r', 4).find((m) => m.token === 0);
    expect(move).toBeUndefined();
  });

  it('opponents do not block passing', () => {
    // Red at abs 2 (pos 2); Green at pos 44 -> abs (13+44)%52 = 5.
    const s = make([2, -1, -1, -1], [-1, -1, -1, 44]);
    expect(absSquare('Green', 44)).toBe(5);
    const move = legalMoves(s, 'r', 4).find((m) => m.token === 0);
    expect(move).toMatchObject({ to: 6, capture: false });
  });

  it('flags capture on non-safe squares and never on safe squares', () => {
    // Red from pos 0 rolling 6 -> pos 6 (abs 6). Green pos 45 -> abs 6.
    const s = make([0, -1, -1, -1], [-1, -1, -1, 45]);
    expect(legalMoves(s, 'r', 6).find((m) => m.token === 0).capture).toBe(true);
    // Red from pos 2 rolling 6 -> pos 8 (safe abs 8). Green pos 47 -> abs 8.
    const safe = make([2, -1, -1, -1], [-1, -1, -1, 47]);
    const move = legalMoves(safe, 'r', 6).find((m) => m.token === 0);
    expect(move).toMatchObject({ to: 8, capture: false });
  });

  it('requires exact roll for home center and blocks overshoot', () => {
    const s = make([50, 56, -1, -1]);
    const from50 = legalMoves(s, 'r', 6).find((m) => m.token === 0);
    expect(from50).toMatchObject({ to: HOME_CENTER, home: true });
    expect(legalMoves(s, 'r', 2).some((m) => m.token === 2)).toBe(false); // 55+2 > 56
    expect(legalMoves(s, 'r', 1).some((m) => m.token === 1)).toBe(false); // already 56
  });

  it('blocks home lane passing and landing but allows center stacking', () => {
    const lane = make([51, 53, 56, -1]);
    expect(legalMoves(lane, 'r', 2).some((m) => m.token === 0 && m.to === 53)).toBe(false);
    expect(legalMoves(lane, 'r', 1).some((m) => m.token === 0 && m.to === 52)).toBe(true);
    const center = make([55, 56, 56, 56]);
    expect(legalMoves(center, 'r', 1).find((m) => m.token === 0)).toMatchObject({
      to: HOME_CENTER, home: true,
    });
  });

  it('uses the same legality model for 4 players', () => {
    const s = createGame(COLORS.map((color, i) => ({ id: `p${i}`, color })), { now: 0 });
    expect(s.players.map((p) => p.color)).toEqual(COLORS);
    expect(legalMoves(s, 'p0', 6)).toHaveLength(4);
    expect(legalMoves(s, 'p3', 1)).toHaveLength(0);
  });
});
