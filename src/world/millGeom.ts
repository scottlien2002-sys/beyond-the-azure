/**
 * Stage 3.3 — the forest water-mill (pure geometry + collision / entrance data).
 * Medieval-fantasy half-timbered house on a rubble-stone plinth beside its mill race:
 *   plinth (coursed rubble, down to the race bed on the north side = the race's south wall),
 *   oak frame (sill, posts, rails, top plate, corner braces), white-grey lime plaster infill,
 *   45° slate roof with eaves / verge overhang and a plank soffit, stone chimney on the ridge,
 *   timber windows (frames, mullion, sill) with warm emissive glass, plank door with frame,
 *   race walls, a spring head-wall where the race starts and culvert portals under the road,
 *   a bearing post for the wheel axle on the north bank.
 * The undershot wheel is a separate asset (WHEEL) that rotates about +Z with the race flow.
 */
import { MeshKit, rng, type V3, type RGB } from "./meshKit.ts";
import { MILL_RACE, RACE_HALF, RACE_DEPTH, MAIN_ROAD, MAIN_ROAD_HALF, polyDistance, type TerrainQuery } from "./emeraldTerrain.ts";
import { raceLevelAt } from "./emeraldWater.ts";

export const MILL = {
  x0: 11.8,
  x1: 19.2,
  z0: -10.6,
  z1: -4.6,
  plinth: 0.42,
  wallH: 3.0,
  pitch: Math.PI / 4,
  eave: 0.45,
  verge: 0.35,
} as const;

/** undershot wheel: centre on the race axis, axle along +Z into the north wall */
export const WHEEL = { x: 17.4, z: -3.8, radius: 2.0, width: 0.8, paddles: 16, spokes: 8, immersion: 0.35 } as const;
export const WHEEL_SLIP = 0.6;

export interface MillModel {
  floorY: number;
  eaveY: number;
  ridgeY: number;
  stone: MeshKit;
  plaster: MeshKit;
  timber: MeshKit;
  roof: MeshKit;
  glass: MeshKit;
  /** colliders: oriented boxes (centre, half extents, yaw) */
  colliders: { c: V3; h: V3; yaw: number; kind: string }[];
  entrance: { x: number; y: number; z: number; facingDeg: number };
  chimneyTop: V3;
  windows: V3[];
}

export interface WheelModel {
  axle: V3;
  wood: MeshKit;
  iron: MeshKit;
  /** angular speed (rad/s, + = counter-clockwise about +Z) so the bottom moves with the race flow */
  omega: number;
}

const OAK: RGB = [0.42, 0.33, 0.24];
const PLASTER: RGB = [0.93, 0.92, 0.88];
const SLATE: RGB = [0.72, 0.74, 0.78];
const RUBBLE: RGB = [0.82, 0.8, 0.76];

const raceLen = (() => {
  let l = 0;
  for (let k = 1; k < MILL_RACE.length; k++) l += Math.hypot(MILL_RACE[k]![0] - MILL_RACE[k - 1]![0], MILL_RACE[k]![1] - MILL_RACE[k - 1]![1]);
  return l;
})();
/** race water level at an x on the straight western part of the race */
export const raceLevelAtX = (x: number) => raceLevelAt(x - MILL_RACE[0]![0]);
export const wheelAxleY = () => raceLevelAtX(WHEEL.x) + WHEEL.radius - WHEEL.immersion;

