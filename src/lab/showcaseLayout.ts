/**
 * Stage 1.6 — natural-environment showcase layout (engine-independent, unit-tested).
 * A small clearing that integrates the Stage 1.2–1.5 work: grass, forest dirt, rock, moss, an old
 * stone path, a little vegetation, warm sun and natural shadows. It is a rendering-framework
 * showcase, NOT the Stage 2 forest map (no gameplay, no map design, test-scale only).
 */
import { makeNoise, smoothstep } from "./groundLayout.ts";

export const SHOWCASE = { id: "showcase" as const, label: "S6 自然環境展示（Stage 1.6）", x: 0, z: 140, size: 64 };

export type ShowcaseView = "overview" | "path" | "rocks" | "low";
export const SHOWCASE_CAMERAS: Record<ShowcaseView, { target: [number, number, number]; r: number; alpha: number; beta: number; label: string }> = {
  overview: { target: [0, 0.6, 140], r: 22, alpha: -Math.PI / 2 + 0.35, beta: 1.2, label: "全景" },
  path: { target: [-3, 0.3, 134], r: 9, alpha: -Math.PI / 2 - 0.25, beta: 1.28, label: "石板路" },
  rocks: { target: [9, 0.8, 143], r: 8, alpha: -Math.PI / 2 + 0.6, beta: 1.15, label: "岩石與青苔" },
  low: { target: [0, 0.5, 132], r: 6, alpha: -Math.PI / 2 + 0.1, beta: 1.45, label: "低角度" },
};

export type ShowcaseZoneId = "showcase" | "showPath" | "showRocks" | "showLow";
export const SHOWCASE_ZONES: readonly { id: ShowcaseZoneId; label: string; view: ShowcaseView }[] = [
  { id: "showcase", label: "S6 自然環境展示：全景", view: "overview" },
  { id: "showPath", label: "S6 展示：石板路", view: "path" },
  { id: "showRocks", label: "S6 展示：岩石與青苔", view: "rocks" },
  { id: "showLow", label: "S6 展示：低角度", view: "low" },
];

/** Path centre line in clearing-local metres (x right, z forward), crossing the clearing. */
export const PATH_POINTS: readonly [number, number][] = [
  [-32, -20],
  [-18, -13],
  [-8, -10],
  [0, -4],
  [5, 4],
  [4, 13],
  [12, 22],
  [24, 32],
];
export const PATH_HALF_WIDTH = 1.25;

/** Distance from p to the path polyline (metres). */
export function pathDistance(x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < PATH_POINTS.length - 1; i++) {
    const [ax, az] = PATH_POINTS[i]!, [bx, bz] = PATH_POINTS[i + 1]!;
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)));
  }
  return best;
}

/** Rocks: [x, z, radius, seed] (clearing-local), all clear of the path. */
export const ROCKS: readonly [number, number, number, number][] = [
  [8.6, 2.4, 1.3, 3],
  [10.6, 4.6, 0.7, 7],
  [8, 6.4, 0.45, 11],
  [-12, 6, 1.0, 15],
  [-13.6, 4.2, 0.5, 19],
  [14, -9, 0.9, 23],
  [-4, 14, 0.6, 27],
  [-20, -4, 0.75, 31],
];

/** Bushes: [x, z, radius, seed]. */
export const BUSHES: readonly [number, number, number, number][] = [
  [12.2, 1.2, 1.2, 5],
  [-10, 8.2, 1.0, 9],
  [-15, -2, 1.4, 13],
  [16, -6, 1.1, 17],
  [-6, 16, 0.9, 21],
  [18, 12, 1.3, 25],
];

/**
 * Grass tufts scattered with a noise density, kept off the path stones, rocks and bushes.
 * Deterministic for a seed. Returns [x, z, scale, rotation].
 */
