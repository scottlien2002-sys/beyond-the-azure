/**
 * Stage 5 — 荊棘魔狼 (thorn wolf): original procedural model and animation (pure; no Babylon).
 * The body is built from rigid parts (hind body, chest, neck, head, jaw, four two-segment legs, tail, thorn crest);
 * every vertex belongs to one part. A pose gives each part a position / rotation / scale in the wolf's own frame
 * (+Z forward, +Y up, ground at y = 0); the view transforms the vertices on the CPU into one mesh (one draw call).
 * No bought, generated or licensed asset is involved.
 */
import { MeshKit, type RGB } from "../world/meshKit.ts";
import { clamp, lerp, qAxis, qMul, qNlerp, qRot, type Q, type V3 } from "../character/mathx.ts";
import type { EnemyPhase } from "./battleCore.ts";

export const WOLF_PARTS = ["hind", "chest", "neck", "head", "jaw", "flU", "flL", "frU", "frL", "hlU", "hlL", "hrU", "hrL", "tail1", "tail2", "crest"] as const;
export type WolfPart = (typeof WOLF_PARTS)[number];
const P = Object.fromEntries(WOLF_PARTS.map((n, i) => [n, i])) as Record<WolfPart, number>;

// (Stage 5.1: fur darkened — in the game's lighting the first values read as pale grey)
const FUR: RGB = [0.1, 0.125, 0.11], FUR_DARK: RGB = [0.055, 0.07, 0.062], BELLY: RGB = [0.2, 0.2, 0.17], THORN: RGB = [0.3, 0.16, 0.09], THORN_TIP: RGB = [0.75, 0.16, 0.1];
const EYE: RGB = [1, 0.35, 0.1], TOOTH: RGB = [0.85, 0.82, 0.7], NOSE: RGB = [0.04, 0.04, 0.04], MOSS: RGB = [0.13, 0.24, 0.1];

export const WOLF = {
  /** hip / shoulder joints in the hind / chest frames, leg segment lengths */
  hipY: 0.74, shoulderY: 0.8, upper: 0.4, lower: 0.42,
  hindZ: -0.42, chestZ: 0.36, halfTrack: 0.17,
  stride: { walk: 0.95, run: 2.3 },
} as const;

export interface WolfGeometry {
  /** local positions / normals per vertex (in the part's frame), part index per vertex */
  local: Float32Array; localN: Float32Array; part: Uint8Array;
  colors: Float32Array; indices: number[]; vertexCount: number; triangles: number;
}

function spike(k: MeshKit, base: V3, dir: V3, len: number, r: number): void {
  const tip: V3 = [base[0] + dir[0] * len, base[1] + dir[1] * len, base[2] + dir[2] * len];
  const mid: V3 = [base[0] + dir[0] * len * 0.55, base[1] + dir[1] * len * 0.55, base[2] + dir[2] * len * 0.55];
  k.cylinder(base, mid, r, r * 0.55, 5, THORN, false);
  k.cylinder(mid, tip, r * 0.55, 0, 5, THORN_TIP, false);
}