export function buildMill(q: TerrainQuery, lod: 0 | 1 = 0): MillModel {
  const r = rng(31);
  const stone = new MeshKit(1.2), plaster = new MeshKit(1.6), timber = new MeshKit(1.0), roof = new MeshKit(1.4), glass = new MeshKit(1);
  const { x0, x1, z0, z1 } = MILL;
  const ground = Math.max(q.heightAt((x0 + x1) / 2, (z0 + z1) / 2), q.heightAt(x0, z0), q.heightAt(x1, z0));
  const floorY = ground + MILL.plinth;
  const eaveY = floorY + MILL.wallH;
  const halfD = (z1 - z0) / 2, zc = (z0 + z1) / 2;
  const ridgeY = eaveY + halfD * Math.tan(MILL.pitch);
  const tone = (base: RGB, k = 0.08): RGB => {
    const t = 1 + (r() - 0.5) * 2 * k;
    return [base[0] * t, base[1] * t, base[2] * t];
  };

  // --- plinth: coursed rubble around the footprint (north side reaches the race bed) ---
  const course = lod === 0 ? 0.34 : 0.7;
  const bedY = raceLevelAtX(x0) - RACE_DEPTH - 0.05;
  const plinthWall = (ax: number, az: number, bx: number, bz: number, yLo: number, yHi: number, outward: [number, number]) => {
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    for (let y = yLo, row = 0; y < yHi - 0.02; y += course, row++) {
      let s = (row % 2) * 0.3;
      if (row % 2) {
        // stagger: a half block at the start
        const e = Math.min(0.3, len);
        blockAlong(ax, az, dx, dz, 0, e, y, Math.min(yHi, y + course), outward);
      }
      while (s < len - 0.02) {
        const L = Math.min((0.45 + r() * 0.4) * (lod === 0 ? 1 : 2), len - s);
        blockAlong(ax, az, dx, dz, s, s + L, y, Math.min(yHi, y + course), outward);
        s += L;
      }
    }
  };
  const blockAlong = (ax: number, az: number, dx: number, dz: number, s0: number, s1: number, y0: number, y1: number, out: [number, number]) => {
    const g = 0.008, depth = 0.45, o = (r() - 0.5) * 0.025;
    const cx = ax + dx * (s0 + s1) / 2 + out[0] * (o - depth / 2 + 0.0), cz = az + dz * (s0 + s1) / 2 + out[1] * (o - depth / 2);
    const yaw = -Math.atan2(dz, dx);
    stone.box(cx, (y0 + y1) / 2, cz, (s1 - s0) / 2 - g, (y1 - y0) / 2 - g, depth / 2, yaw, tone(RUBBLE, 0.1));
  };
  const gy = (x: number, z: number) => q.heightAt(x, z) - 0.25;
  plinthWall(x0, z0, x1, z0, Math.min(gy(x0, z0), gy(x1, z0)), floorY, [0, -1]); // south
  plinthWall(x1, z0, x1, z1, Math.min(gy(x1, z0), gy(x1, z1), bedY), floorY, [1, 0]); // east
  plinthWall(x1, z1, x0, z1, bedY, floorY, [0, 1]); // north = race south wall
  plinthWall(x0, z1, x0, z0, Math.min(gy(x0, z1), bedY), floorY, [-1, 0]); // west

  // --- race walls: north bank along the race, south bank east of the house, spring head-wall ---
  const raceN = WHEEL.z + RACE_HALF, raceS = WHEEL.z - RACE_HALF;
  const roadX = (() => {
    for (let x = x1; x < 30; x += 0.05) if (polyDistance(x, WHEEL.z, MAIN_ROAD).d < MAIN_ROAD_HALF + 0.5) return x;
    return 22.3;
  })();
  plinthWall(MILL_RACE[0]![0], raceN + 0.45, roadX - 0.1, raceN + 0.45, bedY, Math.max(q.heightAt(16, raceN + 1.2), floorY - 0.3), [0, -1]);
  plinthWall(x1 + 0.45, raceS - 0.45, roadX - 0.1, raceS - 0.45, bedY, q.heightAt(21, raceS - 1.2) + 0.05, [0, 1]);
  // head-wall where the spring enters the race (west end)
  plinthWall(MILL_RACE[0]![0] - 0.45, raceS - 0.45, MILL_RACE[0]![0] - 0.45, raceN + 0.45, bedY, floorY - 0.2, [1, 0]);
  // culvert portals either side of the road: stone face with a dark arched opening
  for (const side of [-1, 1]) {
    const px = side < 0 ? roadX - 0.1 : roadX + 2 * (MAIN_ROAD_HALF + 0.5) * 0.98;
    const pz = WHEEL.z + (side < 0 ? 0 : -0.55);
    const top = q.heightAt(px, pz) + 0.15;
    for (const dz of [-1, 1]) stone.box(px, (bedY + top) / 2, pz + dz * (RACE_HALF + 0.25), 0.25, (top - bedY) / 2, 0.25, 0, tone(RUBBLE));
    stone.box(px, top - 0.22, pz, 0.25, 0.22, RACE_HALF + 0.5, 0, tone(RUBBLE));
  }
  // wheel bearing post + cap on the north bank
  timber.box(WHEEL.x, (q.heightAt(WHEEL.x, raceN + 0.9) + wheelAxleY()) / 2, raceN + 0.9, 0.16, (wheelAxleY() - q.heightAt(WHEEL.x, raceN + 0.9) + 0.4) / 2, 0.16, 0, tone(OAK));

  // --- oak frame + plaster infill on the four walls ---
  const beam = 0.11;
  const walls: { a: [number, number]; b: [number, number]; out: [number, number] }[] = [
    { a: [x0, z0], b: [x1, z0], out: [0, -1] },
    { a: [x1, z0], b: [x1, z1], out: [1, 0] },
    { a: [x1, z1], b: [x0, z1], out: [0, 1] },
    { a: [x0, z1], b: [x0, z0], out: [-1, 0] },
  ];
  const windows: V3[] = [];
  // openings per wall (s along the wall, width, sill height, head height, kind)
  const openings: Record<number, { s: number; w: number; y0: number; y1: number; door?: boolean }[]> = {
    0: [{ s: 1.9, w: 0.8, y0: 1.0, y1: 2.05 }, { s: 5.2, w: 0.8, y0: 1.0, y1: 2.05 }],
    1: [{ s: 3.0, w: 1.05, y0: 0, y1: 2.15, door: true }],
    2: [{ s: 3.4, w: 0.7, y0: 1.1, y1: 2.0 }],
    3: [{ s: 3.0, w: 0.7, y0: 1.1, y1: 2.0 }],
  };
  walls.forEach((wl, wi) => {
    const len = Math.hypot(wl.b[0] - wl.a[0], wl.b[1] - wl.a[1]);
    const dx = (wl.b[0] - wl.a[0]) / len, dz = (wl.b[1] - wl.a[1]) / len;
    const yaw = -Math.atan2(dz, dx);
    const at = (s: number, off: number): [number, number] => [wl.a[0] + dx * s + wl.out[0] * off, wl.a[1] + dz * s + wl.out[1] * off];
    const ops = openings[wi] ?? [];
    // sill and top plate
    for (const y of [floorY + beam, eaveY - beam]) {
      const [cx, cz] = at(len / 2, 0.02);
      timber.box(cx, y, cz, len / 2 + beam, beam, beam + 0.02, yaw, tone(OAK, 0.12));
    }
    // posts: corners + every ~1.25 m, skipping openings
    const nPost = Math.max(2, Math.round(len / 1.25));
    const postS: number[] = [];
    for (let k = 0; k <= nPost; k++) {
      const s = (len * k) / nPost;
      if (ops.some((o) => Math.abs(s - o.s) < o.w / 2 + beam)) continue;
      postS.push(s);
      const [cx, cz] = at(s, 0.03);
      timber.box(cx, (floorY + eaveY) / 2, cz, beam, (eaveY - floorY) / 2 - beam, beam, yaw, tone(OAK, 0.12));
    }
    // mid rail at window-sill height
    {
      const [cx, cz] = at(len / 2, 0.03);
      timber.box(cx, floorY + 1.0, cz, len / 2, beam * 0.8, beam * 0.8, yaw, tone(OAK, 0.12));
    }
    // corner braces (diagonals in the first and last bays)
    if (lod === 0)
      for (const [sa, sb] of [[postS[0]!, postS[1]!], [postS.at(-1)!, postS.at(-2)!]] as [number, number][]) {
        if (sb === undefined) continue;
        const [ax, az] = at(sa, 0.035), [bx, bz] = at(sb, 0.035);
        timber.cylinder([ax, floorY + 1.0 + beam, az], [bx, eaveY - beam * 2, bz], 0.07, 0.07, 4, tone(OAK, 0.12), false);
      }
    // plaster infill (single plane, set back from the frame)
    const [pa0, pz0] = at(0, -0.005), [pa1, pz1] = at(len, -0.005);
    const pl = (sA: number, sB: number, yA: number, yB: number) => {
      const [ax, az] = at(sA, -0.005), [bx, bz] = at(sB, -0.005);
      const a: V3 = [ax, yA, az], b: V3 = [bx, yA, bz], c: V3 = [bx, yB, bz], d: V3 = [ax, yB, az];
      plaster.quad(b, a, d, c, tone(PLASTER, 0.03)); // front = outward (tests M-02)
    };
    void pa0, pz0, pa1, pz1;
    // infill around openings: split the wall into columns
    const edges = [0, ...ops.flatMap((o) => [o.s - o.w / 2, o.s + o.w / 2]), len];
    for (let k = 0; k < edges.length - 1; k++) {
      const sA = edges[k]!, sB = edges[k + 1]!;
      const op = ops.find((o) => Math.abs((sA + sB) / 2 - o.s) < 1e-6);
      if (!op) pl(sA, sB, floorY, eaveY);
      else {
        if (op.y0 > 0) pl(sA, sB, floorY, floorY + op.y0);
        pl(sA, sB, floorY + op.y1, eaveY);
        // frame + glass / door
        const [cx, cz] = at(op.s, 0.04);
        const fr = 0.055;
        for (const dy of [op.y0, op.y1]) timber.box(cx, floorY + dy + (dy === op.y0 ? fr : -fr), cz, op.w / 2 + fr, fr, 0.08, yaw, tone(OAK));
        for (const ds of [-1, 1]) {
          const [sx, sz] = at(op.s + ds * (op.w / 2 + fr * 0.5), 0.04);
          timber.box(sx, floorY + (op.y0 + op.y1) / 2, sz, fr, (op.y1 - op.y0) / 2, 0.08, yaw, tone(OAK));
        }
        const [gx, gz] = at(op.s, -0.06);
        if (op.door) {
          // plank door (boards) set in the opening
          const boards = 5;
          for (let b = 0; b < boards; b++) {
            const s = op.s - op.w / 2 + (op.w * (b + 0.5)) / boards;
            const [bx, bz] = at(s, -0.05);
            timber.box(bx, floorY + op.y1 / 2, bz, op.w / boards / 2 - 0.006, op.y1 / 2 - 0.01, 0.03, yaw, tone([0.36, 0.27, 0.19], 0.15));
          }
        } else {
          // mullion + transom, then the warm glass behind
          timber.box(cx, floorY + (op.y0 + op.y1) / 2, cz, 0.025, (op.y1 - op.y0) / 2, 0.03, yaw, tone(OAK));
          timber.box(cx, floorY + (op.y0 + op.y1) / 2, cz, op.w / 2, 0.025, 0.03, yaw, tone(OAK));
          const [ax, az] = at(op.s - op.w / 2, -0.06), [bx, bz] = at(op.s + op.w / 2, -0.06);
          glass.quad([bx, floorY + op.y0, bz], [ax, floorY + op.y0, az], [ax, floorY + op.y1, az], [bx, floorY + op.y1, bz], [1, 1, 1]);
          windows.push([gx, floorY + (op.y0 + op.y1) / 2, gz]);
          // window sill board
          const [sx, sz] = at(op.s, 0.1);
          timber.box(sx, floorY + op.y0 - 0.04, sz, op.w / 2 + 0.08, 0.035, 0.1, yaw, tone(OAK));
        }
      }
    }
  });

  // --- gables (east / west): plaster triangle + king post ---
  for (const gx of [x0, x1]) {
    const out = gx === x0 ? -1 : 1;
    const a: V3 = [gx + out * 0.005, eaveY, z0], b: V3 = [gx + out * 0.005, eaveY, z1], c: V3 = [gx + out * 0.005, ridgeY, zc];
    if (out > 0) plaster.tri(a, c, b, tone(PLASTER, 0.03));
    else plaster.tri(a, b, c, tone(PLASTER, 0.03));
    timber.box(gx + out * 0.03, (eaveY + ridgeY) / 2, zc, beam, (ridgeY - eaveY) / 2, beam, 0, tone(OAK));
    timber.cylinder([gx + out * 0.035, eaveY + 0.05, z0 + 0.15], [gx + out * 0.035, ridgeY - 0.1, zc], 0.08, 0.08, 4, tone(OAK), false);
    timber.cylinder([gx + out * 0.035, eaveY + 0.05, z1 - 0.15], [gx + out * 0.035, ridgeY - 0.1, zc], 0.08, 0.08, 4, tone(OAK), false);
    // gable window (upper floor light)
    const gw = 0.55, gyc = eaveY + 0.9;
    glass.quad(...(out > 0 ? ([[gx + 0.04, gyc - 0.35, zc + gw / 2], [gx + 0.04, gyc - 0.35, zc - gw / 2], [gx + 0.04, gyc + 0.35, zc - gw / 2], [gx + 0.04, gyc + 0.35, zc + gw / 2]] as [V3, V3, V3, V3]) : ([[gx - 0.04, gyc - 0.35, zc - gw / 2], [gx - 0.04, gyc - 0.35, zc + gw / 2], [gx - 0.04, gyc + 0.35, zc + gw / 2], [gx - 0.04, gyc + 0.35, zc - gw / 2]] as [V3, V3, V3, V3])), [1, 1, 1]);
    windows.push([gx + out * 0.04, gyc, zc]);
    for (const dz of [-1, 1]) timber.box(gx + out * 0.06, gyc, zc + dz * (gw / 2 + 0.04), 0.04, 0.4, 0.04, 0, tone(OAK));
    for (const dy of [-1, 1]) timber.box(gx + out * 0.06, gyc + dy * 0.39, zc, 0.04, 0.04, gw / 2 + 0.08, 0, tone(OAK));
  }

  // --- roof: two slate planes with thickness, eaves / verge overhang ---
  const t = 0.14;
  const rx0 = x0 - MILL.verge, rx1 = x1 + MILL.verge;
  for (const side of [-1, 1]) {
    // side −1 = south slope (z0), +1 = north slope (z1)
    const ze = side < 0 ? z0 - MILL.eave : z1 + MILL.eave;
    const ye = eaveY - MILL.eave * Math.tan(MILL.pitch);
    const n: V3 = [0, Math.cos(MILL.pitch), side * Math.sin(MILL.pitch)];
    const off = (p: V3): V3 => [p[0] + n[0] * t, p[1] + n[1] * t, p[2] + n[2] * t];
    const e0: V3 = [rx0, ye, ze], e1: V3 = [rx1, ye, ze], r0: V3 = [rx0, ridgeY, zc], r1: V3 = [rx1, ridgeY, zc];
    // slate courses as stepped strips (each course its own quad, slightly lifted at the tail)
    const courses = lod === 0 ? 14 : 4;
    for (let c = 0; c < courses; c++) {
      const a = c / courses, b = (c + 1) / courses;
      const L = (p: V3, q2: V3, k: number): V3 => [p[0] + (q2[0] - p[0]) * k, p[1] + (q2[1] - p[1]) * k, p[2] + (q2[2] - p[2]) * k];
      const lift = lod === 0 ? 0.03 : 0;
      const p0 = off(L(e0, r0, a)), p1 = off(L(e1, r1, a));
      const p2 = off(L(e1, r1, b)), p3 = off(L(e0, r0, b));
      const lifted = (p: V3): V3 => [p[0], p[1] + lift, p[2] - side * lift];
      const col = tone(SLATE, 0.06);
      if (side < 0) roof.quad(p1, p0, lifted(p3), lifted(p2), col);
      else roof.quad(p0, p1, lifted(p2), lifted(p3), col);
      // course butt edge (visible step)
      if (lod === 0 && c > 0) {
        const q0 = L(e0, r0, a), q1 = L(e1, r1, a);
        // the butt faces down-slope: south slope → −z, north slope → +z
        const B0 = off(q0), B1 = off(q1), T0: V3 = [B0[0], B0[1] + lift, B0[2] - side * lift], T1: V3 = [B1[0], B1[1] + lift, B1[2] - side * lift];
        if (side < 0) roof.quad(B0, B1, T1, T0, col);
        else roof.quad(B1, B0, T0, T1, col);
      }
    }
    // underside (plank soffit) and fascia / verge boards
    if (side < 0) timber.quad(r1, r0, e0, e1, [0.45, 0.38, 0.3]);
    else timber.quad(r0, r1, e1, e0, [0.45, 0.38, 0.3]);
    timber.box((rx0 + rx1) / 2, ye + t / 2, ze, (rx1 - rx0) / 2, t / 2 + 0.03, 0.03, 0, tone(OAK));
  }
  // verge boards (gable ends) and ridge cap
  for (const gx of [rx0, rx1])
    for (const side of [-1, 1]) {
      const ze = side < 0 ? z0 - MILL.eave : z1 + MILL.eave;
      timber.cylinder([gx, eaveY - MILL.eave + 0.06, ze], [gx, ridgeY + 0.12, zc], 0.06, 0.06, 4, tone(OAK), false);
    }
  roof.box((rx0 + rx1) / 2, ridgeY + t + 0.05, zc, (rx1 - rx0) / 2, 0.07, 0.16, 0, tone([0.55, 0.57, 0.6]));

  // --- chimney (stone, through the north slope near the west gable) ---
  const chX = x0 + 1.2, chZ = zc + 0.9;
  const chTop = ridgeY + 1.1;
  for (let y = eaveY - 0.4, row = 0; y < chTop; y += 0.3, row++) stone.box(chX + (row % 2 ? 0.01 : -0.01), y + 0.15, chZ, 0.38, 0.145, 0.38, 0, tone(RUBBLE, 0.12));
  stone.box(chX, chTop + 0.08, chZ, 0.45, 0.07, 0.45, 0, tone([0.7, 0.69, 0.66]));
  // small lean-to porch roof over the east door
  const dz0 = z0 + 3.0;
  roof.box(x1 + 0.55, floorY + 2.5, dz0, 0.6, 0.05, 0.9, 0, tone(SLATE));
  for (const dz of [-0.8, 0.8]) timber.box(x1 + 1.05, floorY + 1.25, dz0 + dz, 0.06, 1.25, 0.06, 0, tone(OAK));

  const colliders = [
    { c: [(x0 + x1) / 2, (ground + ridgeY) / 2, zc] as V3, h: [(x1 - x0) / 2 + 0.1, (ridgeY - ground) / 2, halfD + 0.1] as V3, yaw: 0, kind: "house" },
    { c: [chX, (eaveY + chTop) / 2, chZ] as V3, h: [0.4, (chTop - eaveY) / 2, 0.4] as V3, yaw: 0, kind: "chimney" },
    { c: [WHEEL.x, wheelAxleY(), WHEEL.z] as V3, h: [WHEEL.radius, WHEEL.radius, WHEEL.width / 2 + 0.1] as V3, yaw: 0, kind: "wheel" },
  ];
  return { floorY, eaveY, ridgeY, stone, plaster, timber, roof, glass, colliders, entrance: { x: x1 + 0.7, y: floorY, z: z0 + 3.0, facingDeg: 90 }, chimneyTop: [chX, chTop + 0.2, chZ], windows };
}

