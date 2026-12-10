/**
 * Stage 1.5 — area residency (the basic interface later map-region streaming builds on).
 *
 * An area owns meshes / materials / GPU textures that only need to exist while it is shown.
 * `request()` loads it at most once at a time (concurrent requests share one promise, so a
 * double tap cannot build an area twice), then pre-compiles its shaders before it is enabled
 * (no first-frame compile hitch). `release()` while a load is in flight is honoured when the load
 * finishes. Textures are deduplicated underneath by the reference-counted TextureCache, so two
 * areas using the same map share one GPU texture and it is freed with the last user.
 */
export type AreaState = "unloaded" | "loading" | "resident" | "failed";

export interface ResidentArea {
  readonly id: string;
  /** create meshes / materials / textures (disabled); must be safe to call after release() */
  load(): Promise<void>;
  /** dispose everything load() created */
  release(): void;
  /** meshes to pre-compile shaders for before the area is shown */
  meshesForPrewarm(): { material: unknown }[];
}

export interface AreaRecord {
  id: string;
  state: AreaState;
  loads: number;
  releases: number;
  sharedRequests: number;
  lastLoadMs: number | null;
  lastPrewarmMs: number | null;
  prewarmTimeouts: number;
  error: string | null;
}

/** Shader prewarm for one mesh; resolves when its material is ready for it. */
export type Prewarm = (mesh: { material: unknown }) => Promise<void>;

interface Slot {
  area: ResidentArea;
  rec: AreaRecord;
  promise: Promise<void> | null;
  releaseRequested: boolean;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<"timeout">((r) => {
    timer = setTimeout(() => r("timeout"), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

export class AreaResidency {
  private readonly slots = new Map<string, Slot>();

  constructor(
    private readonly prewarm: Prewarm | null,
    private readonly prewarmTimeoutMs = 20_000,
  ) {}

  register(area: ResidentArea): void {
    if (this.slots.has(area.id)) throw new Error(`area ${area.id} already registered`);
    this.slots.set(area.id, {
      area,
      rec: { id: area.id, state: "unloaded", loads: 0, releases: 0, sharedRequests: 0, lastLoadMs: null, lastPrewarmMs: null, prewarmTimeouts: 0, error: null },
      promise: null,
      releaseRequested: false,
    });
  }

  private slot(id: string): Slot {
    const s = this.slots.get(id);
    if (!s) throw new Error(`unknown area ${id}`);
    return s;
  }

  state(id: string): AreaState {
    return this.slot(id).rec.state;
  }

  loading(): boolean {
    for (const s of this.slots.values()) if (s.rec.state === "loading") return true;
    return false;
  }

  /** Make an area resident; resolves to true if it is resident afterwards (false if released meanwhile). */
  request(id: string): Promise<boolean> {
    const s = this.slot(id);
    s.releaseRequested = false;
    if (s.rec.state === "resident") return Promise.resolve(true);
    if (s.promise) {
      s.rec.sharedRequests++;
      return s.promise.then(() => s.rec.state === "resident");
    }
    s.rec.state = "loading";
    s.rec.error = null;
    const t0 = performance.now();
    s.promise = (async () => {
      try {
        await s.area.load();
        if (this.prewarm) {
          const p0 = performance.now();
          const r = await withTimeout(Promise.all(s.area.meshesForPrewarm().map((m) => this.prewarm!(m))), this.prewarmTimeoutMs);
          if (r === "timeout") s.rec.prewarmTimeouts++;
          s.rec.lastPrewarmMs = performance.now() - p0;
        }
        s.rec.loads++;
        s.rec.lastLoadMs = performance.now() - t0;
        if (s.releaseRequested) {
          s.area.release();
          s.rec.releases++;
          s.rec.state = "unloaded";
        } else {
          s.rec.state = "resident";
        }
      } catch (e) {
        s.rec.state = "failed";
        s.rec.error = String(e);
        try {
          s.area.release();
        } catch {
          /* partial build: release is best effort */
        }
        throw e;
      } finally {
        s.promise = null;
      }
    })();
    return s.promise.then(() => s.rec.state === "resident");
  }

  release(id: string): void {
    const s = this.slot(id);
    if (s.rec.state === "loading") {
      s.releaseRequested = true;
      return;
    }
    if (s.rec.state !== "resident") return;
    s.area.release();
    s.rec.releases++;
    s.rec.state = "unloaded";
  }

  /** Release every resident area not in `keep` (one-region-at-a-time streaming). */
  keepOnly(keep: readonly string[]): void {
    for (const id of this.slots.keys()) if (!keep.includes(id)) this.release(id);
  }

  info(): AreaRecord[] {
    return [...this.slots.values()].map((s) => ({ ...s.rec }));
  }
}
