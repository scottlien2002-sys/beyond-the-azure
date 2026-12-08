/**
 * WebGL context loss / restore tracking.
 *
 * - Primary counting source: DOM `webglcontextlost` / `webglcontextrestored` on the render canvas.
 * - Babylon's onContextLost/Restored observables are diagnostics only (never counted).
 * - One loss = one event with a unique id. While an event is open (not yet restored), further
 *   DOM "lost" callbacks are duplicates: they are tallied but do not create events.
 * - A DOM "restored" pairs with the open event; a "restored" with no open event is an orphan
 *   (tallied, never counted as a restore).
 * - "recovered" = first frame rendered after the paired restore; recovery time = lost → that frame.
 * - Classification: "test" only when a test request was armed by a known trigger (HUD button /
 *   automation) within `testWindowMs` before the loss; everything else is "natural".
 * - The browser does not expose why a GPU context was lost: cause is always "Unknown".
 */

export type LossKind = "natural" | "test";

export interface LossDiagContext {
  visibilityState: string;
  hidden: boolean;
  orientation: "landscape" | "portrait";
  lastRotationAgoMs: number | null;
  lastResizeAgoMs: number | null;
  lastVisibilityChangeAgoMs: number | null;
  renderWidth: number;
  renderHeight: number;
  dpr: number;
  engineInits: number;
  sceneInits: number;
  activeRenderLoops: number;
}

export interface LossEvent {
  id: number;
  kind: LossKind;
  trigger: { source: string; requestId: number; armedAgoMs: number } | null;
  cause: "Unknown";
  lostAtEpochMs: number;
  uptimeMs: number;
  diag: LossDiagContext;
  babylonLostSeen: boolean;
  restored: boolean;
  restoreMs: number | null;
  babylonRebuildMs: number | null;
  recovered: boolean;
  recoveryMs: number | null;
  duplicateLostCallbacks: number;
  duplicateRestoreCallbacks: number;
}

export interface LossCounters {
  naturalLost: number;
  testLost: number;
  naturalRestored: number;
  testRestored: number;
  naturalRecovered: number;
  testRecovered: number;
  unrecovered: number;
  lastRecoveryMs: number | null;
  maxRecoveryMs: number | null;
  duplicateLostCallbacks: number;
  orphanRestoreCallbacks: number;
  engineLostWithoutDom: number;
  expiredTestRequests: number;
}

export interface Clock {
  /** monotonic ms (performance.now) */
  now(): number;
  /** wall clock ms (Date.now) */
  epoch(): number;
}

export class ContextLossTracker {
  readonly events: LossEvent[] = [];
  private readonly maxEvents: number;
  private readonly testWindowMs: number;
  private open: LossEvent | null = null;
  private awaitingFrame: LossEvent | null = null;
  private restoredAt = 0;
  /** monotonic loss time per event (kept out of the exported data) */
  private readonly lostAt = new WeakMap<LossEvent, number>();
  private nextId = 1;
  private nextRequest = 1;
  private pendingTest: { source: string; requestId: number; at: number; windowMs: number } | null = null;
  private readonly c: LossCounters = {
    naturalLost: 0, testLost: 0, naturalRestored: 0, testRestored: 0, naturalRecovered: 0, testRecovered: 0,
    unrecovered: 0, lastRecoveryMs: null, maxRecoveryMs: null, duplicateLostCallbacks: 0,
    orphanRestoreCallbacks: 0, engineLostWithoutDom: 0, expiredTestRequests: 0,
  };
  private readonly listeners = { lost: new Set<(e: LossEvent) => void>(), restored: new Set<(e: LossEvent) => void>() };

  constructor(
    private readonly clock: Clock,
    private readonly diag: () => LossDiagContext,
    private readonly startedAt: number,
    opts: { testWindowMs?: number; maxEvents?: number } = {},
  ) {
    this.testWindowMs = opts.testWindowMs ?? 3000;
    this.maxEvents = opts.maxEvents ?? 50;
  }

  get counters(): LossCounters {
    return { ...this.c };
  }

  get hasOpenEvent(): boolean {
    return this.open !== null;
  }

  onLost(fn: (e: LossEvent) => void): void {
    this.listeners.lost.add(fn);
  }
  onRestored(fn: (e: LossEvent) => void): void {
    this.listeners.restored.add(fn);
  }