/** the wolf's parts, each in its own frame (origin at the part's joint) */
export function buildWolfGeometry(): WolfGeometry {
  const kits: MeshKit[] = WOLF_PARTS.map(() => new MeshKit(1));
  const K = (n: WolfPart): MeshKit => kits[P[n]]!;
  // hind body: origin at the pelvis centre, runs forward to the waist
  K("hind").cylinder([0, 0.02, -0.2], [0, 0, 0.3], 0.2, 0.235, 10, FUR);
  K("hind").cylinder([0, 0.0, -0.34], [0, 0.02, -0.2], 0.13, 0.2, 10, FUR_DARK);
  K("hind").cylinder([0, -0.09, -0.12], [0, -0.1, 0.28], 0.13, 0.15, 8, BELLY, false);
  // chest: origin at the waist, deep rib cage and shoulders
  K("chest").cylinder([0, 0, -0.08], [0, 0.03, 0.3], 0.235, 0.3, 10, FUR);
  K("chest").cylinder([0, 0.03, 0.3], [0, 0.08, 0.52], 0.3, 0.2, 10, FUR);
  K("chest").cylinder([0, -0.13, 0.0], [0, -0.12, 0.42], 0.16, 0.17, 8, BELLY, false);
  // ruff of moss-green fur over the shoulders
  K("chest").cylinder([0, 0.16, 0.12], [0, 0.2, 0.44], 0.2, 0.16, 8, MOSS, false);
  // neck: origin at its base
  K("neck").cylinder([0, 0, 0], [0, 0.14, 0.3], 0.19, 0.14, 9, FUR);
  K("neck").cylinder([0, 0.1, 0.02], [0, 0.2, 0.24], 0.13, 0.1, 7, MOSS, false);
  // head: origin where it joins the neck; skull, muzzle, ears, brow, eyes
  K("head").cylinder([0, 0.0, -0.04], [0, 0.0, 0.17], 0.14, 0.125, 9, FUR);
  K("head").cylinder([0, -0.02, 0.17], [0, -0.035, 0.4], 0.085, 0.05, 8, FUR_DARK);
  K("head").cylinder([0, -0.03, 0.4], [0, -0.03, 0.425], 0.04, 0.03, 6, NOSE);
  for (const s of [-1, 1]) {
    // ears (swept back), glowing eyes, brow thorns, upper fangs
    K("head").tri([s * 0.05, 0.1, 0.02], [s * 0.13, 0.1, -0.02], [s * 0.11, 0.26, -0.06], FUR_DARK);
    K("head").tri([s * 0.13, 0.1, -0.02], [s * 0.05, 0.1, 0.02], [s * 0.11, 0.26, -0.06], FUR_DARK);
    K("head").cylinder([s * 0.085, 0.045, 0.13], [s * 0.1, 0.05, 0.16], 0.022, 0.016, 6, EYE);
    spike(K("head"), [s * 0.07, 0.1, 0.1], [s * 0.35, 0.8, -0.45], 0.11, 0.018);
    K("head").cylinder([s * 0.035, -0.07, 0.36], [s * 0.035, -0.125, 0.355], 0.012, 0, 4, TOOTH, false);
  }
  // jaw: origin at the hinge
  K("jaw").cylinder([0, 0, 0], [0, -0.012, 0.24], 0.06, 0.035, 7, FUR_DARK);
  for (const s of [-1, 1]) K("jaw").cylinder([s * 0.03, 0.01, 0.2], [s * 0.03, 0.055, 0.2], 0.01, 0, 4, TOOTH, false);
  // legs: origin at the joint, pointing down −Y
  for (const side of ["l", "r"] as const) {
    K(`f${side}U`).cylinder([0, 0.04, 0], [0, -WOLF.upper, 0], 0.085, 0.055, 7, FUR);
    K(`f${side}L`).cylinder([0, 0, 0], [0, -WOLF.lower + 0.05, 0], 0.05, 0.038, 7, FUR_DARK);
    K(`f${side}L`).cylinder([0, -WOLF.lower + 0.05, -0.02], [0, -WOLF.lower, 0.08], 0.05, 0.045, 6, FUR_DARK);
    K(`h${side}U`).cylinder([0, 0.05, 0], [0, -WOLF.upper, 0], 0.11, 0.06, 7, FUR);
    K(`h${side}L`).cylinder([0, 0, 0], [0, -WOLF.lower + 0.05, 0], 0.052, 0.036, 7, FUR_DARK);
    K(`h${side}L`).cylinder([0, -WOLF.lower + 0.05, -0.02], [0, -WOLF.lower, 0.08], 0.048, 0.043, 6, FUR_DARK);
    // a thorn on each elbow / hock
    spike(K(`f${side}U`), [0, -0.3, -0.05], [0, 0.25, -1], 0.1, 0.016);
    spike(K(`h${side}U`), [0, -0.3, -0.07], [0, 0.3, -1], 0.11, 0.017);
  }
  // tail: two segments, origin at each joint, pointing back −Z
  K("tail1").cylinder([0, 0, 0], [0, 0, -0.3], 0.07, 0.085, 7, FUR);
  K("tail2").cylinder([0, 0, 0], [0, 0, -0.34], 0.085, 0.02, 7, FUR_DARK);
  spike(K("tail2"), [0, 0.02, -0.2], [0, 0.7, -0.7], 0.12, 0.018);
  // crest: the thorn ridge along the back (origin on the chest; bristles — scales up — before an attack)
  const crest = K("crest");
  for (let i = 0; i < 7; i++) {
    const z = 0.46 - i * 0.13, h = 0.17 + 0.07 * Math.sin((i / 6) * Math.PI);
    spike(crest, [0, 0, z], [0, 0.93, -0.36], h, 0.026);
    if (i % 2 === 0) for (const s of [-1, 1]) spike(crest, [s * 0.08, -0.03, z - 0.04], [s * 0.5, 0.8, -0.33], h * 0.7, 0.02);
  }
  let n = 0, tris = 0;
  for (const k of kits) { n += k.vertexCount; tris += k.triangles; }
  const local = new Float32Array(n * 3), localN = new Float32Array(n * 3), part = new Uint8Array(n), colors = new Float32Array(n * 4);
  const indices: number[] = [];
  let o = 0;
  kits.forEach((k, pi) => {
    local.set(k.positions, o * 3);
    localN.set(k.normals, o * 3);
    colors.set(k.colors, o * 4);
    part.fill(pi, o, o + k.vertexCount);
    for (const ix of k.indices) indices.push(ix + o);
    o += k.vertexCount;
  });
  return { local, localN, part, colors, indices, vertexCount: n, triangles: tris };
}

