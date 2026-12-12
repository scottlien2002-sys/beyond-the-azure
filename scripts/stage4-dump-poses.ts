/**
 * Stage 4 — dump animator poses (joint world matrices, sword matrix, cape particles) for the software previewer
 * (tools/asset-pipeline/render_poses.py). Runs the same pure modules the game uses; no browser needed.
 *   node --import tsx scripts/stage4-dump-poses.ts <out.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Skeleton, SkinnedPoint, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine } from "../src/character/weapon.ts";
import { CapeSim, CAPE_TIERS, type CapeJson, type Capsule } from "../src/character/cape.ts";
import { planarFrame } from "../src/character/controller.ts";
import { mPoint, type V3 } from "../src/character/mathx.ts";

const rig = JSON.parse(readFileSync("public/assets/characters/CHR-001_rig.json", "utf8")) as RigJson;
const fit = JSON.parse(readFileSync("public/assets/characters/CHR-001_fit.json", "utf8")) as FitJson;
const capeJ = JSON.parse(readFileSync("public/assets/equipment/EQP-001_Star_Cape.json", "utf8")) as CapeJson;
const skel = new Skeleton(rig);

interface Shot { name: string; world: number[][]; sword: number[]; scabbard: number[]; cape: number[] }
const shots: Shot[] = [];

function run(name: string, speed: (t: number) => number, dir: V3, seconds: number, grabAt: number[], weapon?: (t: number, w: WeaponMachine) => void, turn = 0): void {
  const an = new Animator(skel, fit);
  const wm = new WeaponMachine();
  const cape = new CapeSim(capeJ);
  const binds = capeJ.rest.map((p, i) => new SkinnedPoint(skel, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
  const dt = 1 / 60;
  let x = 0, z = 0, yaw = 0, last = speed(0);
  const want = grabAt.map((g) => Math.round(g / dt));
  for (let f = 0; f * dt <= seconds + 1e-6; f++) {
    const t = f * dt;
    weapon?.(t, wm);
    const v = speed(t);
    yaw += turn * dt;
    // model dir → world (mirrored X): same mapping the controller uses
    const fr = planarFrame(x, z, yaw);
    const [wx, wz] = fr.toWorld(dir[0], dir[2]);
    x += (wx - x) * v * dt; z += (wz - z) * v * dt;
    an.update({ dt, speed: v, moveLocal: dir, turnRate: turn, accel: (v - last) / dt, weapon: wm.update(dt), frame: planarFrame(x, z, yaw) });
    last = v;
    // cape in a world frame that moves with the character (model space translated): wind = −velocity seen by the cloth
    const fr2 = planarFrame(x, z, yaw);
    const tw = (p: V3): V3 => { const [a, b] = fr2.toWorld(p[0], p[2]); return [a, p[1], b]; };
    const targets = new Float64Array(cape.n * 3);
    binds.forEach((b, i) => { const p = tw(b.at(an.pose)); targets[i * 3] = p[0]; targets[i * 3 + 1] = p[1]; targets[i * 3 + 2] = p[2]; });
    const caps: Capsule[] = fit.proxies.map((c) => { const j = skel.id(c.joint); return { a: tw(mPoint(an.pose.world[j]!, c.a)), b: tw(mPoint(an.pose.world[j]!, c.b)), r: c.r, core: true }; });
    cape.update(dt, targets, caps, [0, 0, 0], CAPE_TIERS.high);
    if (want.includes(f)) {
      const tm = (p: V3): V3 => { const [a, b] = fr2.toModel(p[0], p[2]); return [a, p[1], b]; };
      const cp: number[] = [];
      for (let i = 0; i < cape.n; i++) cp.push(...tm([cape.pos[i * 3]!, cape.pos[i * 3 + 1]!, cape.pos[i * 3 + 2]!]));
      shots.push({ name: `${name}@${t.toFixed(2)}`, world: an.pose.world.map((m) => [...m]), sword: [...an.sword], scabbard: [...an.socket("SOCKET_Scabbard")], cape: cp });
    }
  }
  console.log(name, "slide/m", (an.state.slide / Math.max(an.state.travelled, 1e-6)).toFixed(4), "travelled", an.state.travelled.toFixed(2), "cape stretch", cape.stats.maxStretch.toFixed(3), "pen", cape.stats.maxPenetration.toFixed(4), "resets", cape.stats.resets, cape.stats.nanResets);
}

const which = process.argv[3] ?? "all";
const T = (a: number, n: number, step: number) => Array.from({ length: n }, (_, i) => a + i * step);
if (which === "all" || which === "idle") run("idle", () => 0, [0, 0, 1], 4, [3.0, 4.0]);
if (which === "all" || which === "walk") run("walk", () => 1.6, [0, 0, 1], 5, T(4.0, 6, 0.16));
if (which === "all" || which === "run") run("run", () => 4, [0, 0, 1], 5, T(4.0, 8, 0.085));
if (which === "all" || which === "strafe") run("strafeL", () => 1.5, [1, 0, 0], 4, T(3.0, 4, 0.25));
if (which === "all" || which === "back") run("back", () => 1.3, [0, 0, -1], 4, T(3.0, 4, 0.25));
if (which === "all" || which === "stop") run("runStop", (t) => (t < 3 ? 4 : 0), [0, 0, 1], 4.2, [2.9, 3.1, 3.3, 3.6, 4.2]);
if (which === "all" || which === "draw") run("draw", () => 0, [0, 0, 1], 3.2, [1.2, 1.36, 1.45, 1.6, 1.72, 1.85, 2.05, 3.0], (t, w) => { if (Math.abs(t - 1) < 1e-6) w.toggle(); });
if (which === "all" || which === "sheathe") run("sheathe", () => 0, [0, 0, 1], 4.4, [2.6, 2.9, 3.05, 3.2, 3.4, 3.6, 4.3], (t, w) => { if (Math.abs(t - 0.2) < 1e-6 || Math.abs(t - 2.4) < 1e-6) w.toggle(); });
if (which === "all" || which === "armed") run("armedRun", () => 4, [0, 0, 1], 5, T(4.0, 4, 0.17), (t, w) => { if (Math.abs(t - 0.2) < 1e-6) w.toggle(); });
if (which === "all" || which === "turn") run("turn", () => 0, [0, 0, 1], 3, T(2.0, 4, 0.14), undefined, 2.5);
writeFileSync(process.argv[2] ?? "/tmp/poses.json", JSON.stringify(shots));
