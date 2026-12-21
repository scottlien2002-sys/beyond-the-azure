/**
 * Stage 5.4 — 翡翠樹靈 (emerald treant): original procedural model and animation (pure; no Babylon). A walking tree:
 * root base, trunk with a glowing core, crowned head, two branch arms. Same scheme as the wolf: rigid parts, one
 * CPU-skinned mesh. No bought, generated or licensed asset is involved.
 */
import { MeshKit, type RGB } from "../world/meshKit.ts";
import { clamp, lerp, qAxis, qMul, qRot, type Q, type V3 } from "../character/mathx.ts";
import type { WolfGeometry, PartXf, WolfAnimInput } from "./wolfModel.ts";

export const TREANT_PARTS = ["base", "trunk", "head", "lU", "lL", "rU", "rL"] as const;
type Part = (typeof TREANT_PARTS)[number];
const P = Object.fromEntries(TREANT_PARTS.map((n, i) => [n, i])) as Record<Part, number>;

const BARK: RGB = [0.2, 0.13, 0.08], BARK_DARK: RGB = [0.11, 0.075, 0.05], MOSS: RGB = [0.14, 0.26, 0.1], LEAF: RGB = [0.1, 0.34, 0.14], LEAF_LIGHT: RGB = [0.22, 0.5, 0.2];
const CORE: RGB = [0.45, 1, 0.55], EYE: RGB = [0.7, 1, 0.5];
const UP = 0.62, LO = 0.6;

function twig(k: MeshKit, base: V3, dir: V3, len: number, r: number, col: RGB): void {
  k.cylinder(base, [base[0] + dir[0] * len, base[1] + dir[1] * len, base[2] + dir[2] * len], r, r * 0.25, 5, col, false);
}

