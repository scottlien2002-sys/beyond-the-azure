import { FrameHistogram, type HistogramStats } from "../performance/frameHistogram.ts";

/**
 * Stable-foreground frame statistics split by lab setting (e.g. HDRI preset), so settings can be
 * compared on the same device. Fed only with frames that entered the B (stable) statistics.
 * The hitch right after switching (shader recompilation) is counted under the new setting.
 */
export class SegmentedStats {
  private readonly segs = new Map<string, FrameHistogram>();
  key = "";

  add(frameMs: number): void {
    if (!this.key) return;
    let h = this.segs.get(this.key);
    if (!h) this.segs.set(this.key, (h = new FrameHistogram()));
    h.add(frameMs);
  }

  reset(): void {
    this.segs.clear();
  }

  snapshot(): Record<string, HistogramStats> {
    const o: Record<string, HistogramStats> = {};
    for (const [k, h] of this.segs) o[k] = h.stats();
    return o;
  }
}
