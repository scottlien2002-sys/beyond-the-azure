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
  currentFps: number;
  lastFrameMs: number;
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
  /** total rendered frames, including ones outside the window */
  totalFrames = 0;

  constructor(windowFrames = 3600) {
    this.window = new FrameTimeWindow(windowFrames);
  }

  /** Call once per frame with a monotonic timestamp in ms (performance.now()). */
  tick(nowMs: number): void {
    if (this.startedAt < 0) this.startedAt = nowMs;
    if (this.last >= 0) this.window.push(nowMs - this.last);
    this.totalFrames++;
    this.last = nowMs;
  }

  /** Call when rendering pauses (app in background) so the resume gap is not counted as a frame. */
  pause(): void {
    this.last = -1;
  }

  snapshot(nowMs: number): PerfSnapshot {
    const mem = (globalThis as { performance?: { memory?: { usedJSHeapSize?: number } } }).performance?.memory;
    return {
      ...this.window.stats(),
      currentFps: this.window.recentFps(30),
      lastFrameMs: this.window.lastFrameMs(),
      elapsedSec: this.startedAt < 0 ? 0 : (nowMs - this.startedAt) / 1000,
      counters: this.counters,
      memoryMB: mem?.usedJSHeapSize ? mem.usedJSHeapSize / 1048576 : null,
    };
  }
}