export interface PartXf { p: V3; q: Q; s: number }
export type WolfPose = PartXf[];

export interface WolfAnimInput {
  phase: EnemyPhase;
  /** time in the phase, its nominal length (telegraph / pounce / recover / stagger / down) */
  t: number; dur: number;
  travel: number; speed: number;
  /** running clock (idle motion) and a per-wolf offset */
  time: number; seed: number;
  deadFor: number;
}

const rx = (a: number): Q => qAxis([1, 0, 0], a);
const ry = (a: number): Q => qAxis([0, 1, 0], a);
const rz = (a: number): Q => qAxis([0, 0, 1], a);
const ID: Q = [0, 0, 0, 1];

/** two-segment leg in the wolf's sagittal plane: joint at `hip`, foot wanted at `foot` (wolf frame, before body roll) */
function leg(pose: WolfPose, up: number, lo: number, hip: V3, foot: V3, rootQ: Q, kneeBack: boolean): void {
  const dz = foot[2] - hip[2], dy = foot[1] - hip[1];
  const L1 = WOLF.upper, L2 = WOLF.lower;
  const d = clamp(Math.hypot(dz, dy), 0.12, L1 + L2 - 0.005);
  const base = Math.atan2(dz, -dy);
  const a1 = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
  const a2 = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
  const s = kneeBack ? -1 : 1;
  // a rotation about +X by θ takes −Y towards −Z, so forward swing is a negative angle
  const thU = -(base + s * a1), thL = thU - s * (a2 - Math.PI);
  const qU = qMul(rootQ, rx(thU));
  pose[up] = { p: hip, q: qU, s: 1 };
  const kr = qRot(rootQ, [0, -L1 * Math.cos(-thU), L1 * Math.sin(-thU)]);
  pose[lo] = { p: [hip[0] + kr[0], hip[1] + kr[1], hip[2] + kr[2]], q: qMul(rootQ, rx(thL)), s: 1 };
}

