import { ErrorMonitor, type ErrorEntry } from "./errorMonitor.ts";
import { ContextLossTracker, type Clock, type LossCounters, type LossDiagContext, type LossEvent } from "./contextLossTracker.ts";

/**
 * Page-session telemetry. All counters are cumulative for the page session and are never
 * reset (no reset API exists). Logs are bounded ring buffers that do not affect counters.
 */

export interface LifecycleCounters {
  engineInits: number;
  engineDisposals: number;
  duplicateBootAttempts: number;
  sceneInits: number;
  sceneDisposals: number;
  renderLoopStarts: number;
  renderLoopStops: number;
  backgroundPauses: number;
  foregroundResumes: number;
  redundantVisibilityEvents: number;
  pageHides: number;
  pageShows: number;
  pageShowsFromCache: number;
  resizes: number;
  rotations: number;
}

export interface ListenerRegistry {
  [key: string]: number;
}

const defaultClock: Clock = { now: () => performance.now(), epoch: () => Date.now() };

export class Telemetry {
  readonly log: ErrorMonitor;
  readonly ctx: ContextLossTracker;
  readonly lifecycle: LifecycleCounters = {
    engineInits: 0, engineDisposals: 0, duplicateBootAttempts: 0, sceneInits: 0, sceneDisposals: 0,
    renderLoopStarts: 0, renderLoopStops: 0, backgroundPauses: 0, foregroundResumes: 0,
    redundantVisibilityEvents: 0, pageHides: 0, pageShows: 0, pageShowsFromCache: 0, resizes: 0, rotations: 0,
  };
  /** Currently registered DOM listeners per "target:type" key (registration − removal). */
  readonly listeners: ListenerRegistry = {};
  readonly startedAt: number;
  lastRotationAt: number | null = null;
  lastResizeAt: number | null = null;
  lastVisibilityChangeAt: number | null = null;
  /** Supplied by the engine adapter so loss events capture live render state. */
  renderState: () => { renderWidth: number; renderHeight: number; activeRenderLoops: number } = () => ({ renderWidth: 0, renderHeight: 0, activeRenderLoops: 0 });
  /** Supplied by the page so loss events capture visibility/orientation. */
  pageState: () => { visibilityState: string; hidden: boolean; orientation: "landscape" | "portrait"; dpr: number } = () => ({ visibilityState: "visible", hidden: false, orientation: "landscape", dpr: 1 });

  constructor(readonly clock: Clock = defaultClock, logSize = 200) {
    this.startedAt = clock.now();
    this.log = new ErrorMonitor(logSize);
    this.ctx = new ContextLossTracker(clock, () => this.diag(), this.startedAt);
    this.ctx.onLost((e) => this.log.record("contextlost", `#${e.id} ${e.kind}${e.trigger ? ` (${e.trigger.source})` : ""} cause=${e.cause}`, clock.epoch()));
    this.ctx.onRestored((e) => this.log.record("contextrestored", `#${e.id} ${e.kind} restored in ${Math.round(e.restoreMs ?? 0)} ms`, clock.epoch()));
  }

  private ago(t: number | null): number | null {
    return t === null ? null : this.clock.now() - t;
  }

  diag(): LossDiagContext {
    const p = this.pageState();
    const r = this.renderState();
    return {
      visibilityState: p.visibilityState,
      hidden: p.hidden,
      orientation: p.orientation,
      lastRotationAgoMs: this.ago(this.lastRotationAt),
      lastResizeAgoMs: this.ago(this.lastResizeAt),
      lastVisibilityChangeAgoMs: this.ago(this.lastVisibilityChangeAt),
      renderWidth: r.renderWidth,
      renderHeight: r.renderHeight,
      dpr: p.dpr,
      engineInits: this.lifecycle.engineInits,
      sceneInits: this.lifecycle.sceneInits,
      activeRenderLoops: r.activeRenderLoops,
    };
  }

  /** addEventListener wrapper that tracks live registrations (to prove no duplicate listeners). */
  listen<K extends string>(target: EventTarget, targetName: string, type: K, handler: (ev: Event) => void, signal: AbortSignal): void {
    const key = `${targetName}:${type}`;
    target.addEventListener(type, handler, { signal });
    this.listeners[key] = (this.listeners[key] ?? 0) + 1;
    signal.addEventListener("abort", () => (this.listeners[key] = (this.listeners[key] ?? 1) - 1), { once: true });
  }

