/**
 * Event log (ring buffer) + per-kind cumulative totals.
 * Totals are monotonic for the page session: entries falling out of the ring buffer
 * never reduce a total, and there is no API to clear totals.
 */

export type ErrorKind = "error" | "unhandledrejection" | "contextlost" | "contextrestored" | "nan" | "info";

export interface ErrorEntry {
  kind: ErrorKind;
  message: string;
  timeMs: number;
}

export class ErrorMonitor {
  readonly entries: ErrorEntry[] = [];
  private readonly totals = new Map<ErrorKind, number>();
  private readonly listeners = new Set<(e: ErrorEntry) => void>();
  constructor(private readonly maxEntries = 200) {}

  record(kind: ErrorKind, message: string, timeMs = Date.now()): void {
    const entry = { kind, message, timeMs };
    this.totals.set(kind, (this.totals.get(kind) ?? 0) + 1);
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.shift();
    for (const l of this.listeners) l(entry);
  }

  /** Cumulative count for the page session (not limited by the ring buffer). */
  count(kind?: ErrorKind): number {
    if (kind) return this.totals.get(kind) ?? 0;
    let n = 0;
    for (const v of this.totals.values()) n += v;
    return n;
  }

  onEntry(fn: (e: ErrorEntry) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Records a "nan" entry when any value is not finite. Returns true if all finite. */
  assertFinite(label: string, ...values: number[]): boolean {
    for (const v of values) {
      if (!Number.isFinite(v)) {
        this.record("nan", `${label}: non-finite value ${String(v)}`);
        return false;
      }
    }
    return true;
  }

  attachWindow(win: Window, signal?: AbortSignal): void {
    const opts = signal ? { signal } : undefined;
    win.addEventListener("error", (ev) => this.record("error", ev.message || String(ev.error)), opts);
    win.addEventListener("unhandledrejection", (ev) => this.record("unhandledrejection", String(ev.reason)), opts);
  }
}
