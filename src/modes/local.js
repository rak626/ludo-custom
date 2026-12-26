import {
  createGame, roll as applyRoll, move as applyMove, skipTurn, isTimedOut, rollDie,
} from '../engine/index.js';

export function createLocalMode(players, {
  now = () => Date.now(),
  rng = Math.random,
} = {}) {
  const listeners = new Set();
  let state = createGame(players, { now: now() });

  const emit = (event) => {
    for (const fn of listeners) fn(state, event);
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
      const value = rollDie(rng);
      const res = applyRoll(state, value, { now: now() });
      state = res.state;
      emit(res.event);
      return res;
    },
    move(tokenIndex) {
      const res = applyMove(state, tokenIndex, { now: now() });
      state = res.state;
      emit(res.event);
      return res;
    },
    tick() {
      const t = now();
      if (!isTimedOut(state, t)) return null;
      const res = skipTurn(state, { now: t, reason: 'timeout' });
      state = res.state;
      emit(res.event);
      return res;
    },
    reset() {
      state = createGame(state.players, { now: now() });
      emit({ type: 'reset' });
      return state;
    },
  };
}
