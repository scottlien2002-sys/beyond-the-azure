/**
 * Stage 2.4 — distant landscape around the Emerald Forest (engine-independent).
 * A radial terrain ring from the map edge (≈75 m) to 3 km: forested foothills that continue the
 * map rim, then layered mountain ranges with snow caps (higher to the north-east, where the castle
 * and the great waterfall will stand in Stage 3 — their bearing keeps a lower saddle as a sight
 * line). Seen from anywhere inside the map in any direction (360°), not a backdrop for one view.
 * Colours are albedo (linear) per vertex; aerial perspective comes from the scene fog.
 */
import { makeNoise, smoothstep } from "../lab/groundLayout.ts";
import { MAP, baseHeight, LANDMARKS } from "./emeraldTerrain.ts";

export const LANDSCAPE = { outer: 3000, rings: 56, segments: 160 } as const;

/**
 * Vertex position of ring k at angle θ: ring 0 lies exactly on the square map edge (±75 m, so the
 * ring meets the playable terrain without overlap), outer rings become circular.
 */
export function ringPoint(k: number, theta: number): [number, number] {
  const c = Math.cos(theta), s = Math.sin(theta);
  const edge = MAP.half / Math.max(Math.abs(c), Math.abs(s));
  const t = k / LANDSCAPE.rings;
  const r = edge + (LANDSCAPE.outer - edge) * Math.pow(t, 2.2);
  return [s * r, c * r];
}

/** Height of the distant landscape at a world position (metres). */
export function landscapeHeight(x: number, z: number, seed: number = MAP.seed, edgeHeight?: (x: number, z: number) => number): number {
  const r = Math.hypot(x, z);
  // the near band rises gently above the map rim (forested slopes closing the valley)
  const bearing = (Math.atan2(x, z) * 180) / Math.PI; // 0 = north, 90 = east
  const n1 = makeNoise(seed + 61), n2 = makeNoise(seed + 62), n3 = makeNoise(seed + 63);
  // foothills: forested rolling hills 10–45 m
  const hills = 8 + 30 * n1(x / 260, z / 260) + 10 * n2(x / 90, z / 90);
  // mountain ranges: ridged noise, rising beyond ~900 m
  const ridge = (v: number) => 1 - Math.abs(2 * v - 1);
  const m = ridge(n1(x / 700 + 11, z / 700 + 11)) * 0.65 + ridge(n2(x / 320 + 5, z / 320 + 5)) * 0.35;
  // ranges sit low on the horizon (≈ 3–9° from the forest floor): 1.2–3 km away, 100–330 m tall,
  // the north-east massif up to ≈ 480 m with snow; the first version (600–1200 m at 1.5 km) rose
  // 30° and read as a grey wall in the renders
  const range = smoothstep(1100, 2400, r) * (95 + 190 * m + 45 * n3(x / 120, z / 120));
  // north-east is the higher massif (behind the future castle); keep a saddle at the castle bearing
  const ne = Math.cos(((bearing - LANDMARKS.castleBearingDeg) * Math.PI) / 180);
  const massif = 1 + 0.75 * Math.max(0, ne) ** 2;
  const saddle = 1 - 0.35 * Math.exp(-(((bearing - LANDMARKS.castleBearingDeg) / 7) ** 2)) * smoothstep(900, 1600, r) * (1 - smoothstep(2200, 3000, r));
  let h = hills + range * massif * saddle;
  // blend into the map rim so there is no seam at the edge (runtime passes the true edge height)
  const outside = Math.max(Math.abs(x), Math.abs(z)) - MAP.half;
  const edgeBlend = 1 - smoothstep(0, 70, outside);
  if (edgeBlend > 0) {
    const cx = Math.max(-MAP.half, Math.min(MAP.half, x)), cz = Math.max(-MAP.half, Math.min(MAP.half, z));
    h = h * (1 - edgeBlend) + (edgeHeight?.(cx, cz) ?? baseHeight(cx, cz, seed)) * edgeBlend;
  }
  return h;
}

/** Linear albedo for a landscape vertex: forest canopy, rock on steep / high ground, snow caps. */
export function landscapeColor(x: number, z: number, h: number, slopeDeg: number, seed: number = MAP.seed): [number, number, number] {
  const n = makeNoise(seed + 64)(x / 40, z / 40);
  const forest: [number, number, number] = [0.035 + 0.02 * n, 0.07 + 0.03 * n, 0.03 + 0.01 * n];
  const meadow: [number, number, number] = [0.09, 0.12, 0.05];
  const rock: [number, number, number] = [0.16, 0.15, 0.14];
  const snow: [number, number, number] = [0.82, 0.84, 0.88];
  const treeLine = 230 + 40 * n;
  const snowLine = 330 + 50 * n;
  let c = forest;
  const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  c = mix(c, meadow, smoothstep(0.62, 0.8, n) * (1 - smoothstep(150, 230, h)));
  c = mix(c, rock, Math.max(smoothstep(treeLine - 60, treeLine + 60, h), smoothstep(32, 45, slopeDeg)));
  c = mix(c, snow, smoothstep(snowLine - 40, snowLine + 60, h) * (1 - smoothstep(48, 62, slopeDeg)));
  return c;
}
