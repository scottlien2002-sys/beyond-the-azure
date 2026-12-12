/**
 * Stage 4.5 — skeleton model (pure). Model space = glTF space of the character in metres:
 * +Y up, +Z front, +X = the character's left. Joints keep the names of the Tripo rig.
 */
import { type M4, type Q, type V3, mCompose, mMul, mPoint, mPos, mRot, qConj, qMul, qNorm, qRot, norm, sub } from "./mathx.ts";

export interface RigJson {
  version: number;
  heightM: number;
  joints: { name: string; parent: number; t: V3; r: Q; s: V3 }[];
  order: number[];
  ibm: number[][];
  bindWorld: number[][];
  walk: WalkClipJson;
}
export interface WalkClipJson {
  name: string;
  times: number[];
  duration: number;
  rootSpeed: number;
  joints: number[];
  quats: Record<string, Q[]>;
  hipLocal: V3[];
  footY: [number, number][];
  footZ: [number, number][];
  loopError: number;
}

export class Skeleton {
  readonly count: number;
  readonly names: string[];
  readonly parent: number[];
  readonly order: number[];
  readonly restT: V3[];
  readonly restR: Q[];
  readonly restS: V3[];
  /** bind pose in model space */
  readonly bindPos: V3[];
  readonly bindRot: Q[];
  readonly ibm: number[][];
  private readonly byName = new Map<string, number>();

  constructor(readonly json: RigJson) {
    this.count = json.joints.length;
    this.names = json.joints.map((j) => j.name);
    this.parent = json.joints.map((j) => j.parent);
    this.order = json.order;
    this.restT = json.joints.map((j) => [...j.t] as V3);
    this.restR = json.joints.map((j) => qNorm([...j.r] as Q));
    this.restS = json.joints.map((j) => [...j.s] as V3);
    this.ibm = json.ibm;
    this.names.forEach((n, i) => this.byName.set(n, i));
    const p = new Pose(this);
    p.fk();
    this.bindPos = this.names.map((_, i) => p.pos(i));
    this.bindRot = this.names.map((_, i) => p.rot(i));
  }

  id(name: string): number {
    const i = this.byName.get(name);
    if (i === undefined) throw new Error(`joint ${name} not found`);
    return i;
  }
  has(name: string): boolean {
    return this.byName.has(name);
  }
  /** unit direction joint a → joint b in the bind pose */
  bindDir(a: number, b: number): V3 {
    return norm(sub(this.bindPos[b]!, this.bindPos[a]!));
  }
  boneLength(a: number, b: number): number {
    const d = sub(this.bindPos[b]!, this.bindPos[a]!);
    return Math.hypot(d[0], d[1], d[2]);
  }
}

/** local TRS per joint + model-space world transforms after fk() */
export class Pose {
  readonly t: V3[];
  readonly r: Q[];
  readonly world: M4[];
  readonly wrot: Q[];
  constructor(readonly skel: Skeleton) {
    this.t = skel.restT.map((v) => [...v] as V3);
    this.r = skel.restR.map((q) => [...q] as Q);
    this.world = skel.names.map(() => new Array<number>(16).fill(0));
    this.wrot = skel.names.map(() => [0, 0, 0, 1] as Q);
  }
  reset(): void {
    const s = this.skel;
    for (let i = 0; i < s.count; i++) {
      const a = s.restT[i]!, b = s.restR[i]!;
      this.t[i]![0] = a[0]; this.t[i]![1] = a[1]; this.t[i]![2] = a[2];
      this.r[i]![0] = b[0]; this.r[i]![1] = b[1]; this.r[i]![2] = b[2]; this.r[i]![3] = b[3];
    }
  }
  copyFrom(o: Pose): void {
    for (let i = 0; i < this.skel.count; i++) {
      const a = o.t[i]!, b = o.r[i]!;
      this.t[i]![0] = a[0]; this.t[i]![1] = a[1]; this.t[i]![2] = a[2];
      this.r[i]![0] = b[0]; this.r[i]![1] = b[1]; this.r[i]![2] = b[2]; this.r[i]![3] = b[3];
    }
  }
  /** full forward kinematics (model space) */
  fk(): void {
    const s = this.skel;
    const tmp = new Array<number>(16);
    for (const k of s.order) {
      mCompose(this.t[k]!, this.r[k]!, s.restS[k]!, tmp);
      const p = s.parent[k]!;
      if (p < 0) {
        for (let i = 0; i < 16; i++) this.world[k]![i] = tmp[i]!;
        this.wrot[k] = [...this.r[k]!] as Q;
      } else {
        mMul(this.world[p]!, tmp, this.world[k]!);
        this.wrot[k] = qMul(this.wrot[p]!, this.r[k]!);
      }
    }
  }
  pos(j: number): V3 {
    return mPos(this.world[j]!);
  }
  rot(j: number): Q {
    return this.wrot[j]!;
  }
  /** set joint j's model-space rotation (parent world must be current); updates this joint's world rotation only */
  setWorldRot(j: number, q: Q): void {
    const p = this.skel.parent[j]!;
    this.r[j] = p < 0 ? ([...q] as Q) : qNorm(qMul(qConj(this.wrot[p]!), q));
    this.wrot[j] = [...q] as Q;
  }
  /** apply a model-space delta on top of the joint's bind orientation: world = delta · bindRot */
  setDelta(j: number, delta: Q): void {
    this.setWorldRot(j, qMul(delta, this.skel.bindRot[j]!));
  }
  /** recompute world transforms for joint j and all its descendants (after editing locals) */
  fkFrom(j: number): void {
    const s = this.skel;
    const tmp = new Array<number>(16);
    let started = false;
    const inSub = new Uint8Array(s.count);
    for (const k of s.order) {
      const p = s.parent[k]!;
      if (k === j) {
        started = true;
        inSub[k] = 1;
      } else if (started && p >= 0 && inSub[p]) inSub[k] = 1;
      if (!inSub[k]) continue;
      mCompose(this.t[k]!, this.r[k]!, s.restS[k]!, tmp);
      if (p < 0) {
        for (let i = 0; i < 16; i++) this.world[k]![i] = tmp[i]!;
        this.wrot[k] = [...this.r[k]!] as Q;
      } else {
        mMul(this.world[p]!, tmp, this.world[k]!);
        this.wrot[k] = qMul(this.wrot[p]!, this.r[k]!);
      }
    }
  }
  finite(): boolean {
    for (let i = 0; i < this.skel.count; i++) for (let k = 0; k < 4; k++) if (!Number.isFinite(this.r[i]![k]!) || (k < 3 && !Number.isFinite(this.t[i]![k]!))) return false;
    return true;
  }
}

/** model-space point bound to up to 4 joints: Σ w · (world_j · ibm_j · p) — the same blend the GPU skinning uses */
export class SkinnedPoint {
  private readonly local: V3[] = [];
  constructor(skel: Skeleton, p: V3, private readonly joints: number[], private readonly weights: number[]) {
    for (const j of joints) this.local.push(mPoint(skel.ibm[j]!, p));
  }
  at(pose: Pose): V3 {
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < this.joints.length; i++) {
      const w = this.weights[i]!;
      if (w <= 0) continue;
      const q = mPoint(pose.world[this.joints[i]!]!, this.local[i]!);
      x += q[0] * w; y += q[1] * w; z += q[2] * w;
    }
    return [x, y, z];
  }
}

export { mRot, qRot };
