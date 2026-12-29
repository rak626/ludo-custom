import { absSquare, SAFE, OUTER_LAST, HOME_FIRST, HOME_CENTER } from '../engine/index.js';

// Priority order for auto-playing a move when the turn timer expires:
// capture > reach home > exit base > enter home lane > land on safe >
// move the farthest token. Lowest token index breaks remaining ties so the
// choice is deterministic for every viewer.
function score(state, move) {
  const player = state.players.find((p) => p.id === state.current);
  // Exclusive tiers so bonuses never stack across priority levels
  // (e.g. exiting the base lands on the safe start square).
  if (move.capture) return 50;
  if (move.home || move.to === HOME_CENTER) return 40;
  if (move.from < 0) return 30;
  if (move.to >= HOME_FIRST && move.to < HOME_CENTER) return 20;
  if (move.to >= 0 && move.to <= OUTER_LAST && player) {
    const abs = absSquare(player.color, move.to);
    if (abs != null && SAFE.has(abs)) return 10;
  }
  return 0;
}

export function pickBestMove(state, legal) {
  if (!legal || legal.length === 0) return null;
  let best = null;
  let bestScore = -Infinity;
  let bestAdvance = -Infinity;
  for (const move of legal) {
    const s = score(state, move);
    const advance = move.to - move.from;
    if (
      s > bestScore
      || (s === bestScore && advance > bestAdvance)
      || (s === bestScore && advance === bestAdvance && best !== null && move.token < best.token)
    ) {
      best = move;
      bestScore = s;
      bestAdvance = advance;
    }
  }
  return best;
}
