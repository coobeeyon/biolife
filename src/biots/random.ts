// One seeded stream of pseudo-random numbers drives every random choice in a
// biots world, so a run is fully reproducible from its seed. The generator is
// sfc32 (a small, fast counter-based generator); the helpers mirror the kinds
// of draws the behaviour rules ask for: a uniform integer below n, a fair
// coin, a byte, a 32-bit word, a "c out of 1024" chance, a random sign, and
// (for brain weights) a standard normal number.

export class Random {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: number) {
    this.a = 0x9e3779b9;
    this.b = 0x243f6a88;
    this.c = 0xb7e15162;
    this.d = seed >>> 0;
    // Stir the state so nearby seeds give unrelated streams.
    for (let i = 0; i < 16; i++) this.word32();
  }

  /** Uniform 32-bit unsigned integer. */
  word32(): number {
    const t0 = (this.a + this.b) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.d = (this.d + 1) | 0;
    const t = (t0 + this.d) | 0;
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }

  /** Uniform integer in 0..n-1. */
  below(n: number): number {
    return this.word32() % n;
  }

  coin(): boolean {
    return (this.word32() & 0x10000) !== 0;
  }

  byte(): number {
    return this.word32() >>> 24;
  }

  /** True with probability chance/1024. */
  chance1024(chance: number): boolean {
    return (this.word32() & 1023) < chance;
  }

  sign(): number {
    return this.coin() ? 1 : -1;
  }

  /** Uniform real in [0, 1). */
  real(): number {
    return this.word32() / 4294967296;
  }

  /** Standard normal (mean 0, deviation 1), by the Box-Muller transform. */
  normal(): number {
    const radius = Math.sqrt(-2 * Math.log(1 - this.real()));
    return radius * Math.cos(2 * Math.PI * this.real());
  }
}