/** the pose for a state (target pose; the view smooths between states) */
export function wolfPose(a: WolfAnimInput): WolfPose {
  const pose: WolfPose = WOLF_PARTS.map(() => ({ p: [0, 0, 0] as V3, q: ID, s: 1 }));
  const k = a.dur > 0 ? clamp(a.t / a.dur, 0, 1) : 0;
  const tt = a.time + a.seed * 7.3;
  const breathe = Math.sin(tt * 2.1) * 0.012;
  let bodyY = 0, pitch = 0, roll = 0, flex = 0, headPitch = 0.1, headYaw = Math.sin(tt * 0.6) * 0.25, neckPitch = -0.2, jaw = 0.05, tailLift = -0.5, tailWag = Math.sin(tt * 1.7) * 0.25, crest = 1, lift = 0;
  // foot targets (z offset from the joint, lift above ground) for FL, FR, HL, HR
  const fz = [0, 0, 0, 0], fy = [0, 0, 0, 0];
  let dropHind = 0;
  const moving = a.speed > 0.2 && (a.phase === "Wander" || a.phase === "Chase" || a.phase === "Circle" || a.phase === "Return");
  if (moving) {
    const run = a.speed > 2.6;
    const stride = run ? WOLF.stride.run : WOLF.stride.walk;
    const ph = (a.travel / stride) % 1;
    // walk: diagonal pairs; run: rotary gallop (hind pair, then front pair), spine flexing with it
    const offs = run ? [0.5, 0.62, 0.0, 0.12] : [0, 0.5, 0.5, 0];
    const duty = run ? 0.38 : 0.6;
    const reach = run ? 0.42 : 0.2, up = run ? 0.2 : 0.09;
    for (let i = 0; i < 4; i++) {
      const c = (ph + offs[i]!) % 1;
      if (c < duty) fz[i] = lerp(reach, -reach, c / duty);
      else { const s = (c - duty) / (1 - duty); fz[i] = lerp(-reach, reach, s * s * (3 - 2 * s)); fy[i] = Math.sin(Math.PI * s) * up; }
    }
    if (run) {
      flex = Math.sin(ph * Math.PI * 2) * 0.22;
      bodyY = Math.sin(ph * Math.PI * 2 + 0.6) * 0.06;
      pitch = Math.cos(ph * Math.PI * 2) * 0.07;
      headPitch = 0.0; neckPitch = 0.25; jaw = 0.25; tailLift = 0.1; headYaw = 0;
    } else { bodyY = Math.sin(ph * Math.PI * 4) * 0.012; neckPitch = 0.0; }
  }
  switch (a.phase) {
    case "Alert": headPitch = -0.15; neckPitch = -0.45; jaw = 0.3; crest = 1.15; tailLift = 0.2; headYaw = 0; break;
    case "Telegraph": {
      // sinks onto its haunches, head low and forward, crest bristling; a tremor right before the jump
      const c = Math.min(1, k * 1.8);
      bodyY = -0.2 * c; pitch = 0.16 * c; dropHind = 0.05 * c;
      neckPitch = 0.55 * c; headPitch = -0.2 * c; jaw = 0.35 + 0.2 * Math.sin(tt * 30) * k; crest = 1 + 0.65 * c; tailLift = 0.5 * c; headYaw = 0;
      fz[0] = fz[1] = 0.16 * c; fz[2] = fz[3] = 0.1 * c;
      bodyY += Math.sin(tt * 55) * 0.006 * k;
      break;
    }
    case "Howl": {
      // Stage 6 (狼王): plants its feet, throws its head back, chest heaving
      const c = Math.min(1, k * 5) * Math.min(1, (1 - k) * 5);
      bodyY = -0.05 * c; pitch = 0.12 * c; neckPitch = lerp(-0.2, -0.85, c); headPitch = lerp(0.1, -0.6, c); jaw = 0.1 + 0.6 * c + Math.sin(tt * 38) * 0.03 * c; crest = 1 + 0.55 * c; tailLift = -0.2 * c; headYaw = Math.sin(tt * 2.4) * 0.12;
      fz[0] = fz[1] = 0.12 * c; fz[2] = fz[3] = -0.08 * c;
      break;
    }
    case "Slam": {
      // rears up on its hind legs, hangs there, then drops with its whole weight
      const up = k < 0.55 ? Math.sin((k / 0.55) * Math.PI * 0.5) : k < 0.86 ? 1 : 1 - (k - 0.86) / 0.14;
      pitch = 0.62 * up; bodyY = 0.1 * up; dropHind = 0.12 * up; neckPitch = 0.35 * up; headPitch = 0.1; jaw = 0.3 + 0.4 * up; crest = 1 + 0.8 * up; headYaw = 0; tailLift = 0.3;
      fy[0] = fy[1] = 0.62 * up; fz[0] = 0.22 * up; fz[1] = 0.12 * up; fz[2] = fz[3] = 0.08 * up;
      break;
    }
    case "Pounce": {
      // launched: body stretched and tipped along the arc, forelegs reaching, jaws open
      const arc = Math.sin(Math.PI * k);
      lift = 0.55 * arc; pitch = lerp(0.42, -0.35, k); flex = -0.2 * arc;
      fz[0] = fz[1] = lerp(0.5, 0.3, k); fy[0] = fy[1] = 0.1 * arc;
      fz[2] = fz[3] = lerp(-0.5, 0.1, k); fy[2] = fy[3] = 0.05 * arc;
      neckPitch = 0.4; headPitch = -0.3; jaw = 0.75; crest = 1.5; tailLift = 0.3; headYaw = 0;
      break;
    }
    case "Recover": {
      // lands heavy, skids, shakes its head
      const c = 1 - k;
      bodyY = -0.16 * c * c; pitch = -0.15 * c; fz[0] = fz[1] = 0.22 * c; neckPitch = 0.3 * c; headYaw = Math.sin(a.t * 16) * 0.35 * c; jaw = 0.2; crest = 1 + 0.3 * c;
      break;
    }
    case "Stagger": {
      const c = Math.sin(Math.PI * Math.min(1, k * 1.2));
      pitch = 0.18 * c; bodyY = -0.06 * c; roll = 0.18 * c * (a.seed > 0.5 ? 1 : -1); headYaw = 0.6 * c; headPitch = 0.25 * c; neckPitch = 0.2 * c; jaw = 0.6; fz[0] = fz[1] = -0.12 * c; tailLift = -0.9; crest = 0.8;
      break;
    }
    case "Down": {
      // knocked onto its side, scrambles up in the last third
      const c = k < 0.18 ? k / 0.18 : k > 0.66 ? 1 - (k - 0.66) / 0.34 : 1;
      roll = 1.35 * c; bodyY = -0.42 * c; headPitch = -0.3 * c; jaw = 0.5; tailLift = -0.8;
      for (let i = 0; i < 4; i++) { fz[i] = 0.15 * c * (i < 2 ? 1 : -1) + Math.sin(a.t * 14 + i) * 0.08 * (k > 0.5 ? 1 : 0.3); fy[i] = 0.18 * c; }
      break;
    }
    case "Dead": {
      const c = Math.min(1, a.t / 0.45), e = c * c * (3 - 2 * c);
      roll = 1.5 * e; bodyY = -0.5 * e; headPitch = 0.5 * e; neckPitch = 0.3 * e; jaw = 0.4; tailLift = -1.2; crest = 1 - 0.35 * e; headYaw = 0.3;
      for (let i = 0; i < 4; i++) { fz[i] = (i < 2 ? 0.2 : -0.15) * e; fy[i] = 0.2 * e; }
      // sinks into the ground after a while
      if (a.deadFor > 3.2) lift = -Math.min(0.9, (a.deadFor - 3.2) * 0.6);
      break;
    }
    default: break;
  }
  const rootQ = qMul(rz(roll), rx(-pitch));
  const hindP: V3 = [0, WOLF.hipY + bodyY + breathe + lift - dropHind, WOLF.hindZ];
  // roll happens around the ground contact line, so the body drops with it (bodyY above carries that)
  pose[P.hind] = { p: hindP, q: qMul(rootQ, rx(flex * 0.6)), s: 1 };
  const waist = qRot(rootQ, [0, 0.02, 0.36]);
  const chestP: V3 = [hindP[0] + waist[0], hindP[1] + waist[1], hindP[2] + waist[2]];
  const chestQ = qMul(rootQ, rx(-flex * 0.6));
  pose[P.chest] = { p: chestP, q: chestQ, s: 1 };
  const at = (base: V3, q: Q, off: V3): V3 => { const r = qRot(q, off); return [base[0] + r[0], base[1] + r[1], base[2] + r[2]]; };
  const neckQ = qMul(chestQ, rx(-0.55 + neckPitch));
  const neckP = at(chestP, chestQ, [0, 0.1, 0.46]);
  pose[P.neck] = { p: neckP, q: neckQ, s: 1 };
  const headQ = qMul(qMul(neckQ, ry(headYaw)), rx(0.55 + headPitch));
  const headP = at(neckP, neckQ, [0, 0.15, 0.3]);
  pose[P.head] = { p: headP, q: headQ, s: 1 };
  pose[P.jaw] = { p: at(headP, headQ, [0, -0.07, 0.14]), q: qMul(headQ, rx(jaw)), s: 1 };
  pose[P.crest] = { p: at(chestP, chestQ, [0, 0.27, -0.05]), q: chestQ, s: crest };
  const tailQ = qMul(pose[P.hind]!.q, qMul(ry(tailWag), rx(tailLift)));
  const tailP = at(hindP, pose[P.hind]!.q, [0, 0.06, -0.32]);
  pose[P.tail1] = { p: tailP, q: tailQ, s: 1 };
  pose[P.tail2] = { p: at(tailP, tailQ, [0, 0, -0.3]), q: qMul(tailQ, qMul(ry(tailWag * 0.8), rx(-0.35))), s: 1 };
  // legs: joints ride on the body; feet go to their ground targets (or hang with the body when it is off the ground)
  const grounded = a.phase !== "Pounce" && a.phase !== "Down" && a.phase !== "Dead";
  const legs: [number, number, V3, boolean][] = [
    [P.flU, P.flL, at(chestP, chestQ, [WOLF.halfTrack, WOLF.shoulderY - WOLF.hipY - 0.12, 0.3]), true],
    [P.frU, P.frL, at(chestP, chestQ, [-WOLF.halfTrack, WOLF.shoulderY - WOLF.hipY - 0.12, 0.3]), true],
    [P.hlU, P.hlL, at(hindP, pose[P.hind]!.q, [WOLF.halfTrack, -0.06, -0.02]), false],
    [P.hrU, P.hrL, at(hindP, pose[P.hind]!.q, [-WOLF.halfTrack, -0.06, -0.02]), false],
  ];
  legs.forEach(([u, l, hip, front], i) => {
    // the leg ends at the paw's centre line; the pad is about 5.5 cm thick below it
    const footY = grounded ? fy[i]! + 0.055 : hip[1] - (WOLF.upper + WOLF.lower) * 0.82 + fy[i]!;
    leg(pose, u, l, hip, [hip[0], footY, hip[2] + fz[i]! + (front ? 0.02 : -0.04)], grounded ? ID : rootQ, !front);
  });
  return pose;
}

