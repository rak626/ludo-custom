// Standalone roll-sequence tracker for the custom Ludo dice rules.
// 6 -> extra roll; 6,6 -> extra roll; 6,6,6 -> voided (re-roll).
// After a void: 6 continues (extra roll), 1..5 ends the turn.
export class DiceMachine {
  constructor() {
    this.seq = [];
    this.rolls = [];
    this.voided = false;
    this.done = false;
  }

  roll(value) {
    if (!Number.isInteger(value) || value < 1 || value > 6) {
      throw new Error(`Invalid die value: ${value}`);
    }

    if (this.voided) {
      this.voided = false;
      this.seq = [];
      this.rolls = [];
    }

    this.seq.push(value);

    const lastThree = this.seq.slice(-3);
    if (value === 6 && lastThree.length === 3 && lastThree.every((v) => v === 6)) {
      this.voided = true;
      this.done = false;
      this.seq = [];
      this.rolls = [];
      return this.snapshot();
    }

    this.rolls.push(value);
    this.done = value !== 6;
    return this.snapshot();
  }

  snapshot() {
    return {
      voided: this.voided,
      done: this.done,
      rolls: [...this.rolls],
    };
  }
}

export function rollDie(rng = Math.random) {
  return Math.floor(rng() * 6) + 1;
}
