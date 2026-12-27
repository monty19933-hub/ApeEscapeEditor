/** Chance that can be repeated: the same words and numbers give the same sequence. */
export class Dice {
  private s: number;
  constructor(...from: (number | string)[]) {
    let h = 0x811c9dc5;
    for (const c of from.join('/')) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
    this.s = h >>> 0;
  }
  /** A whole number from 0 to n − 1. */
  below(n: number): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 0x100000000) * n);
  }
  between(min: number, max: number) { return min + this.below(max - min + 1); }
  pick<T>(xs: readonly T[]): T { return xs[this.below(xs.length)]; }
  shuffled<T>(xs: readonly T[]): T[] {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) { const j = this.below(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }
}