  /**
   * Call immediately before deliberately losing the context. Returns the request id.
   * `windowMs` (default: tracker setting, 3 s) bounds how long the request may wait for the
   * resulting DOM event. The code that itself calls WEBGL_lose_context.loseContext() may pass a
   * longer window (the event is queued as a task and can be delayed by long frames).
   */
  armTest(source: string, windowMs?: number): number {
    if (this.pendingTest) this.c.expiredTestRequests++;
    const requestId = this.nextRequest++;
    this.pendingTest = { source, requestId, at: this.clock.now(), windowMs: windowMs ?? this.testWindowMs };
    return requestId;
  }

  domLost(): LossEvent | null {
    if (this.open) {
      this.open.duplicateLostCallbacks++;
      this.c.duplicateLostCallbacks++;
      return null;
    }
    const now = this.clock.now();
    let trigger: LossEvent["trigger"] = null;
    if (this.pendingTest) {
      const age = now - this.pendingTest.at;
      if (age >= 0 && age <= this.pendingTest.windowMs) trigger = { source: this.pendingTest.source, requestId: this.pendingTest.requestId, armedAgoMs: age };
      else this.c.expiredTestRequests++;
      this.pendingTest = null;
    }
    const ev: LossEvent = {
      id: this.nextId++,
      kind: trigger ? "test" : "natural",
      trigger,
      cause: "Unknown",
      lostAtEpochMs: this.clock.epoch(),
      uptimeMs: now - this.startedAt,
      diag: this.diag(),
      babylonLostSeen: false,
      restored: false,
      restoreMs: null,
      babylonRebuildMs: null,
      recovered: false,
      recoveryMs: null,
      duplicateLostCallbacks: 0,
      duplicateRestoreCallbacks: 0,
    };
    this.lostAt.set(ev, now);
    if (ev.kind === "test") this.c.testLost++;
    else this.c.naturalLost++;
    this.c.unrecovered++;
    // an earlier event still waiting for its first frame is superseded by this new loss
    this.awaitingFrame = null;
    this.open = ev;
    this.events.push(ev);
    if (this.events.length > this.maxEvents) this.events.shift();
    for (const l of this.listeners.lost) l(ev);
    return ev;
  }

  domRestored(): LossEvent | null {
    const ev = this.open;
    if (!ev) {
      this.c.orphanRestoreCallbacks++;
      const last = this.events[this.events.length - 1];
      if (last) last.duplicateRestoreCallbacks++;
      return null;
    }
    const now = this.clock.now();
    ev.restored = true;
    ev.restoreMs = now - (this.lostAt.get(ev) ?? now);
    if (ev.kind === "test") this.c.testRestored++;
    else this.c.naturalRestored++;
    this.open = null;
    this.awaitingFrame = ev;
    this.restoredAt = now;
    for (const l of this.listeners.restored) l(ev);
    return ev;
  }

  /** Babylon onContextLostObservable — diagnostics only. */
  engineLost(): void {
    if (this.open) this.open.babylonLostSeen = true;
    else this.c.engineLostWithoutDom++;
  }

  /** Babylon onContextRestoredObservable (resources rebuilt) — diagnostics only. */
  engineRestored(): void {
    const ev = this.awaitingFrame ?? this.events[this.events.length - 1];
    if (ev && ev.restored && ev.babylonRebuildMs === null) ev.babylonRebuildMs = this.clock.now() - this.restoredAt;
  }

  /** Call after every rendered frame. Completes recovery of the last restored event. */
  frameRendered(): void {
    const ev = this.awaitingFrame;
    if (!ev) return;
    this.awaitingFrame = null;
    ev.recovered = true;
    ev.recoveryMs = this.clock.now() - (this.lostAt.get(ev) ?? this.clock.now());
    if (ev.kind === "test") this.c.testRecovered++;
    else this.c.naturalRecovered++;
    this.c.unrecovered--;
    this.c.lastRecoveryMs = ev.recoveryMs;
    this.c.maxRecoveryMs = Math.max(this.c.maxRecoveryMs ?? 0, ev.recoveryMs);
  }

  /** Plain-data copy of events (without internal fields) for reports. */
  exportEvents(): LossEvent[] {
    return this.events.map((e) => JSON.parse(JSON.stringify(e)) as LossEvent);
  }
}