  /** Primary context-loss counting source: DOM events on the render canvas. */
  attachCanvas(canvas: HTMLCanvasElement, signal: AbortSignal): void {
    this.listen(canvas, "canvas", "webglcontextlost", () => this.ctx.domLost(), signal);
    this.listen(canvas, "canvas", "webglcontextrestored", () => this.ctx.domRestored(), signal);
  }

  attachWindow(win: Window, signal: AbortSignal): void {
    this.listen(win, "window", "error", (ev) => this.log.record("error", (ev as ErrorEvent).message || String((ev as ErrorEvent).error)), signal);
    this.listen(win, "window", "unhandledrejection", (ev) => this.log.record("unhandledrejection", String((ev as PromiseRejectionEvent).reason)), signal);
  }

  /** Records NaN/Infinity once per offending call. */
  checkFinite(label: string, ...values: number[]): boolean {
    return this.log.assertFinite(label, ...values);
  }

  noteResize(rotated: boolean): void {
    const now = this.clock.now();
    this.lifecycle.resizes++;
    this.lastResizeAt = now;
    if (rotated) {
      this.lifecycle.rotations++;
      this.lastRotationAt = now;
    }
  }

  noteVisibilityChange(): void {
    this.lastVisibilityChangeAt = this.clock.now();
  }

  totals(): { jsErrors: number; rejections: number; nonFinite: number } & LossCounters {
    return {
      jsErrors: this.log.count("error"),
      rejections: this.log.count("unhandledrejection"),
      nonFinite: this.log.count("nan"),
      ...this.ctx.counters,
    };
  }

  recentEntries(n: number): ErrorEntry[] {
    return this.log.entries.slice(-n);
  }

  lossEvents(): LossEvent[] {
    return this.ctx.exportEvents();
  }
}

export interface DiagnosticReportInput {
  build: { stage: string; commit: string; builtAt: string };
  generatedAtIso: string;
  uptimeSec: number;
  userAgent: string;
  device: Record<string, unknown>;
  caps: Record<string, unknown> | null;
  perf: unknown;
  /** Stage 1.1 Rendering Lab state / metrics (optional). */
  lab?: unknown;
  telemetry: Telemetry;
}

export const REPORT_HEADER = "BTA-DIAG v1";

/** Plain-text report for copy/paste from iPhone: readable summary + full JSON. */
export function buildDiagnosticReport(i: DiagnosticReportInput): string {
  const t = i.telemetry.totals();
  const l = i.telemetry.lifecycle;
  const data = {
    header: REPORT_HEADER,
    build: i.build,
    generatedAt: i.generatedAtIso,
    uptimeSec: Math.round(i.uptimeSec),
    userAgent: i.userAgent,
    device: i.device,
    caps: i.caps,
    totals: t,
    lifecycle: l,
    listeners: i.telemetry.listeners,
    perf: i.perf,
    lab: i.lab ?? null,
    contextLossEvents: i.telemetry.lossEvents(),
    recentLog: i.telemetry.recentEntries(30),
  };
  const fmt = (v: number | null) => (v === null ? "—" : `${Math.round(v)} ms`);
  const summary = [
    `${REPORT_HEADER} — 蒼穹之境 Beyond the Azure ${i.build.stage} ${i.build.commit.slice(0, 7)}`,
    `時間 ${i.generatedAtIso}  執行 ${Math.round(i.uptimeSec)} s`,
    `Context Lost 自然 ${t.naturalLost} / 測試 ${t.testLost}；恢復 自然 ${t.naturalRestored} / 測試 ${t.testRestored}；未恢復 ${t.unrecovered}；最近恢復 ${fmt(t.lastRecoveryMs)}；最長 ${fmt(t.maxRecoveryMs)}`,
    `JS Error ${t.jsErrors}  Rejection ${t.rejections}  NaN/Infinity ${t.nonFinite}`,
    `Engine 初始化 ${l.engineInits}  Scene 初始化 ${l.sceneInits}  Render Loop 啟動 ${l.renderLoopStarts} / 停止 ${l.renderLoopStops}`,
    `背景 ${l.backgroundPauses} / 前景 ${l.foregroundResumes}  旋轉 ${l.rotations}  Resize ${l.resizes}`,
  ];
  return `${summary.join("\n")}\n\n---JSON---\n${JSON.stringify(data, null, 2)}\n`;
}
