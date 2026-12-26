/**
 * Keeps every satellite's sky position up to date for the render loop
 * without running SGP4 for every satellite on every frame.
 *
 * Each satellite is propagated at fixed simulation-time sample points
 * (every `sampleSeconds`), and positions in between come from spherical
 * interpolation of the two neighbouring direction vectors. Over a couple of
 * seconds a low orbit's apparent path is very nearly a great circle, so the
 * error is far below a pixel, while the cost drops from one propagation per
 * satellite per frame to one per satellite per sample interval.
 *
 * With thousands of satellites (Starlink) even one sample is a noticeable
 * burst of work, so the *next* sample is computed ahead of time in small
 * chunks spread across frames. Only a jump in time (scrubbing) forces a
 * synchronous recompute.
 */
import type { GeodeticLocation } from '../vendor/sgp4';
import { slerpUnit, type Vec3 } from '../math/vec3';
import { type SatelliteRecord, satelliteDirection } from './satellites';

interface Sample {
  readonly t: number;
  readonly directions: (Vec3 | null)[];
}

interface PendingSample {
  readonly t: number;
  readonly directions: (Vec3 | null)[];
  next: number;
}

export class SatelliteTracker {
  private lower: Sample | null = null;
  private upper: Sample | null = null;
  private pending: PendingSample | null = null;

  constructor(
    private records: readonly SatelliteRecord[],
    private observer: GeodeticLocation,
    private readonly sampleSeconds = 2,
    /** Propagations allowed per call for pre-computing the next sample. */
    private readonly chunkSize = 400,
  ) {}

  setRecords(records: readonly SatelliteRecord[]): void {
    this.records = records;
    this.reset();
  }

  setObserver(observer: GeodeticLocation): void {
    this.observer = observer;
    this.reset();
  }

  get count(): number {
    return this.records.length;
  }

  private reset(): void {
    this.lower = null;
    this.upper = null;
    this.pending = null;
  }

  private sampleAt(t: number): Sample {
    const date = new Date(t);
    return { t, directions: this.records.map((r) => satelliteDirection(r, date, this.observer)) };
  }

  /** Finishes (or computes from scratch) the sample at time t. */
  private takeSample(t: number): Sample {
    const p = this.pending;
    if (p?.t === t) {
      const date = new Date(t);
      for (; p.next < this.records.length; p.next++) {
        const r = this.records[p.next];
        p.directions[p.next] = r ? satelliteDirection(r, date, this.observer) : null;
      }
      this.pending = null;
      return { t, directions: p.directions };
    }
    return this.sampleAt(t);
  }

  /** Advances the look-ahead sample by one chunk. */
  private workAhead(t: number): void {
    if (this.pending?.t !== t)
      this.pending = { t, directions: new Array<Vec3 | null>(this.records.length).fill(null), next: 0 };
    const p = this.pending;
    const date = new Date(t);
    const end = Math.min(this.records.length, p.next + this.chunkSize);
    for (; p.next < end; p.next++) {
      const r = this.records[p.next];
      p.directions[p.next] = r ? satelliteDirection(r, date, this.observer) : null;
    }
  }

  /**
   * ENU unit direction of every satellite at time `t` (ms since epoch), in
   * the same order as the records; null where propagation failed.
   */
  directionsAt(t: number): (Vec3 | null)[] {
    const step = this.sampleSeconds * 1000;
    const t0 = Math.floor(t / step) * step;
    const t1 = t0 + step;
    if (this.lower?.t !== t0 || this.upper?.t !== t1) {
      // Moving forward by one step reuses the old upper sample as the new lower one.
      this.lower = this.upper?.t === t0 ? this.upper : this.takeSample(t0);
      this.upper = this.takeSample(t1);
    }
    this.workAhead(t1 + step);
    const a = this.lower;
    const b = this.upper;
    const f = (t - t0) / step;
    return a.directions.map((da, i) => {
      const db = b.directions[i];
      if (!da || !db) return da ?? db ?? null;
      return slerpUnit(da, db, f);
    });
  }
}
