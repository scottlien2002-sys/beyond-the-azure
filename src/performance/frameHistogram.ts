/**
 * Frame-time accumulator for long sessions (15 min ≈ 54k frames) without storing or sorting
 * every sample each HUD update.
 *
 * Frames < 1000 ms go into 0.1 ms buckets; frames ≥ 1000 ms are kept exactly.
 * Bucketed percentiles / 1% Low are accurate to ±0.05 ms per frame.
 *
 * Definitions (also documented in docs/PERFORMANCE_BUDGET.md):
 *   avgFps         = frames / Σ frame time            (time-weighted)
 *   onePercentLow  = n / Σ(slowest n frame times), n = max(1, floor(frames × 1%))
 *                    i.e. the average FPS of the slowest 1% of frames
 *   pXX            = frame time at rank ceil(frames × XX%) in ascending order
 */

export interface HistogramStats {
  frames: number;
  sampleSec: number;
  avgFps: number;
  onePercentLowFps: number;
  avgFrameMs: number;
  p95FrameMs: number;
  p99FrameMs: number;
  maxFrameMs: number;
  invalidSamples: number;
}

const BUCKET_MS = 0.1;
const MAX_BUCKETED_MS = 1000;
const N_BUCKETS = Math.round(MAX_BUCKETED_MS / BUCKET_MS);

export class FrameHistogram {
  private bins = new Uint32Array(N_BUCKETS);
  private overflow: number[] = [];
  frames = 0;
  sumMs = 0;
  maxMs = 0;
  invalidSamples = 0;

  add(frameMs: number): boolean {
    if (!Number.isFinite(frameMs) || frameMs <= 0) {
      this.invalidSamples++;
      return false;
    }
    this.frames++;
    this.sumMs += frameMs;
    if (frameMs > this.maxMs) this.maxMs = frameMs;
    if (frameMs >= MAX_BUCKETED_MS) this.overflow.push(frameMs);
    else this.bins[Math.min(N_BUCKETS - 1, Math.floor(frameMs / BUCKET_MS))]! += 1;
    return true;
  }

  /** Frame time at the given quantile (0..1], ascending rank. */
  percentile(q: number): number {
    if (this.frames === 0) return 0;
    const rank = Math.max(1, Math.ceil(this.frames * q));
    let seen = 0;
    for (let i = 0; i < N_BUCKETS; i++) {
      seen += this.bins[i]!;
      if (seen >= rank) return Math.min((i + 1) * BUCKET_MS, this.maxMs);
    }
    const sorted = [...this.overflow].sort((a, b) => a - b);
    return sorted[rank - seen - 1] ?? this.maxMs;
  }

  /** Sum of the slowest n frame times (bucket centres for bucketed frames). */
  private slowestSum(n: number): number {
    let need = n;
    let sum = 0;
    const over = [...this.overflow].sort((a, b) => b - a);
    for (const v of over) {
      if (need === 0) return sum;
      sum += v;
      need--;
    }
    for (let i = N_BUCKETS - 1; i >= 0 && need > 0; i--) {
      const c = this.bins[i]!;
      if (c === 0) continue;
      const take = Math.min(c, need);
      const centre = Math.min((i + 0.5) * BUCKET_MS, this.maxMs);
      sum += take * centre;
      need -= take;
    }
    return sum;
  }

  stats(): HistogramStats {
    if (this.frames === 0) {
      return { frames: 0, sampleSec: 0, avgFps: 0, onePercentLowFps: 0, avgFrameMs: 0, p95FrameMs: 0, p99FrameMs: 0, maxFrameMs: 0, invalidSamples: this.invalidSamples };
    }
    const n = Math.max(1, Math.floor(this.frames * 0.01));
    const slow = this.slowestSum(n);
    return {
      frames: this.frames,
      sampleSec: this.sumMs / 1000,
      avgFps: (1000 * this.frames) / this.sumMs,
      onePercentLowFps: slow > 0 ? (1000 * n) / slow : 0,
      avgFrameMs: this.sumMs / this.frames,
      p95FrameMs: this.percentile(0.95),
      p99FrameMs: this.percentile(0.99),
      maxFrameMs: this.maxMs,
      invalidSamples: this.invalidSamples,
    };
  }
}
