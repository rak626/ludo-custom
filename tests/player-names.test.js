import { describe, it, expect } from 'vitest';
import { suggestName, ICONIC_NAMES } from '../src/ui/player-names.js';

describe('suggestName', () => {
  it('suggests a name themed to the player colour', () => {
    const name = suggestName('Red', [], () => 0);
    expect(ICONIC_NAMES.Red).toContain(name);
    expect(suggestName('Blue', [], () => 0.999)).toBe(ICONIC_NAMES.Blue.at(-1));
  });

  it('skips names already taken (case-insensitive)', () => {
    const taken = ICONIC_NAMES.Green.slice(0, -1);
    expect(suggestName('Green', taken, () => 0)).toBe(ICONIC_NAMES.Green.at(-1));
    expect(suggestName('Green', [...taken.map((n) => n.toLowerCase()), 'JADE'], () => 0))
      .toBe(ICONIC_NAMES.Green.at(-1));
  });

  it('falls back to other colours, then numbered names, when a theme is exhausted', () => {
    const all = Object.values(ICONIC_NAMES).flat();
    const onlyLastTaken = [...all.slice(0, -1)];
    // Blue theme exhausted (all Blue names taken) but others free.
    const blueTaken = ICONIC_NAMES.Blue;
    const name = suggestName('Blue', blueTaken, () => 0);
    expect(ICONIC_NAMES.Blue).not.toContain(name);
    expect(all).toContain(name);

    const numbered = suggestName('Red', all, () => 0);
    expect(numbered).toBe(`${ICONIC_NAMES.Red[0]} 2`);
    const numbered3 = suggestName('Red', [...all, `${ICONIC_NAMES.Red[0]} 2`], () => 0);
    expect(numbered3).toBe(`${ICONIC_NAMES.Red[0]} 3`);
    expect(onlyLastTaken.length).toBeGreaterThan(0);
  });
});
