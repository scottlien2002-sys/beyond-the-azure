/**
 * Stage 5 — simulated player (node): the game's own controller, combat machine, animator (real blade positions) and
 * battle simulation at 60 Hz on a flat test world, driven by a simple bot: walk to the nearest enemy, swing when in
 * reach, step aside when an enemy winds up (optional). Gives time-to-kill, damage taken, deaths, hit statistics.
 * Evidence class: 程式邏輯 (no browser, no iPhone; a bot is not a human player).
 */
import { readFileSync } from "node:fs";
import { Skeleton, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine } from "../src/character/weapon.ts";
import { planarFrame, CharacterController, type WorldQuery } from "../src/character/controller.ts";
import { CombatMachine } from "../src/character/combat.ts";
import { BattleSim, type BattleEvent, type EnemyKind } from "../src/battle/battleCore.ts";
import type { V3 } from "../src/character/mathx.ts";

const rig = JSON.parse(readFileSync("public/assets/characters/CHR-001_rig.json", "utf8")) as RigJson;
const fit = JSON.parse(readFileSync("public/assets/characters/CHR-001_fit.json", "utf8")) as FitJson;
const skel = new Skeleton(rig);
export const flatWorld: WorldQuery = { height: () => 0, normal: (): V3 => [0, 1, 0], deck: () => null, waterDepth: () => 0, circles: () => [], boxes: () => [], bound: 200 } as unknown as WorldQuery;

export interface BotOptions { seconds: number; enemies: [EnemyKind, number, number][]; dodge?: boolean; attack?: boolean; move?: boolean; seed?: number; dt?: number; level?: number; stopWhenClear?: boolean }
export interface BotResult {
  time: number; events: BattleEvent[]; sim: BattleSim;
  kills: number; deaths: number; hitsDealt: number; hitsTaken: number; damageDealt: number; damageTaken: number; swings: number;
  firstKillAt: number | null; clearedAt: number | null; minHp: number; nonFinite: number; maxHitStop: number;
  telegraphs: number; pounces: number;
}