export function buildTreantGeometry(): WolfGeometry {
  const kits = TREANT_PARTS.map(() => new MeshKit(1));
  const K = (n: Part): MeshKit => kits[P[n]]!;
  // base: flared root stump on the ground and roots crawling out
  K("base").cylinder([0, 0, 0], [0, 0.55, 0], 0.6, 0.4, 10, BARK_DARK);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3, c = Math.cos(a), s = Math.sin(a);
    K("base").cylinder([c * 0.42, 0.22, s * 0.42], [c * 0.95, 0.04, s * 0.95], 0.13, 0.05, 6, BARK_DARK, false);
    K("base").cylinder([c * 0.95, 0.04, s * 0.95], [c * 1.25, 0.0, s * 1.25 + 0.08], 0.05, 0.01, 5, BARK, false);
  }
  // trunk: origin at the top of the base; leans a little forward, core in the chest, moss on the shoulders
  K("trunk").cylinder([0, -0.05, 0], [0, 0.6, 0.03], 0.4, 0.34, 10, BARK);
  K("trunk").cylinder([0, 0.6, 0.03], [0, 1.15, 0], 0.34, 0.42, 10, BARK);
  K("trunk").cylinder([0, 0.52, 0.24], [0, 0.52, 0.37], 0.17, 0.1, 8, BARK_DARK);
  K("trunk").cylinder([0, 0.52, 0.33], [0, 0.52, 0.4], 0.1, 0.06, 8, CORE);
  K("trunk").cylinder([0, 1.1, -0.02], [0, 1.24, -0.02], 0.46, 0.36, 9, MOSS, false);
  for (const s of [-1, 1]) twig(K("trunk"), [s * 0.3, 0.3, -0.15], [s * 0.7, 0.5, -0.5], 0.45, 0.05, BARK_DARK);
  // head: origin at the neck; long wooden face, glowing eyes, leaf crown, antler branches
  K("head").cylinder([0, 0, 0.02], [0, 0.42, 0.06], 0.25, 0.2, 9, BARK);
  K("head").cylinder([0, 0.0, 0.18], [0, -0.22, 0.2], 0.1, 0.03, 6, MOSS, false);
  for (const s of [-1, 1]) {
    K("head").cylinder([s * 0.1, 0.24, 0.2], [s * 0.11, 0.24, 0.25], 0.04, 0.03, 6, EYE);
    twig(K("head"), [s * 0.16, 0.36, -0.02], [s * 0.75, 0.6, -0.2], 0.55, 0.05, BARK_DARK);
    twig(K("head"), [s * 0.4, 0.62, -0.1], [s * 0.2, 0.95, 0.2], 0.3, 0.03, BARK_DARK);
  }
  K("head").cylinder([0, 0.47, -0.04], [0, 0.8, -0.04], 0.55, 0.5, 9, LEAF);
  K("head").cylinder([0, 0.7, -0.04], [0, 1.15, 0], 0.5, 0.26, 8, LEAF_LIGHT);
  K("head").cylinder([0, 1.1, 0], [0, 1.42, 0.02], 0.27, 0.02, 7, LEAF);
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; K("head").cylinder([Math.cos(a + 0.6) * 0.45, 0.62, Math.sin(a + 0.6) * 0.45 - 0.06], [Math.cos(a + 0.6) * 0.74, 0.5, Math.sin(a + 0.6) * 0.74 - 0.06], 0.18, 0.03, 6, i % 2 ? LEAF_LIGHT : LEAF, false); }
  // arms: origin at the joint, hanging −Y; forearm ends in twig fingers
  for (const side of ["l", "r"] as const) {
    K(`${side}U`).cylinder([0, 0.06, 0], [0, -UP, 0], 0.14, 0.1, 7, BARK);
    K(`${side}U`).cylinder([0, 0.1, 0], [0, -0.1, 0], 0.19, 0.15, 7, MOSS, false);
    K(`${side}L`).cylinder([0, 0, 0], [0, -LO, 0], 0.1, 0.075, 7, BARK_DARK);
    for (let f = 0; f < 3; f++) twig(K(`${side}L`), [(f - 1) * 0.045, -LO, 0], [(f - 1) * 0.35, -0.9, 0.25], 0.22, 0.03, BARK);
    twig(K(`${side}L`), [0, -0.3, -0.06], [0, 0.3, -1], 0.2, 0.03, LEAF);
  }
  let n = 0, tris = 0;
  for (const k of kits) { n += k.vertexCount; tris += k.triangles; }
  const local = new Float32Array(n * 3), localN = new Float32Array(n * 3), part = new Uint8Array(n), colors = new Float32Array(n * 4);
  const indices: number[] = [];
  let o = 0;
  kits.forEach((k, pi) => {
    local.set(k.positions, o * 3); localN.set(k.normals, o * 3); colors.set(k.colors, o * 4);
    part.fill(pi, o, o + k.vertexCount);
    for (const ix of k.indices) indices.push(ix + o);
    o += k.vertexCount;
  });
  return { local, localN, part, colors, indices, vertexCount: n, triangles: tris };
}

const rx = (a: number): Q => qAxis([1, 0, 0], a);
const ry = (a: number): Q => qAxis([0, 1, 0], a);
const rz = (a: number): Q => qAxis([0, 0, 1], a);

