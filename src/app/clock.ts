/**
 * Simulation clock. The sky can run in real time, be scrubbed to another
 * moment, or fast-forwarded, while the render loop keeps asking "what time
 * is it in the simulation?".
 */
export class SimClock {
  private baseReal: number;
  private baseSim: number;
  private rateValue = 1;

  constructor(private readonly realNow: () => number = Date.now) {
    this.baseReal = realNow();
    this.baseSim = this.baseReal;
  }

  /** Simulation time in ms since the Unix epoch. */
  now(): number {
    return this.baseSim + (this.realNow() - this.baseReal) * this.rateValue;
  }

  get rate(): number {
    return this.rateValue;
  }

  /** True when following real time (rate 1 and within a second of now). */
  get isLive(): boolean {
    return this.rateValue === 1 && Math.abs(this.now() - this.realNow()) < 1000;
  }

  /** Changes speed without a jump in simulated time. */
  setRate(rate: number): void {
    this.rebase();
    this.rateValue = rate;
  }

  setTime(simMs: number): void {
    this.baseReal = this.realNow();
    this.baseSim = simMs;
  }

  shift(deltaMs: number): void {
    this.setTime(this.now() + deltaMs);
  }

  goLive(): void {
    this.rateValue = 1;
    this.setTime(this.realNow());
  }

  private rebase(): void {
    const sim = this.now();
    this.baseReal = this.realNow();
    this.baseSim = sim;
  }
}
