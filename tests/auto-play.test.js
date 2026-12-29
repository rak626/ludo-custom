import { describe, it, expect } from 'vitest';
import { pickBestMove } from '../src/ui/auto-play.js';

const state = {
  current: 'p1',
  players: [
    { id: 'p1', color: 'Red' },
    { id: 'p2', color: 'Green' },
  ],
};

const mv = (token, from, to, extra = {}) => ({ token, from, to, capture: false, home: false, ...extra });

describe('pickBestMove', () => {
  it('returns null when there are no legal moves', () => {
    expect(pickBestMove(state, [])).toBeNull();
    expect(pickBestMove(state, null)).toBeNull();
  });

  it('prefers a capture over reaching home', () => {
    const legal = [
      mv(2, 50, 56, { home: true }),
      mv(1, 10, 16, { capture: true }),
    ];
    expect(pickBestMove(state, legal).token).toBe(1);
  });

  it('prefers reaching home over exiting the base', () => {
    const legal = [
      mv(0, -1, 0),
      mv(3, 50, 56, { home: true }),
    ];
    expect(pickBestMove(state, legal).token).toBe(3);
  });

  it('prefers exiting the base over entering the home lane', () => {
    const legal = [
      mv(1, 48, 54),
      mv(0, -1, 0),
    ];
    expect(pickBestMove(state, legal).token).toBe(0);
  });

  it('prefers the home lane over landing on a safe square', () => {
    // Red to=8 is absolute square 8, a safe square.
    const legal = [
      mv(1, 2, 8),
      mv(2, 48, 54),
    ];
    expect(pickBestMove(state, legal).token).toBe(2);
  });

  it('prefers a safe square over a plain advance', () => {
    const legal = [
      mv(1, 10, 16),
      mv(2, 2, 8),
    ];
    expect(pickBestMove(state, legal).token).toBe(2);
  });

  it('moves the farthest token when scores tie, then the lowest token number', () => {
    const byAdvance = [
      mv(1, 0, 6),
      mv(2, 3, 10),
    ];
    expect(pickBestMove(state, byAdvance).token).toBe(2);

    const byToken = [
      mv(3, 10, 16),
      mv(1, 19, 25),
    ];
    expect(pickBestMove(state, byToken).token).toBe(1);
  });
});
