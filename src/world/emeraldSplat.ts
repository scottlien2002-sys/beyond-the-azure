/**
 * Stage 2.1 / 2.3 — terrain material weights for the Emerald Forest (engine-independent).
 * Four layers in one RGBA splat (sum = 1): R grass, G forest dirt (also dirt trails, stream banks,
 * forest floor under dense canopy), B rock (steep slopes, rocky knoll, stream bed), A stone road.
 * Edges are softened with noise so the road reads as worn slabs settling into the ground rather than
 * a sticker; trails get a ragged grass verge.
 */
import { makeNoise, smoothstep } from "../lab/groundLayout.ts";
/** west bridge-head approach (the road's bend onto the deck end) */
export const BRIDGE_APPROACH: readonly (readonly [number, number])[] = [[25.4, 1.2], [22.5, 2.5], [27.0, 4.3]];
import { MAP, MAIN_ROAD, MAIN_ROAD_HALF, TRAILS, TRAIL_HALF, STREAM, polyDistance, type TerrainQuery } from "./emeraldTerrain.ts";

export const SPLAT_RES = 1024; // 14.6 cm per texel over 150 m

export function splatWeights(q: TerrainQuery, x: number, z: number, seed: number = MAP.seed): [number, number, number, number] {
  const n1 = makeNoise(seed + 31), n2 = makeNoise(seed + 32);
  // Stage 3.2: the stone road bends onto the west bridge head (pad) — paved approach
  const road = Math.min(polyDistance(x, z, MAIN_ROAD).d, polyDistance(x, z, BRIDGE_APPROACH).d);
  const trail = Math.min(...TRAILS.map((t) => polyDistance(x, z, t).d));
  const stream = polyDistance(x, z, STREAM).d;
  const slope = q.slopeDeg(x, z);
  const jag = (n1(x * 0.9, z * 0.9) - 0.5) * 0.7;
  // continuous versions of the regionAt() fields (the discrete regions gave hard-edged lime
  // "camouflage" blobs where dense forest met open forest / clearings)
  const nf = makeNoise(seed + 21)(x / 26, z / 26);
  const rimD = (Math.abs(x) ** 6 + Math.abs(z) ** 6) ** (1 / 6) - (56 + 9 * makeNoise(seed + 23)(x / 14, z / 14));
  const rimW = smoothstep(-4, 3, rimD);
  const clearW = Math.max(1 - smoothstep(9, 15, Math.hypot(x + 30, z - 24)), 1 - smoothstep(0.28, 0.38, nf)) * (1 - rimW);
  const denseW = Math.max(smoothstep(0.5, 0.64, nf) * (1 - clearW), rimW);
  const openW = (1 - denseW) * (1 - clearW);
  const knollW = 1 - smoothstep(-2, 2, Math.hypot(x + 45, z + 5) - (7 + 5 * makeNoise(seed + 22)(x / 6, z / 6)));
  const nearPath = 1 - smoothstep(MAIN_ROAD_HALF + 2.5, MAIN_ROAD_HALF + 5, road);

  // stone road: worn edges, dirt creeping into the outer slabs
  const a = 1 - smoothstep(MAIN_ROAD_HALF - 0.25, MAIN_ROAD_HALF + 0.35, road + jag);
  // dirt: trails, road shoulders, stream banks, forest floor (soft density field), noise patches
  const floor = n2(x / 6, z / 6);
  let g = Math.max(
    1 - smoothstep(TRAIL_HALF - 0.1, TRAIL_HALF + 0.6, trail + jag * 0.8),
    (1 - smoothstep(MAIN_ROAD_HALF + 0.2, MAIN_ROAD_HALF + 1.4, road + jag)) * 0.85,
    (1 - smoothstep(3.5, 7.5, stream + jag * 3)) * 0.8,
    denseW * (1 - nearPath) * (0.5 + 0.4 * smoothstep(0.3, 0.7, floor)),
    openW * (1 - nearPath) * 0.4 * smoothstep(0.5, 0.85, n2(x / 7, z / 7)),
  );
  // rock: steep slopes, the rocky knoll, the stream bed
  // steep-slope rock comes in noisy outcrops (a uniform band read as a frame around the map)
  let b = Math.max(smoothstep(28, 40, slope + jag * 6 + (n1(x / 5 + 3, z / 5) - 0.5) * 16), knollW * (0.45 + 0.35 * n1(x / 3, z / 3)), 1 - smoothstep(1.8, 3.2, stream + jag));
  b = Math.min(1, b);
  g = Math.min(1, g) * (1 - a);
  b *= 1 - a;
  // grass fills the rest; on dirt / rock it survives as patches (noise)
  let r = Math.max(0, 1 - a - Math.max(g, b));
  r += (1 - a) * 0.25 * smoothstep(0.5, 0.8, n2(x / 3 + 7, z / 3)) * Math.max(g, b);
  const s = r + g + b + a;
  return [r / s, g / s, b / s, a / s];
}

/** RGBA8 splat over the whole map, row 0 = z −75 (v = 0), column 0 = x −75. */
export function buildSplat(q: TerrainQuery, res = SPLAT_RES, seed: number = MAP.seed): Uint8Array {
  const out = new Uint8Array(res * res * 4);
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++) {
      const x = -MAP.half + ((i + 0.5) / res) * MAP.size, z = -MAP.half + ((j + 0.5) / res) * MAP.size;
      const w = splatWeights(q, x, z, seed);
      const o = (j * res + i) * 4;
      // keep the byte sum at 255 so weights stay normalised after quantisation
      const b0 = Math.round(w[0] * 255), b1 = Math.round(w[1] * 255), b2 = Math.round(w[2] * 255);
      out[o] = b0;
      out[o + 1] = b1;
      out[o + 2] = b2;
      out[o + 3] = Math.max(0, 255 - b0 - b1 - b2);
    }
  return out;
}