/** undershot wheel (local frame: centred at the axle, axle along +Z) */
export function buildWheel(lod: 0 | 1 = 0): WheelModel {
  const r = rng(77);
  const wood = new MeshKit(0.8), iron = new MeshKit(0.5);
  const R = WHEEL.radius, W = WHEEL.width;
  const tone = (k = 0.1): RGB => {
    const t = 1 + (r() - 0.5) * 2 * k;
    return [0.47 * t, 0.37 * t, 0.27 * t];
  };
  // two rims (segmented rings)
  const seg = lod === 0 ? 24 : 12;
  for (const zz of [-W / 2, W / 2]) {
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
      const ri = R - 0.16, ro = R;
      const P = (a: number, rad: number, z: number): V3 => [Math.cos(a) * rad, Math.sin(a) * rad, z];
      const za = zz - 0.05, zb = zz + 0.05;
      // block frame: "bottom" = inner radius; corners (−a,−z)→(+a,−z)→(+a,+z)→(−a,+z)
      wood.hexa([P(a0, ri, za), P(a1, ri, za), P(a1, ri, zb), P(a0, ri, zb), P(a0, ro, za), P(a1, ro, za), P(a1, ro, zb), P(a0, ro, zb)], tone());
    }
    // spokes
    for (let k = 0; k < WHEEL.spokes; k++) {
      const a = (k / WHEEL.spokes) * Math.PI * 2 + (zz > 0 ? Math.PI / WHEEL.spokes : 0) * 0;
      wood.cylinder([Math.cos(a) * 0.22, Math.sin(a) * 0.22, zz], [Math.cos(a) * (R - 0.14), Math.sin(a) * (R - 0.14), zz], 0.055, 0.045, lod === 0 ? 5 : 4, tone(), false);
    }
  }
  // paddles (floats) between the rims, radial boards
  for (let k = 0; k < WHEEL.paddles; k++) {
    const a = (k / WHEEL.paddles) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const r0 = R - 0.55, r1 = R + 0.06, th = 0.03;
    // board plane contains the radial direction and +Z; thickness along the tangent (−s, c)
    const P = (rad: number, tt: number, z: number): V3 => [c * rad - s * tt, s * rad + c * tt, z];
    wood.hexa([P(r0, -th, -W / 2), P(r1, -th, -W / 2), P(r1, -th, W / 2), P(r0, -th, W / 2), P(r0, th, -W / 2), P(r1, th, -W / 2), P(r1, th, W / 2), P(r0, th, W / 2)], tone(0.15));
  }
  // hub and axle (iron bands)
  wood.cylinder([0, 0, -W / 2 - 0.12], [0, 0, W / 2 + 0.12], 0.26, 0.26, lod === 0 ? 10 : 6, tone());
  iron.cylinder([0, 0, -W / 2 - 1.05], [0, 0, W / 2 + 1.0], 0.085, 0.085, lod === 0 ? 8 : 5, [0.32, 0.31, 0.3]);
  for (const zz of [-W / 2 - 0.1, W / 2 + 0.1]) iron.cylinder([0, 0, zz - 0.03], [0, 0, zz + 0.03], 0.29, 0.29, lod === 0 ? 10 : 6, [0.3, 0.29, 0.28]);
  // rotation sense: bottom of the wheel moves with the race flow (+X). For rotation ω about +Z the
  // velocity at (0, −R) is ω ẑ × (0, −R, 0) = (ω R, 0, 0) → ω > 0.
  const omega = (0.9 * WHEEL_SLIP) / R;
  return { axle: [WHEEL.x, wheelAxleY(), WHEEL.z], wood, iron, omega };
}

export { raceLen };
