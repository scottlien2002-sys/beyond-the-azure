import { FrameTimeWindow, type FrameStats } from "./perfStats.ts";

/** Engine-supplied counters. Filled by the Babylon adapter (src/core/engineBoot.ts). */
export interface RenderCounters {
  drawCalls: number;
  activeMeshes: number;
  activeIndices: number;
  textures: number;
  materials: number;
}

export interface PerfSnapshot extends FrameStats {
  elapsedSec: number;
  counters: RenderCounters | null;
  memoryMB: number | null;
}

/**
 * Frame-time monitor driven by requestAnimationFrame timestamps (or explicit ticks).
 * Engine-independent so it can be unit-tested and reused by headless checks.
 */
export class PerfMonitor {
  private readonly window: FrameTimeWindow;
  private last = -1;
  private startedAt = -1;
  counters: RenderCounters | null = null;

  constructor(windowFrames = 3600) {
    this.window = new FrameTimeWindow(windowFrames);
  }

  /** Call once per frame with a monotonic timestamp in ms (performance.now()). */
  tick(nowMs: number): void {
    if (this.startedAt < 0) this.startedAt = nowMs;
    if (this.last >= 0) this.window.push(nowMs - this.last);
    this.last = nowMs;
  }

  snapshot(nowMs: number): PerfSnapshot {
    const mem = (globalThis as { performance?: { memory?: { usedJSHeapSize?: number } } }).performance?.memory;
    return {
      ...this.window.stats(),
      elapsedSec: this.startedAt < 0 ? 0 : (nowMs - this.startedAt) / 1000,
      counters: this.counters,
      memoryMB: mem?.usedJSHeapSize ? mem.usedJSHeapSize / 1048576 : null,
    };
  }
}