export function scatterTufts(count: number, seed = 1, half = SHOWCASE.size / 2 - 2): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  let s = seed * 9301 + 49297;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const nz = makeNoise(seed + 77);
  let guard = 0;
  while (out.length < count && guard++ < count * 40) {
    const x = (rnd() * 2 - 1) * half, z = (rnd() * 2 - 1) * half;
    if (pathDistance(x, z) < PATH_HALF_WIDTH + 0.6) continue;
    if (ROCKS.some(([rx, rz, r]) => Math.hypot(x - rx, z - rz) < r * 1.4)) continue;
    if (BUSHES.some(([bx, bz, r]) => Math.hypot(x - bx, z - bz) < r * 0.9)) continue;
    // clustered: accept with probability following low-frequency noise
    if (rnd() > smoothstep(0.35, 0.7, nz(x * 0.08, z * 0.08))) continue;
    out.push([x, z, 0.7 + rnd() * 0.6, rnd() * Math.PI]);
  }
  return out;
}

/**
 * Coverage masks over the clearing (u,v 0..1 ↔ local x,z −size/2..size/2):
 *  - stones: the path's stone surface (soft, irregular worn edge)
 *  - wear: dirt worn into the stones along the walking line
 *  - verge: dirt verge beside the path and trampled patches (grass removed)
 *  - variation: large-scale grass breakup layer (anti-tiling)
 *  - rockDirt: dirt ring under rocks (contact / erosion)
 */
export function showcaseMask(kind: "stones" | "wear" | "verge" | "variation" | "rockDirt", size: number, seed = 1): Float32Array {
  const out = new Float32Array(size * size);
  const nz = makeNoise(seed);
  const S = SHOWCASE.size;
  for (let y = 0; y < size; y++)
    for (let xi = 0; xi < size; xi++) {
      const u = (xi + 0.5) / size, v = (y + 0.5) / size;
      const x = (u - 0.5) * S, z = (v - 0.5) * S;
      let a = 0;
      switch (kind) {
        case "stones": {
          const d = pathDistance(x, z) + (nz(x * 0.6, z * 0.6) - 0.5) * 0.9;
          a = 1 - smoothstep(PATH_HALF_WIDTH - 0.35, PATH_HALF_WIDTH + 0.15, d);
          break;
        }
        case "wear": {
          const d = pathDistance(x, z) + (nz(x * 1.3 + 9, z * 1.3) - 0.5) * 0.5;
          a = (1 - smoothstep(0.1, 0.7, d)) * smoothstep(0.35, 0.65, nz(x * 0.35, z * 0.35)) * 0.85;
          break;
        }
        case "verge": {
          const d = pathDistance(x, z);
          const edge = 1 - smoothstep(PATH_HALF_WIDTH + 0.1, PATH_HALF_WIDTH + 1.3 + nz(x * 0.4, z * 0.4) * 1.2, d);
          const patches = smoothstep(0.66, 0.78, nz(x * 0.12 + 40, z * 0.12));
          a = Math.max(edge, patches) * (0.75 + 0.25 * nz(x * 2, z * 2));
          break;
        }
        case "variation":
          a = smoothstep(0.42, 0.62, nz(x * 0.05 + 3, z * 0.05)) * 0.7;
          break;
        case "rockDirt": {
          let m = 0;
          for (const [rx, rz, r] of ROCKS) m = Math.max(m, 1 - smoothstep(r * 1.05, r * 1.7 + nz(x, z) * 0.5, Math.hypot(x - rx, z - rz)));
          a = m * 0.9;
          break;
        }
      }
      out[y * size + xi] = Math.max(0, Math.min(1, a));
    }
  return out;
}

/** Camera tour for the self-test (one orbit + dolly), sampled by t ∈ [0, 1]. */
export function tourAt(t: number): { alpha: number; beta: number; radius: number; target: [number, number, number] } {
  const c = SHOWCASE_CAMERAS.overview;
  const k = ((t % 1) + 1) % 1;
  return {
    alpha: c.alpha + k * Math.PI * 2,
    beta: 1.15 + 0.15 * Math.sin(k * Math.PI * 4),
    radius: 14 + 9 * (0.5 + 0.5 * Math.cos(k * Math.PI * 2)),
    target: [SHOWCASE.x + 4 * Math.sin(k * Math.PI * 2), 0.6, SHOWCASE.z + 4 * Math.cos(k * Math.PI * 2)],
  };
}
