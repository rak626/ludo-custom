import {
  createGame, roll as applyRoll, move as applyMove, skipTurn, isTimedOut, rollDie,
} from '../engine/index.js';

export function createLocalMode(players, {
  now = () => Date.now(),
  rng = Math.random,
} = {}) {
  const listeners = new Set();
  let state = createGame(players, { now: now() });

  const emit = (event, prev) => {
    for (const fn of listeners) fn(state, event, prev);
  };

  return {
    get state() {
      return state;
    },
    get players() {
      return state.players;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    roll() {
      const prev = state;
      const value = rollDie(rng);
      const res = applyRoll(state, value, { now: now() });
      state = res.state;
      emit(res.event, prev);
      return res;
    },
    move(tokenIndex) {
      const prev = state;
      const res = applyMove(state, tokenIndex, { now: now() });
      state = res.state;
      emit(res.event, prev);
      return res;
    },
    tick() {
      const t = now();
      if (!isTimedOut(state, t)) return null;
      const prev = state;
      const res = skipTurn(state, { now: t, reason: 'timeout' });
      state = res.state;
      emit(res.event, prev);
      return res;
    },
    reset() {
      const prev = state;
      state = createGame(state.players, { now: now() });
      emit({ type: 'reset' }, prev);
      return state;
    },
  };
}
