import { BASE_POS, HOME_CENTER, HOME_FIRST, OUTER_LAST, SAFE } from './constants.js';
import { absSquare } from './board.js';

function hasOwnBetween(tokens, from, to, ownIndex, limit = HOME_CENTER - 1) {
  const end = Math.min(to, limit);
  for (let s = from + 1; s <= end; s++) {
    for (let i = 0; i < tokens.length; i++) {
      if (i !== ownIndex && tokens[i] === s) return true;
    }
  }
  return false;
}

export function opponentTokensOnAbs(state, pid, absTarget) {
  const hits = [];
  for (const player of state.players) {
    if (player.id === pid) continue;
    const tokens = state.tokens[player.id];
    for (let i = 0; i < tokens.length; i++) {
      const pos = tokens[i];
      if (pos >= 0 && pos <= OUTER_LAST && absSquare(player.color, pos) === absTarget) {
        hits.push({ pid: player.id, tokenIndex: i, color: player.color });
      }
    }
  }
  return hits;
}

// All legal single-die moves for `pid`, given die value 1..6.
export function legalMoves(state, pid, die) {
  if (!Number.isInteger(die) || die < 1 || die > 6) return [];
  const player = state.players.find((p) => p.id === pid);
  if (!player) return [];
  const color = player.color;
  const tokens = state.tokens[pid];
  const moves = [];

  for (let i = 0; i < tokens.length; i++) {
    const pos = tokens[i];
    const ownAt = (p) => tokens.some((t, j) => j !== i && t === p);

    if (pos === BASE_POS) {
      if (die === 6) {
        moves.push({ token: i, from: pos, to: 0, capture: false, home: false });
      }
      continue;
    }

    if (pos === HOME_CENTER) continue;

    const dest = pos + die;
    if (dest > HOME_CENTER) continue;

    if (dest <= OUTER_LAST) {
      // Own tokens block passing and landing, except stacking on safe squares.
      if (hasOwnBetween(tokens, pos, dest - 1, i, OUTER_LAST)) continue;
      const absDest = absSquare(color, dest);
      const safe = SAFE.has(absDest);
      if (ownAt(dest) && !safe) continue;
      const capture = !safe && opponentTokensOnAbs(state, pid, absDest).length > 0;
      moves.push({ token: i, from: pos, to: dest, capture, home: false });
      continue;
    }

    // Entering home column / center: own tokens block passing and home landing;
    // all finished tokens may stack on the center.
    if (hasOwnBetween(tokens, pos, dest, i, OUTER_LAST)) continue;
    if (hasOwnBetween(tokens, Math.max(pos, OUTER_LAST), dest, i, HOME_CENTER - 1)) continue;
    moves.push({ token: i, from: pos, to: dest, capture: false, home: dest === HOME_CENTER });
  }

  return moves;
}
