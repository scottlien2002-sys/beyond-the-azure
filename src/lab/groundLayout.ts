/** Stage 1.4 ground material test area layout (engine-independent; shared with the browser tests). */
export type GroundZoneId = "gSamples" | "gBlend" | "gRock" | "gPath" | "gField";

export const GROUND_ZONES: readonly { id: GroundZoneId; label: string; x: number; z: number }[] = [
  { id: "gSamples", label: "G1 地表材質樣本", x: -70, z: 60 },
  { id: "gBlend", label: "G2 草地↔泥土過渡", x: -35, z: 60 },
  { id: "gRock", label: "G3 岩石↔青苔", x: 0, z: 60 },
  { id: "gPath", label: "G4 古老石板道路", x: 35, z: 60 },
  { id: "gField", label: "G5 大面積／防重複", x: 75, z: 60 },
];

export const GROUND_CAMERAS: Record<GroundZoneId, { target: [number, number, number]; r: number; alpha: number; beta: number }> = {
  gSamples: { target: [-70, 0.2, 60], r: 17, alpha: -Math.PI / 2, beta: 0.95 },
  gBlend: { target: [-35, 0.2, 60], r: 13, alpha: -Math.PI / 2, beta: 1.0 },
  gRock: { target: [0, 0.6, 60], r: 10, alpha: -Math.PI / 2 + 0.3, beta: 1.15 },
  gPath: { target: [35, 0.2, 58], r: 12, alpha: -Math.PI / 2, beta: 1.2 },
  gField: { target: [75, 0.3, 50], r: 14, alpha: -Math.PI / 2, beta: 1.38 },
};

export type GroundSlot = "grass" | "dirt" | "rock" | "moss" | "path";
export const GROUND_SLOT_IDS: Record<GroundSlot, string> = { grass: "GRD-GRASS", dirt: "GRD-DIRT", rock: "GRD-ROCK", moss: "GRD-MOSS", path: "GRD-PATH" };
export const GROUND_SLOT_LABEL: Record<GroundSlot, string> = { grass: "自然草地", dirt: "森林泥土", rock: "自然岩石", moss: "青苔石材", path: "古老石板道路" };

/**
 * Linear albedo multipliers per slot (material parameter, not post-processing). Poly Haven has no
 * lush green grass scan: leafy_grass averages sRGB (151, 131, 89) — dry tan — while the concept
 * art's sunlit grass is about (110, 140, 55). The multiplier keeps the scan's detail and shifts
 * its hue; the result (~(115, 131, 59)) still needs the user's art review on iPhone.
 */
export const GROUND_SLOT_TINT: Record<GroundSlot, [number, number, number]> = {
  grass: [0.55, 1.0, 0.4],
  dirt: [1, 1, 1],
  rock: [1, 1, 1],
  moss: [1, 1, 1],
  path: [1, 1, 1],
};

/** UV repeats needed so one texture repeat covers its real-world size. */
export function uvRepeats(sizeM: [number, number], realM: [number, number]): [number, number] {
  return [sizeM[0] / Math.max(0.05, realM[0]), sizeM[1] / Math.max(0.05, realM[1])];
}

/** Deterministic value noise (0..1), for procedural masks. */
export function makeNoise(seed: number): (x: number, y: number) => number {
  const hash = (i: number, j: number) => {
    let h = (i * 374761393 + j * 668265263 + seed * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const n = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y);
    const fx = smooth(x - i), fy = smooth(y - j);
    const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  return (x, y) => {
    let v = 0, amp = 0.5, f = 1, tot = 0;
    for (let o = 0; o < 4; o++) {
      v += n(x * f, y * f) * amp;
      tot += amp;
      amp *= 0.5;
      f *= 2;
    }
    return v / tot;
  };
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Coverage masks (0..1 per texel, row-major, size×size), mesh-space u,v in 0..1.
 *  - blend: grass over dirt, a soft noisy diagonal boundary
 *  - pathEdge: 1 inside a wobbly path corridor, soft worn edges
 *  - pathWear: dirt worn into the path's centre line
 *  - variation: large-scale breakup layer for anti-tiling (0..0.75)
 *  - patches: sparse dirt patches in a grass field
 */
export function groundMask(kind: "blend" | "pathEdge" | "pathWear" | "variation" | "patches" | "grassAroundPath", size: number, seed = 1): Float32Array {
  const out = new Float32Array(size * size);
  const nz = makeNoise(seed);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size, v = (y + 0.5) / size;
      let a = 0;
      switch (kind) {
        case "blend": {
          const d = u + 0.35 * v - 0.68 + (nz(u * 5, v * 5) - 0.5) * 0.45;
          a = smoothstep(-0.07, 0.09, d);
          break;
        }
        case "pathEdge":
        case "grassAroundPath": {
          const centre = 0.5 + 0.06 * Math.sin(v * 6.5) + (nz(3, v * 4) - 0.5) * 0.06;
          const half = 0.16 + (nz(u * 18, v * 18) - 0.5) * 0.05;
          const d = Math.abs(u - centre);
          // path: solid inside, irregular worn edge; grass: absent near the path (a dirt verge), full further out
          a = kind === "pathEdge" ? 1 - smoothstep(half - 0.03, half + 0.02, d) : smoothstep(half + 0.03, half + 0.16, d + (nz(u * 7 + 11, v * 7) - 0.5) * 0.08);
          break;
        }
        case "pathWear": {
          const centre = 0.5 + 0.06 * Math.sin(v * 6.5) + (nz(3, v * 4) - 0.5) * 0.06;
          a = (1 - smoothstep(0.0, 0.1, Math.abs(u - centre))) * smoothstep(0.35, 0.75, nz(u * 22, v * 22)) * 0.85;
          break;
        }
        case "variation":
          a = smoothstep(0.35, 0.75, nz(u * 6 + 3, v * 6 + 7)) * 0.75;
          break;
        case "patches":
          a = smoothstep(0.62, 0.8, nz(u * 9 + 21, v * 9 + 5));
          break;
      }
      out[y * size + x] = a;
    }
  return out;
}