export function runBot(o: BotOptions): BotResult {
  const dt = o.dt ?? 1 / 60;
  const ctl = new CharacterController(flatWorld), an = new Animator(skel, fit), wm = new WeaponMachine(), cm = new CombatMachine();
  wm.reset(true);
  const sim = new BattleSim({ height: () => 0, waterDepth: () => 0, circles: () => [], bound: 200 }, o.seed ?? 7);
  if (o.level) sim.load({ v: 1, level: o.level, xp: 0, gold: 0, hp: 9999, kills: 0, deaths: 0, items: {} });
  for (const [k, x, z] of o.enemies) sim.spawn(k, x, z);
  const res: BotResult = { time: 0, events: [], sim, kills: 0, deaths: 0, hitsDealt: 0, hitsTaken: 0, damageDealt: 0, damageTaken: 0, swings: 0, firstKillAt: null, clearedAt: null, minHp: sim.player.hp, nonFinite: 0, maxHitStop: 0, telegraphs: 0, pounces: 0 };
  let pressCd = 0, lastAtk: string | null = null, px = 0, pz = 0;
  for (let f = 0; f * dt < o.seconds; f++) {
    const t = f * dt, s = ctl.s, p = sim.player;
    // ---- bot decisions
    const target = sim.nearest(s.x, s.z, 60);
    let x = 0, y = 0, run = false, camYaw = s.yaw, press = false;
    if (target && !p.dead) {
      const dx = target.x - s.x, dz = target.z - s.z, d = Math.hypot(dx, dz), to = Math.atan2(dx, dz);
      const threat = o.dodge ? sim.enemies.find((e) => (e.phase === "Telegraph" || e.phase === "Pounce") && Math.hypot(e.x - s.x, e.z - s.z) < 5) : undefined;
      if (threat && !cm.busy) {
        // step aside: run across the line of the attack
        camYaw = Math.atan2(threat.x - s.x, threat.z - s.z) + Math.PI / 2; y = 1; run = true;
      } else if (o.move !== false && d > 1.7) { camYaw = to; y = 1; run = d > 5; }
      else if (o.attack !== false && d <= 2.3) {
        pressCd -= dt;
        if (pressCd <= 0) { press = true; pressCd = 0.22; }
        if (!cm.busy) { camYaw = to; y = 0.3; }
      }
    }
    const co = cm.update({ dt, attack: press, weapon: wm.state, grounded: true });
    if (co.attack && co.attack !== lastAtk) res.swings++;
    lastAtk = co.attack;
    ctl.update(dt, p.dead ? { x: 0, y: 0, run: false, camYaw, speedScale: co.speedScale, turnScale: co.turnScale, lunge: co.lunge } : { x, y, run, camYaw, speedScale: co.speedScale, turnScale: co.turnScale, lunge: co.lunge });
    s.yaw = sim.assistYaw(s.yaw, s.x, s.z, co, dt);
    const fr = planarFrame(s.x, s.z, s.yaw);
    an.update({ dt, speed: s.speed, moveLocal: ctl.moveLocal(), turnRate: -s.turnRate, accel: s.accel, weapon: wm.update(dt), combat: co, frame: fr, ground: () => ({ h: 0, n: [0, 1, 0] }), jump: { phase: s.jump, t: s.jumpT, vy: s.vy, air: s.air, landSpeed: s.landSpeed, kind: s.jumpKind, v0: s.jumpV0, tti: s.tti } });
    const tw = (v: V3): V3 => { const [a, c] = fr.toWorld(v[0], v[2]); return [a, v[1] + s.y, c]; };
    // hit stop: the game runs this frame at 0.05× — here the battle clock just skips ahead less
    const scale = sim.hitStop > 0 ? 0.05 : 1;
    sim.tickReal(dt);
    sim.update({ dt: dt * scale, px: s.x, py: s.y, pz: s.z, pyaw: s.yaw, pvx: (s.x - px) / dt, pvz: (s.z - pz) / dt, combat: co, blade: { base: tw(an.state.bladeBase), tip: tw(an.state.bladeTip) }, active: true });
    px = s.x; pz = s.z;
    res.maxHitStop = Math.max(res.maxHitStop, sim.hitStop);
    for (const ev of sim.drain()) {
      res.events.push(ev);
      if (ev.type === "hit") { res.hitsDealt++; res.damageDealt += ev.damage; }
      else if (ev.type === "playerHit") { res.hitsTaken++; res.damageTaken += ev.damage; }
      else if (ev.type === "death") { res.kills++; res.firstKillAt ??= t; }
      else if (ev.type === "playerDeath") res.deaths++;
      else if (ev.type === "playerRespawn") { ctl.teleport(0, 0, 0); }
      else if (ev.type === "telegraph") res.telegraphs++;
      else if (ev.type === "pounce") res.pounces++;
    }
    res.minHp = Math.min(res.minHp, p.hp);
    for (const e of sim.enemies) if (!Number.isFinite(e.x + e.y + e.z + e.yaw + e.hp)) res.nonFinite++;
    if (!Number.isFinite(s.x + s.z + p.hp)) res.nonFinite++;
    res.time = t;
    if (res.clearedAt === null && sim.enemies.every((e) => e.phase === "Dead")) { res.clearedAt = t; if (o.stopWhenClear) break; }
  }
  return res;
}

if (process.argv[1]?.endsWith("stage5-bot.ts")) {
  for (const [name, o] of [
    ["1 wolf, no dodge", { seconds: 40, enemies: [["thornWolf", 0, 9]], stopWhenClear: true }],
    ["1 wolf, dodge", { seconds: 40, enemies: [["thornWolf", 0, 9]], dodge: true, stopWhenClear: true }],
    ["2 wolves, no dodge", { seconds: 60, enemies: [["thornWolf", 0, 9], ["thornWolf", 3, 10]], stopWhenClear: true }],
    ["3 wolves, dodge", { seconds: 90, enemies: [["thornWolf", 0, 9], ["thornWolf", 3, 10], ["thornWolf", -3, 11]], dodge: true, stopWhenClear: true }],
    ["stand still", { seconds: 30, enemies: [["thornWolf", 0, 9]], attack: false, move: false }],
  ] as [string, BotOptions][]) {
    const r = runBot(o);
    console.log(name.padEnd(20), JSON.stringify({ cleared: r.clearedAt?.toFixed(1), firstKill: r.firstKillAt?.toFixed(1), kills: r.kills, deaths: r.deaths, swings: r.swings, hits: r.hitsDealt, taken: r.hitsTaken, dmgTaken: r.damageTaken, minHp: Math.round(r.minHp), tele: r.telegraphs, level: r.sim.player.level }));
  }
}
