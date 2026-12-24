/** Small seeded generator (mulberry32), so every failure can be replayed. */
export class Random {
  private state: number;

  constructor(seed: number) {
    this.state = seed | 0;
  }

  /** Any 32-bit integer, signed. */
  word(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return t ^ (t >>> 14);
  }

  /** Integer in 0..limit-1. */
  below(limit: number): number {
    return (this.word() >>> 0) % limit;
  }

  pick<T>(list: readonly T[]): T {
    return list[this.below(list.length)];
  }

  /** Mostly values where carries, signs and shifts go wrong. */
  operand(): number {
    switch (this.below(4)) {
      case 0: return this.pick([0, 1, -1, 2, -2, 31, 32, 0x7fffffff, -0x80000000, -0x7fffffff, 0xffff, 0x8000, 0x80, 0xff]);
      case 1: return this.below(64) - 32;
      default: return this.word();
    }
  }
}
