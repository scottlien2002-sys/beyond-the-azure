/** Collects unhandled errors, promise rejections, WebGL context loss and NaN/Infinity reports. */

export type ErrorKind = "error" | "unhandledrejection" | "contextlost" | "contextrestored" | "nan";

export interface ErrorEntry {
  kind: ErrorKind;
  message: string;
  timeMs: number;
}

export class ErrorMonitor {
  readonly entries: ErrorEntry[] = [];
  private readonly listeners = new Set<(e: ErrorEntry) => void>();
  constructor(private readonly maxEntries = 200) {}

  record(kind: ErrorKind, message: string, timeMs = Date.now()): void {
    const entry = { kind, message, timeMs };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.shift();
    for (const l of this.listeners) l(entry);
  }

  count(kind?: ErrorKind): number {
    return kind ? this.entries.filter((e) => e.kind === kind).length : this.entries.length;
  }

  onEntry(fn: (e: ErrorEntry) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Throws nothing; records a "nan" entry when any value is not finite. Returns true if all finite. */
  assertFinite(label: string, ...values: number[]): boolean {
    for (const v of values) {
      if (!Number.isFinite(v)) {
        this.record("nan", `${label}: non-finite value ${String(v)}`);
        return false;
      }
    }
    return true;
  }

  attachWindow(win: Window): void {
    win.addEventListener("error", (ev) => this.record("error", ev.message || String(ev.error)));
    win.addEventListener("unhandledrejection", (ev) => this.record("unhandledrejection", String(ev.reason)));
  }

  attachCanvas(canvas: HTMLCanvasElement): void {
    canvas.addEventListener("webglcontextlost", () => this.record("contextlost", "WebGL context lost"));
    canvas.addEventListener("webglcontextrestored", () => this.record("contextrestored", "WebGL context restored"));
  }
}
