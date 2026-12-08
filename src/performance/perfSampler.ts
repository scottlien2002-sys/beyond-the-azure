import { FrameHistogram, type HistogramStats } from "./frameHistogram.ts";
import { FrameTimeWindow } from "./perfStats.ts";

/**
 * Two independent frame statistics (+ a separate post-restore warm-up record):
 *
 *  A. session  — every valid frame time since page load, including load, warm-up,
 *                post-restore and interaction hitches.
 *  B. stable   — foreground rendering only: starts after the scene is ready AND
 *                `warmupMs` of rendered time has passed; no samples while in the
 *                background or while the WebGL context is lost; after a context
 *                restore the next `recoveryWarmupMs` of rendered time goes to the
 *                separate `recovery` record. Normal foreground hitches are NOT excluded.
 *
 * Gaps (background / context loss) are never recorded as a frame: the first frame
 * after a pause only re-arms the timer.
 * Warm-up windows count rendered time (sum of frame times), so time spent in the
 * background does not consume warm-up.
 */

export type StableState = "loading" | "warmup" | "sampling" | "background" | "contextlost" | "recovery";

export interface PerfSamplerSnapshot {
  state: StableState;
  currentFps: number;
  lastFrameMs: number;
  totalFrames: number;
  session: HistogramStats;
  stable: HistogramStats;
  recovery: HistogramStats;
  recoveryWindows: number;
  resets: number;
  warmupRemainingMs: number;
  recoveryRemainingMs: number;
}

export interface PerfSamplerOptions {
  warmupMs?: number;
  recoveryWarmupMs?: number;
}

export class PerfSampler {
  readonly warmupMs: number;
  readonly recoveryWarmupMs: number;
  private session = new FrameHistogram();
  private stable = new FrameHistogram();
  private recovery = new FrameHistogram();
  private recent = new FrameTimeWindow(30);
  private last = -1;
  private loaded = false;
  private hidden = false;
  private lost = false;
  private warmupLeft: number;
  private recoveryLeft = 0;
  recoveryWindows = 0;
  resets = 0;
  totalFrames = 0;
  /** Called with each frame time that enters the stable (B) statistics. */
  onStableSample: ((frameMs: number) => void) | null = null;

  constructor(opts: PerfSamplerOptions = {}) {
    this.warmupMs = opts.warmupMs ?? 10_000;
    this.recoveryWarmupMs = opts.recoveryWarmupMs ?? 10_000;
    this.warmupLeft = this.warmupMs;
  }

  get state(): StableState {
    if (this.lost) return "contextlost";
    if (this.hidden) return "background";
    if (!this.loaded) return "loading";
    if (this.warmupLeft > 0) return "warmup";
    if (this.recoveryLeft > 0) return "recovery";
    return "sampling";
  }

  /** Scene finished loading (all materials/shaders ready). Warm-up starts now. */
  markLoaded(): void {
    this.loaded = true;
  }

  /** One rendered frame at monotonic time `nowMs`. */
  tick(nowMs: number): void {
    this.totalFrames++;
    if (this.last < 0 || this.hidden || this.lost) {
      this.last = this.hidden || this.lost ? -1 : nowMs;
      return;
    }
    const dt = nowMs - this.last;
    this.last = nowMs;
    if (!this.session.add(dt)) return;
    this.recent.push(dt);
    const s = this.state;
    if (s === "warmup") this.warmupLeft = Math.max(0, this.warmupLeft - dt);
    else if (s === "recovery") {
      this.recovery.add(dt);
      this.recoveryLeft = Math.max(0, this.recoveryLeft - dt);
    } else if (s === "sampling") {
      this.stable.add(dt);
      this.onStableSample?.(dt);
    }
  }

  setBackground(hidden: boolean): void {
    this.hidden = hidden;
    this.last = -1;
  }

  contextLost(): void {
    this.lost = true;
    this.last = -1;
  }

  contextRestored(): void {
    this.lost = false;
    this.last = -1;
    this.recoveryLeft = this.recoveryWarmupMs;
    this.recoveryWindows++;
  }

  /**
   * "重新開始效能取樣": clears A/B/recovery frame statistics only.
   * Error and context-loss counters live elsewhere and are not touched.
   * The engine is already warm, so the initial warm-up is not repeated;
   * an active post-restore window continues.
   */
  resetSampling(): void {
    this.session = new FrameHistogram();
    this.stable = new FrameHistogram();
    this.recovery = new FrameHistogram();
    this.recent = new FrameTimeWindow(30);
    this.last = -1;
    this.resets++;
  }

  snapshot(): PerfSamplerSnapshot {
    return {
      state: this.state,
      currentFps: this.recent.recentFps(30),
      lastFrameMs: this.recent.lastFrameMs(),
      totalFrames: this.totalFrames,
      session: this.session.stats(),
      stable: this.stable.stats(),
      recovery: this.recovery.stats(),
      recoveryWindows: this.recoveryWindows,
      resets: this.resets,
      warmupRemainingMs: this.loaded ? this.warmupLeft : this.warmupMs,
      recoveryRemainingMs: this.recoveryLeft,
    };
  }
}
