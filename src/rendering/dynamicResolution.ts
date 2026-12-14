/**
 * Stage 4-R1.2 — render scale and dynamic resolution (pure logic, no Babylon).
 *
 * Render scale is a factor on the 3D render resolution only, independent of the quality tier (materials, geometry,
 * shadows). 100 % = the tier's own resolution (medium on the reference iPhone: 1748×696). The HUD is DOM and is not
 * affected.
 */
export const RENDER_SCALE_STEPS = [1, 0.9, 0.85, 0.8, 0.75] as const;

export const DYNRES = {
  min: 0.75,
  max: 1,
  step: 0.05,
  /** below this (smoothed) for `downAfter` seconds → one step down */
  lowFps: 45,
  /** two steps at once when it is far below */
  veryLowFps: 34,
  /** at or above this for `upAfter` seconds → one step up (60 Hz displays cap at 60) */
  highFps: 57,
  downAfter: 1.0,
  upAfter: 4.0,
  /** seconds without any change after a change */
  cooldownDown: 1.5,
  cooldownUp: 4.0,
  /** a step up that has to be taken back within this time marks that level as too expensive … */
  regretWindow: 8,
  /** … for this long, doubling each time up to the cap */
  blockFirst: 20,
  blockMax: 160,
  /** frame-time smoothing constant (s) */
  smooth: 0.7,
  /** frames longer than this are hitches / the tab coming back, not load: ignored */
  ignoreMs: 250,
} as const;

export const clampScale = (s: number): number => Math.round(Math.min(DYNRES.max, Math.max(DYNRES.min, s)) * 100) / 100;

/** render size for a scale, rounded the way the engine does (floor, at least 1) */
export const scaledSize = (w100: number, h100: number, scale: number): [number, number] => [Math.max(1, Math.floor(w100 * scale)), Math.max(1, Math.floor(h100 * scale))];

/**
 * Hysteresis controller. Never changes more often than the cooldowns allow, so the canvas is not resized every
 * frame; a level that had to be abandoned right after it was tried is not tried again for a while.
 */
export class DynamicResolution {
  scale = 1;
  /** number of scale changes since reset, and how many of them were up / down */
  adjustments = 0;
  ups = 0;
  downs = 0;
  /** smoothed FPS the decisions use */
  fps = 60;
  private ema = 1000 / 60;
  private below = 0;
  private above = 0;
  private cool = 0;
  private time = 0;
  private lastUpAt = -1e9;
  private ceiling = 1;
  private ceilingUntil = 0;
  private block: number = DYNRES.blockFirst;
  private seeded = false;

  reset(scale = 1): void {
    this.scale = clampScale(scale);
    this.adjustments = this.ups = this.downs = 0;
    this.below = this.above = this.cool = 0;
    this.lastUpAt = -1e9;
    this.ceiling = 1;
    this.ceilingUntil = 0;
    this.block = DYNRES.blockFirst;
    this.seeded = false;
  }

  /** feed one frame; returns the new scale when it changes, otherwise null */
  update(dtMs: number): number | null {
    if (!(dtMs > 0) || dtMs > DYNRES.ignoreMs) {
      // a hitch says nothing about the steady load: start the observation again
      this.below = this.above = 0;
      return null;
    }
    const dt = dtMs / 1000;
    this.time += dt;
    if (!this.seeded) { this.ema = dtMs; this.seeded = true; }
    else this.ema += (dtMs - this.ema) * (1 - Math.exp(-dt / DYNRES.smooth));
    this.fps = 1000 / this.ema;
    this.cool = Math.max(0, this.cool - dt);
    if (this.fps < DYNRES.lowFps) { this.below += dt; this.above = 0; }
    else if (this.fps >= DYNRES.highFps) { this.above += dt; this.below = 0; }
    else this.below = this.above = 0;
    if (this.cool > 0) return null;
    if (this.below >= DYNRES.downAfter && this.scale > DYNRES.min) {
      const steps = this.fps < DYNRES.veryLowFps ? 2 : 1;
      if (this.time - this.lastUpAt < DYNRES.regretWindow) {
        // the last step up was too much: do not go back above this level for a while
        this.ceiling = clampScale(this.scale - DYNRES.step);
        this.ceilingUntil = this.time + this.block;
        this.block = Math.min(DYNRES.blockMax, this.block * 2);
      }
      this.scale = clampScale(this.scale - DYNRES.step * steps);
      this.cool = DYNRES.cooldownDown;
      this.below = this.above = 0;
      this.adjustments++; this.downs++;
      this.seeded = false; // the old frame times no longer describe the new resolution
      return this.scale;
    }
    if (this.above >= DYNRES.upAfter && this.scale < DYNRES.max) {
      const next = clampScale(this.scale + DYNRES.step);
      if (this.time < this.ceilingUntil && next > this.ceiling) { this.above = 0; return null; }
      this.scale = next;
      this.cool = DYNRES.cooldownUp;
      this.lastUpAt = this.time;
      this.below = this.above = 0;
      this.adjustments++; this.ups++;
      this.seeded = false;
      return this.scale;
    }
    return null;
  }
}

/** least-squares fit of frame time against pixel count: time = fixed + perMegapixel × MP */
export function fitPixelCost(samples: { megapixels: number; frameMs: number }[]): { fixedMs: number; perMegapixelMs: number; r2: number } | null {
  const n = samples.length;
  if (n < 2) return null;
  const mx = samples.reduce((a, s) => a + s.megapixels, 0) / n, my = samples.reduce((a, s) => a + s.frameMs, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const s of samples) { sxx += (s.megapixels - mx) ** 2; sxy += (s.megapixels - mx) * (s.frameMs - my); syy += (s.frameMs - my) ** 2; }
  if (sxx < 1e-12) return null;
  const b = sxy / sxx, a = my - b * mx;
  return { fixedMs: a, perMegapixelMs: b, r2: syy < 1e-12 ? 1 : (sxy * sxy) / (sxx * syy) };
}
