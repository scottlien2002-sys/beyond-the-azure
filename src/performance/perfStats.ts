/** Pure frame-statistics math (unit-tested in tests/perfStats.test.ts). */

export interface FrameStats {
  frames: number;
  avgFps: number;
  onePercentLowFps: number;
  avgFrameMs: number;
  maxFrameMs: number;
  invalidSamples: number;
}

/** Rolling window of frame times in milliseconds. Rejects NaN/Infinity/negative samples and counts them. */
export class FrameTimeWindow {
  private readonly buf: Float64Array;
  private count = 0;
  private head = 0;
  invalidSamples = 0;

  constructor(readonly capacity = 3600) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new RangeError("capacity must be a positive integer");
    this.buf = new Float64Array(capacity);
  }

  push(frameMs: number): boolean {
    if (!Number.isFinite(frameMs) || frameMs <= 0) {
      this.invalidSamples++;
      return false;
    }
    this.buf[this.head] = frameMs;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
    return true;
  }

  values(): number[] {
    const out: number[] = [];
    const start = this.count < this.capacity ? 0 : this.head;
    for (let i = 0; i < this.count; i++) out.push(this.buf[(start + i) % this.capacity] as number);
    return out;
  }

  /** Mean FPS of the most recent n frames (the "current FPS"). 0 when empty. */
  recentFps(n = 30): number {
    const v = this.values().slice(-n);
    if (v.length === 0) return 0;
    return (1000 * v.length) / v.reduce((a, b) => a + b, 0);
  }

  lastFrameMs(): number {
    if (this.count === 0) return 0;
    return this.buf[(this.head - 1 + this.capacity) % this.capacity] as number;
  }

  stats(): FrameStats {
    return computeFrameStats(this.values(), this.invalidSamples);
  }
}

/**
 * 1% low FPS = average FPS of the slowest 1% of frames (at least one frame).
 * avgFps = frames / total time (time-weighted, not mean of per-frame FPS).
 */
export function computeFrameStats(frameMs: readonly number[], invalidSamples = 0): FrameStats {
  const valid = frameMs.filter((v) => Number.isFinite(v) && v > 0);
  const invalid = invalidSamples + (frameMs.length - valid.length);
  if (valid.length === 0) {
    return { frames: 0, avgFps: 0, onePercentLowFps: 0, avgFrameMs: 0, maxFrameMs: 0, invalidSamples: invalid };
  }
  const total = valid.reduce((a, b) => a + b, 0);
  const sorted = [...valid].sort((a, b) => b - a); // slowest first
  const n = Math.max(1, Math.floor(sorted.length * 0.01));
  const slowTotal = sorted.slice(0, n).reduce((a, b) => a + b, 0);
  return {
    frames: valid.length,
    avgFps: (1000 * valid.length) / total,
    onePercentLowFps: (1000 * n) / slowTotal,
    avgFrameMs: total / valid.length,
    maxFrameMs: sorted[0] as number,
    invalidSamples: invalid,
  };
}
