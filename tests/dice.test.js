import { describe, expect, it } from 'vitest';
import { DiceMachine } from '../src/engine/dice.js';

describe('DiceMachine', () => {
  it('non-six ends the sequence after one roll', () => {
    const dm = new DiceMachine();
    expect(dm.roll(3)).toEqual({ voided: false, done: true, rolls: [3] });
  });

  it('six grants an extra roll', () => {
    const dm = new DiceMachine();
    expect(dm.roll(6)).toEqual({ voided: false, done: false, rolls: [6] });
  });

  it('6,6 grants another roll and 6,6,5 finishes the sequence', () => {
    const dm = new DiceMachine();
    dm.roll(6);
    expect(dm.roll(6)).toEqual({ voided: false, done: false, rolls: [6, 6] });
    expect(dm.roll(5)).toEqual({ voided: false, done: true, rolls: [6, 6, 5] });
  });

  it('three consecutive sixes are voided', () => {
    const dm = new DiceMachine();
    dm.roll(6);
    dm.roll(6);
    expect(dm.roll(6)).toEqual({ voided: true, done: false, rolls: [] });
  });

  it('after a void, 4 ends the turn and only counts 4', () => {
    const dm = new DiceMachine();
    dm.roll(6); dm.roll(6); dm.roll(6);
    expect(dm.roll(4)).toEqual({ voided: false, done: true, rolls: [4] });
  });

  it('after a void, 6 continues and 6,4 both count', () => {
    const dm = new DiceMachine();
    dm.roll(6); dm.roll(6); dm.roll(6);
    expect(dm.roll(6)).toEqual({ voided: false, done: false, rolls: [6] });
    expect(dm.roll(4)).toEqual({ voided: false, done: true, rolls: [6, 4] });
  });
});