/** the pose for a state. `dur`: cast time / snare delay / recover / stagger length. */
export function treantPose(a: WolfAnimInput): PartXf[] {
  const k = a.dur > 0 ? clamp(a.t / a.dur, 0, 1) : 0;
  const tt = a.time + a.seed * 5.1;
  // trunk lean (+ = forward), sway, twist; arms: shoulder pitch (0 = hanging, −π = straight up, forward through −π/2),
  // spread (out to the side), elbow bend
  let lean = 0.06 + Math.sin(tt * 0.9) * 0.025, sway = Math.sin(tt * 0.7) * 0.03, twist = 0, bob = 0, headPitch = 0.05, headYaw = Math.sin(tt * 0.5) * 0.15;
  let armL = -0.15 + Math.sin(tt * 0.8) * 0.05, armR = -0.15 + Math.sin(tt * 0.8 + 1) * 0.05, spread = 0.28, elbow = 0.35, fall = 0, sink = 0;
  if (a.speed > 0.1 && a.phase !== "Dead") {
    // drags itself along on its roots: rocks from side to side
    const ph = (a.travel / 0.9) * Math.PI * 2;
    sway += Math.sin(ph) * 0.09; bob = Math.abs(Math.sin(ph)) * 0.04; lean += 0.08; twist = Math.sin(ph) * 0.12;
    armL += Math.sin(ph) * 0.25; armR -= Math.sin(ph) * 0.25;
  }
  switch (a.phase) {
    case "Alert": lean = -0.08; headPitch = -0.2; spread = 0.6; armL = armR = -0.5; headYaw = 0; break;
    case "Cast": {
      // both arms come up and together in front of the open core, pull back, then throw forward at the end
      const g = Math.min(1, k / 0.7), th = k > 0.86 ? (k - 0.86) / 0.14 : 0;
      armL = armR = lerp(-0.2, -2.0, g * g * (3 - 2 * g)) + th * 0.75;
      spread = lerp(0.28, -0.12, g); elbow = lerp(0.35, 1.15, g) - th * 0.9;
      lean = lerp(0.06, -0.2, g) + th * 0.38; headPitch = -0.15 * g; headYaw = 0;
      break;
    }
    case "Snare": {
      // lifts both arms high, then drives them into the ground
      const up = Math.min(1, k / 0.65), down = k > 0.8 ? (k - 0.8) / 0.2 : 0;
      armL = armR = lerp(-0.2, -2.9, up * up * (3 - 2 * up)) + down * 2.1;
      spread = 0.35; elbow = 0.25; lean = lerp(0.06, -0.22, up) + down * 0.62; headPitch = down * 0.3; headYaw = 0;
      break;
    }
    case "Recover": { const c = 1 - k; lean = 0.06 + 0.3 * c * c; armL = armR = -0.15 - 0.6 * c; elbow = 0.35 + 0.3 * c; break; }
    case "Stagger": { const c = Math.sin(Math.PI * Math.min(1, k * 1.1)); lean = -0.34 * c; sway = 0.12 * c; armL = -1.4 * c; armR = -0.9 * c; spread = 0.28 + 0.7 * c; headPitch = -0.3 * c; break; }
    case "Dead": {
      const c = Math.min(1, a.t / 1.0), e = c * c;
      fall = 1.45 * e; armL = armR = -0.6 * e; spread = 0.28 + 0.8 * e; headPitch = -0.3 * e;
      if (a.deadFor > 3.4) sink = Math.min(1.2, (a.deadFor - 3.4) * 0.6);
      break;
    }
    default: break;
  }
  const at = (base: V3, q: Q, off: V3): V3 => { const r = qRot(q, off); return [base[0] + r[0], base[1] + r[1], base[2] + r[2]]; };
  // toppling backwards pivots at the back edge of the root base
  const baseQ = rx(-fall);
  const baseP = at([0, -sink, -0.45], baseQ, [0, 0, 0.45]);
  const trunkQ = qMul(baseQ, qMul(ry(twist), qMul(rz(sway), rx(lean))));
  const trunkP = at(baseP, baseQ, [0, 0.52 + bob, 0]);
  const headQ = qMul(trunkQ, qMul(ry(headYaw), rx(headPitch - lean * 0.6)));
  const pose: PartXf[] = TREANT_PARTS.map(() => ({ p: [0, 0, 0] as V3, q: baseQ, s: 1 }));
  pose[P.base] = { p: baseP, q: baseQ, s: 1 };
  pose[P.trunk] = { p: trunkP, q: trunkQ, s: 1 };
  pose[P.head] = { p: at(trunkP, trunkQ, [0, 1.2, 0.02]), q: headQ, s: 1 };
  ([["lU", "lL", 1, armL], ["rU", "rL", -1, armR]] as const).forEach(([u, l, side, pitch]) => {
    const qU = qMul(trunkQ, qMul(rz(side * spread), rx(pitch)));
    const pU = at(trunkP, trunkQ, [side * 0.47, 1.02, 0.02]);
    pose[P[u]] = { p: pU, q: qU, s: 1 };
    pose[P[l]] = { p: at(pU, qU, [0, -UP, 0]), q: qMul(qU, rx(-elbow)), s: 1 };
  });
  return pose;
}
