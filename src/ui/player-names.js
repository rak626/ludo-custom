import { COLORS } from '../engine/index.js';

// Iconic display names suggested when a player leaves the name field blank.
// Each colour has its own flavour; names already taken in the room are skipped.
export const ICONIC_NAMES = {
  Red: ['Blaze', 'Rocket', 'Comet', 'Phoenix', 'Ember', 'Ruby', 'Flare', 'Turbo'],
  Green: ['Jade', 'Viper', 'Emerald', 'Clover', 'Fern', 'Spruce', 'Minty', 'Basil'],
  Yellow: ['Sunny', 'Goldie', 'Bolt', 'Amber', 'Honey', 'Spark', 'Lemon', 'Bumble'],
  Blue: ['Marina', 'Wave', 'Ocean', 'Storm', 'Azure', 'Breeze', 'Neptune', 'Lagoon'],
};

function pick(list, rng) {
  const idx = Math.min(list.length - 1, Math.max(0, Math.floor(rng() * list.length)));
  return list[idx];
}

export function suggestName(color, taken = [], rng = Math.random) {
  const takenSet = new Set(
    (taken || []).map((n) => String(n || '').trim().toLowerCase()).filter(Boolean),
  );
  const available = (list) => list.filter((n) => !takenSet.has(n.toLowerCase()));

  const themed = ICONIC_NAMES[color] ? available(ICONIC_NAMES[color]) : [];
  if (themed.length) return pick(themed, rng);

  const rest = COLORS
    .filter((c) => c !== color)
    .flatMap((c) => ICONIC_NAMES[c] || []);
  const restAvailable = available(rest);
  if (restAvailable.length) return pick(restAvailable, rng);

  const base = (ICONIC_NAMES[color] && ICONIC_NAMES[color][0]) || 'Player';
  let n = 2;
  while (takenSet.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}