/** smooth a pose towards a target (frame-rate independent) */
export function blendWolfPose(cur: WolfPose, target: WolfPose, f: number): void {
  for (let i = 0; i < cur.length; i++) {
    const c = cur[i]!, t = target[i]!;
    c.p = [lerp(c.p[0], t.p[0], f), lerp(c.p[1], t.p[1], f), lerp(c.p[2], t.p[2], f)];
    c.q = qNlerp(c.q, t.q, f);
    c.s = lerp(c.s, t.s, f);
  }
}

/** transform the geometry by a pose into positions / normals (wolf frame) */
export function skinWolf(g: WolfGeometry, pose: WolfPose, outP: Float32Array, outN: Float32Array): void {
  // rotation matrices per part
  const R = new Float64Array(pose.length * 9);
  pose.forEach((x, i) => {
    const [qx, qy, qz, qw] = x.q, o = i * 9;
    R[o] = 1 - 2 * (qy * qy + qz * qz); R[o + 1] = 2 * (qx * qy - qz * qw); R[o + 2] = 2 * (qx * qz + qy * qw);
    R[o + 3] = 2 * (qx * qy + qz * qw); R[o + 4] = 1 - 2 * (qx * qx + qz * qz); R[o + 5] = 2 * (qy * qz - qx * qw);
    R[o + 6] = 2 * (qx * qz - qy * qw); R[o + 7] = 2 * (qy * qz + qx * qw); R[o + 8] = 1 - 2 * (qx * qx + qy * qy);
  });
  const L = g.local, N = g.localN;
  for (let v = 0; v < g.vertexCount; v++) {
    const pi = g.part[v]!, o = pi * 9, x = pose[pi]!, s = x.s, i = v * 3;
    const lx = L[i]! * s, ly = L[i + 1]! * s, lz = L[i + 2]! * s;
    outP[i] = x.p[0] + R[o]! * lx + R[o + 1]! * ly + R[o + 2]! * lz;
    outP[i + 1] = x.p[1] + R[o + 3]! * lx + R[o + 4]! * ly + R[o + 5]! * lz;
    outP[i + 2] = x.p[2] + R[o + 6]! * lx + R[o + 7]! * ly + R[o + 8]! * lz;
    const nx = N[i]!, ny = N[i + 1]!, nz = N[i + 2]!;
    outN[i] = R[o]! * nx + R[o + 1]! * ny + R[o + 2]! * nz;
    outN[i + 1] = R[o + 3]! * nx + R[o + 4]! * ny + R[o + 5]! * nz;
    outN[i + 2] = R[o + 6]! * nx + R[o + 7]! * ny + R[o + 8]! * nz;
  }
}
