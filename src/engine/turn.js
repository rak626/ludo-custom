import {
  COLORS,
  HOME_CENTER,
  OUTER_LAST,
  TOKENS_PER_PLAYER,
  TURN_TIME_MS,
} from './constants.js';
import { absSquare } from './board.js';
import { legalMoves, opponentTokensOnAbs } from './rules.js';

const iso = (now) => new Date(now + TURN_TIME_MS).toISOString();
const cloneTokens = (tokens) =>
  Object.fromEntries(Object.entries(tokens).map(([pid, list]) => [pid, [...list]]));

function freshDice(tokens) {
  return {
    rolls: [],
    extraRolls: 0,
    sixStreak: 0,
    lastRoll: null,
    turnSnapshot: { tokens: cloneTokens(tokens) },
  };
}

function cloneState(state) {
  return {
    ...state,
    players: state.players.map((p) => ({ ...p })),
    tokens: cloneTokens(state.tokens),
    dice: {
      ...state.dice,
      rolls: [...state.dice.rolls],
      turnSnapshot: { tokens: cloneTokens(state.dice.turnSnapshot.tokens) },
    },
  };
}

function passTurn(state, now) {
  const ids = state.players.map((p) => p.id);
  const next = ids[(ids.indexOf(state.current) + 1) % ids.length];
  state.current = next;
  state.phase = 'roll';
  state.dice = freshDice(state.tokens);
  state.deadlineAt = iso(now);
  return state;
}

export function createGame(players, { now = Date.now() } = {}) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 4) {
    throw new Error('Ludo needs 2 to 4 players');
  }
  const sorted = [...players].sort(
    (a, b) => COLORS.indexOf(a.color) - COLORS.indexOf(b.color),
  );
  const colors = new Set(sorted.map((p) => p.color));
  const ids = new Set(sorted.map((p) => p.id));
  if (colors.size !== sorted.length || ids.size !== sorted.length) {
    throw new Error('Players need unique ids and colors');
  }
  if (sorted.some((p) => !COLORS.includes(p.color))) {
    throw new Error('Unknown player color');
  }
  const cleanPlayers = sorted.map((p) => ({
    id: p.id,
    name: p.name || p.color,
    color: p.color,
  }));
  const tokens = Object.fromEntries(
    cleanPlayers.map((p) => [p.id, Array(TOKENS_PER_PLAYER).fill(-1)]),
  );
  return {
    players: cleanPlayers,
    tokens,
    current: cleanPlayers[0].id,
    phase: 'roll',
    dice: freshDice(tokens),
    winner: null,
    deadlineAt: iso(now),
  };
}

export function roll(state, value, { now = Date.now() } = {}) {
  if (state.phase !== 'roll') throw new Error('Not in roll phase');
  if (!Number.isInteger(value) || value < 1 || value > 6) {
    throw new Error('Invalid die value');
  }
  const next = cloneState(state);

  // Third consecutive 6: nullify the turn and restore the turn-start snapshot.
  if (value === 6 && state.dice.sixStreak === 2) {
    next.tokens = cloneTokens(state.dice.turnSnapshot.tokens);
    next.dice = freshDice(next.tokens);
    next.phase = 'roll';
    next.deadlineAt = iso(now);
    return { state: next, event: { type: 'voided', value } };
  }

  const dice = next.dice;
  if (dice.rolls.length > 0) {
    if (dice.extraRolls <= 0) throw new Error('No extra roll available');
    dice.extraRolls -= 1;
  }
  dice.rolls.push(value);
  dice.lastRoll = value;
  dice.sixStreak = value === 6 ? dice.sixStreak + 1 : 0;
  if (value === 6) dice.extraRolls += 1;

  const moves = legalMoves(next, next.current, value);
  if (moves.length > 0) {
    next.phase = 'move';
    next.deadlineAt = iso(now);
    return { state: next, event: { type: 'move', value, moves } };
  }
  if (dice.extraRolls > 0) {
    next.phase = 'roll';
    next.deadlineAt = iso(now);
    return { state: next, event: { type: 'no-move', value, extraRoll: true } };
  }
  passTurn(next, now);
  return { state: next, event: { type: 'no-move', value, turnEnded: true } };
}

export function move(state, tokenIndex, { now = Date.now() } = {}) {
  if (state.phase !== 'move') throw new Error('Not in move phase');
  const pid = state.current;
  const die = state.dice.lastRoll;
  const legal = legalMoves(state, pid, die);
  const chosen = legal.find((m) => m.token === tokenIndex);
  if (!chosen) throw new Error('Illegal move');

  const next = cloneState(state);
  const color = next.players.find((p) => p.id === pid).color;
  next.tokens[pid][tokenIndex] = chosen.to;

  const capturedTokens = [];
  if (chosen.to <= OUTER_LAST && chosen.capture) {
    const absDest = absSquare(color, chosen.to);
    for (const hit of opponentTokensOnAbs(next, pid, absDest)) {
      capturedTokens.push(hit);
      next.tokens[hit.pid][hit.tokenIndex] = -1;
    }
  }
  const captured = capturedTokens.length > 0;
  if (captured) next.dice.extraRolls += 1;
  if (chosen.home) next.dice.extraRolls += 1;

  const won = next.tokens[pid].every((p) => p === HOME_CENTER);
  const event = {
    type: won ? 'win' : 'moved',
    token: tokenIndex,
    die,
    from: chosen.from,
    to: chosen.to,
    captured,
    capturedTokens,
    home: chosen.home,
  };

  if (won) {
    next.winner = pid;
    next.phase = 'gameover';
    next.deadlineAt = null;
    return { state: next, event };
  }

  if (next.dice.extraRolls > 0) {
    next.phase = 'roll';
    next.deadlineAt = iso(now);
    event.extraRoll = true;
    event.extraRolls = next.dice.extraRolls;
    return { state: next, event };
  }

  passTurn(next, now);
  event.extraRoll = false;
  event.turnEnded = true;
  return { state: next, event };
}

export function skipTurn(state, { now = Date.now(), reason = 'skip' } = {}) {
  if (state.phase === 'gameover') throw new Error('Game is over');
  const next = cloneState(state);
  const skipped = next.current;
  passTurn(next, now);
  return { state: next, event: { type: 'skipped', skipped, next: next.current, reason } };
}

export function isTimedOut(state, now = Date.now()) {
  if (!state.deadlineAt || state.phase === 'gameover') return false;
  return now >= Date.parse(state.deadlineAt);
}

export function rollDie(rng = Math.random) {
  return Math.floor(rng() * 6) + 1;
}
