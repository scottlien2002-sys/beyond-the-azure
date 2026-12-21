/**
 * Stage 5 — battle core (pure: no Babylon, runs in node tests and in the game).
 * Enemies with their own state machines, the player's health / experience / loot, hit resolution between the
 * player's blade and the enemies and between enemy attacks and the player, hit stop, events for the view / HUD / audio.
 * World space: metres, +Y up; a yaw of 0 faces +Z, forward = (sin yaw, cos yaw).
 */
import { ATTACKS, bladeSweepHits, type AttackId, type CombatOut } from "../character/combat.ts";
import type { V3 } from "../character/mathx.ts";

export type EnemyKind = "thornWolf" | "treant";
export type EnemyPhase = "Idle" | "Wander" | "Alert" | "Chase" | "Circle" | "Telegraph" | "Pounce" | "Recover" | "Stagger" | "Down" | "Dead" | "Return" | "Cast" | "Snare";

export interface EnemyDef {
  kind: EnemyKind;
  name: string;
  hp: number;
  /** body capsule: radius, height of its axis ends above the ground */
  radius: number;
  bodyLow: number;
  bodyHigh: number;
  walk: number;
  run: number;
  turn: number;
  sight: number;
  /** gives up this far from its home */
  leash: number;
  /** starts its attack when the player is within this distance */
  attackFrom: number;
  telegraph: number;
  pounceTime: number;
  pounceSpeed: number;
  recover: number;
  damage: number;
  hitRadius: number;
  xp: number;
  gold: [number, number];
  drops: { id: string; name: string; chance: number }[];
  /** seconds before it comes back (only while the player is far away) */
  respawn: number;
  /** Stage 5.4: how far hits push it (1 = normal), whether light hits interrupt it */
  knockMul?: number;
  poise?: boolean;
  /** ranged caster (翡翠樹靈): seed bolt and root snare */
  caster?: {
    keepRange: number; castTime: number; castCooldown: number; boltSpeed: number; boltDamage: number; boltLife: number;
    snareRange: number; snareDelay: number; snareRadius: number; snareDamage: number; snareCooldown: number; slowTime: number; slowScale: number;
    /** damage multiplier while it is casting (its core is open) */
    weakMul: number;
  };
}

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  thornWolf: {
    kind: "thornWolf", name: "荊棘魔狼", hp: 64, radius: 0.42, bodyLow: 0.45, bodyHigh: 0.85,
    walk: 1.3, run: 5.6, turn: 5.5, sight: 13, leash: 26, attackFrom: 3.4,
    telegraph: 0.62, pounceTime: 0.42, pounceSpeed: 9.5, recover: 0.85, damage: 14, hitRadius: 0.75,
    xp: 22, gold: [3, 8], drops: [{ id: "thorn_fang", name: "荊棘狼牙", chance: 0.4 }, { id: "wolf_pelt", name: "魔狼毛皮", chance: 0.25 }],
    respawn: 50,
  },
  treant: {
    kind: "treant", name: "翡翠樹靈", hp: 120, radius: 0.55, bodyLow: 0.5, bodyHigh: 1.9,
    walk: 0.9, run: 0.9, turn: 2.4, sight: 16, leash: 22, attackFrom: 15,
    telegraph: 0, pounceTime: 0, pounceSpeed: 0, recover: 0.9, damage: 12, hitRadius: 0.5,
    xp: 40, gold: [6, 14], drops: [{ id: "emerald_sap", name: "翡翠樹脂", chance: 0.5 }, { id: "spirit_seed", name: "靈木種子", chance: 0.2 }],
    respawn: 70, knockMul: 0.12, poise: true,
    caster: { keepRange: 8, castTime: 0.95, castCooldown: 2.7, boltSpeed: 9, boltDamage: 12, boltLife: 2.4, snareRange: 3.4, snareDelay: 0.95, snareRadius: 1.6, snareDamage: 10, snareCooldown: 4.5, slowTime: 1.8, slowScale: 0.45, weakMul: 1.5 },
  },
};

/** a seed bolt in flight */
export interface Bolt { id: number; x: number; y: number; z: number; vx: number; vz: number; life: number; damage: number; owner: number }

export interface Enemy {
  id: number;
  def: EnemyDef;
  home: [number, number];
  x: number; y: number; z: number; yaw: number;
  hp: number;
  phase: EnemyPhase;
  /** time in the current phase (s) */
  t: number;
  /** total distance walked (drives the gait) and current planar speed */
  travel: number;
  speed: number;
  /** direction the pounce was locked to, side it circles to */
  aimYaw: number;
  side: 1 | -1;
  hitPlayer: boolean;
  /** knock-back velocity (decays) */
  kx: number; kz: number;
  /** last swing that hit it (one hit per swing) */
  lastSwing: number;
  /** red flash after a hit (s left) */
  flash: number;
  deadFor: number;
  wanderTo: [number, number] | null;
  attacksDone: number;
  /** Stage 5.4 caster: cooldowns (s) and where its roots will come up */
  cd: number; cd2: number; tx: number; tz: number;
}

export interface PlayerStats {
  level: number; xp: number; gold: number;
  hp: number; maxHp: number;
  dead: boolean;
  deadFor: number;
  invuln: number;
  /** time since last dealt or received damage */
  calm: number;
  combo: number;
  comboT: number;
  kills: number;
  deaths: number;
  items: Record<string, number>;
  /** Stage 5.1: seconds the perfect-dodge bonus (next hit: critical, stronger) stays ready */
  perfect: number;
  perfectDodges: number;
  /** Stage 5.4: seconds of slowed movement left (root snare) */
  slow: number;
}

export interface BattleWorld {
  height(x: number, z: number): number;
  waterDepth(x: number, z: number): number;
  circles(x: number, z: number, radius: number): { x: number; z: number; r: number }[];
  /** Stage 5.2: how much foliage hangs over / around a spot (tree crowns within 7 m, nearer ones count more); 0 = open */
  cover?(x: number, z: number): number;
  bound: number;
}

export type BattleEvent =
  | { type: "hit"; enemy: number; attack: AttackId; damage: number; crit: boolean; weak: boolean; pos: V3; killed: boolean }
  | { type: "playerHit"; enemy: number; damage: number; pos: V3 }
  | { type: "telegraph"; enemy: number }
  | { type: "pounce"; enemy: number }
  | { type: "aggro"; enemy: number }
  | { type: "death"; enemy: number; xp: number; gold: number; drops: string[]; pos: V3 }
  | { type: "levelUp"; level: number }
  | { type: "playerDeath" }
  | { type: "playerRespawn" }
  | { type: "perfectDodge" }
  | { type: "cast"; enemy: number }
  | { type: "bolt"; enemy: number; pos: V3 }
  | { type: "boltEnd"; pos: V3; hit: boolean }
  | { type: "snareWarn"; enemy: number; pos: V3 }
  | { type: "snare"; enemy: number; pos: V3; hit: boolean }
  | { type: "enemyRespawn"; enemy: number };

export const BATTLE = {
  attackDamage: { A1: 12, A2: 14, A3: 26 } as Record<AttackId, number>,
  levelDamage: 0.08,
  crit: 0.12,
  critMul: 1.6,
  hitStop: { A1: 0.05, A2: 0.055, A3: 0.1 } as Record<AttackId, number>,
  knock: { A1: 2.2, A2: 2.6, A3: 5.5 } as Record<AttackId, number>,
  stagger: 0.38,
  down: 1.0,
  playerInvuln: 0.7,
  baseHp: 100,
  hpPerLevel: 14,
  regenAfter: 6,
  regenPerSec: 0.03,
  respawnAfter: 2.6,
  comboWindow: 3,
  maxLevel: 30,
  maxAttackers: 2,
  /** Stage 5.3: hit stop when the player is hit (s) */
  hurtStop: 0.07,
  /** Stage 5.1 perfect dodge: damage bonus on the next hit, how long it stays ready (s), slow motion (real s) and its clock scale */
  perfectBonus: 1.6, perfectReady: 2.5, perfectSlow: 0.45, perfectScale: 0.35, perfectWindow: 0.22,
} as const;

export const xpToNext = (level: number): number => Math.round(40 + 28 * Math.pow(level - 1, 1.45));
export const maxHpAt = (level: number): number => BATTLE.baseHp + BATTLE.hpPerLevel * (level - 1);

export interface SaveData { v: 1; level: number; xp: number; gold: number; hp: number; kills: number; deaths: number; items: Record<string, number> }

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export interface BattleInput {
  dt: number;
  px: number; py: number; pz: number; pyaw: number;
  /** player's planar velocity (for leading the pounce a little) */
  pvx: number; pvz: number;
  combat: CombatOut;
  blade: { base: V3; tip: V3 };
  /** false while the player cannot be hit / fight (menus, loading) */
  active: boolean;
}

export class BattleSim {
  readonly enemies: Enemy[] = [];
  readonly player: PlayerStats;
  events: BattleEvent[] = [];
  /** seconds of hit stop still to play (the game scales its clock down while > 0) */
  hitStop = 0;
  /** camera shake amount 0…1 (decays) */
  shake = 0;
  private seed: number;
  private swing = 0;
  private lastAttack: AttackId | null = null;
  private lastU = 0;
  private prevBlade: { base: V3; tip: V3 } | null = null;
  private nextId = 1;
  spawnPoint: [number, number] = [0, 0];

  constructor(private readonly world: BattleWorld, seed = 12345) {
    this.seed = seed >>> 0;
    this.player = { level: 1, xp: 0, gold: 0, hp: BATTLE.baseHp, maxHp: BATTLE.baseHp, dead: false, deadFor: 0, invuln: 0, calm: 99, combo: 0, comboT: 0, kills: 0, deaths: 0, items: {}, perfect: 0, perfectDodges: 0, slow: 0 };
  }

  rnd(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** is a spot walkable for an enemy (dry, inside the map, not inside a trunk or rock) */
  free(x: number, z: number, r: number): boolean {
    const w = this.world;
    if (Math.abs(x) > w.bound - 2 || Math.abs(z) > w.bound - 2) return false;
    if (w.waterDepth(x, z) > 0.15) return false;
    for (const c of w.circles(x, z, r + 1)) if (Math.hypot(c.x - x, c.z - z) < c.r + r) return false;
    return true;
  }

  /** nearest free spot to (x, z), searched on rings */
  nearestFree(x: number, z: number, r: number): [number, number] | null {
    if (this.free(x, z, r)) return [x, z];
    for (let ring = 1; ring <= 10; ring++) for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2, px = x + Math.cos(a) * ring * 0.8, pz = z + Math.sin(a) * ring * 0.8;
      if (this.free(px, pz, r)) return [px, pz];
    }
    return null;
  }

  /**
   * Stage 5.2 (B-008): the most open free spot near (x, z) — fights under low crowns cannot be seen. Searches rings up
   * to `reach` metres, never closer than `keepAway` to the given point (the player's spawn); prefers less cover, then
   * less distance from the wanted point.
   */
  clearing(x: number, z: number, reach: number, avoid: [number, number], keepAway: number, r = 0.8, others: [number, number][] = [], apart = 0, wide = 0): [number, number] {
    const cover = this.world.cover;
    let best: [number, number] | null = null, bs = Infinity;
    for (let ring = 0; ring <= reach; ring += 2) {
      const n = ring === 0 ? 1 : Math.max(6, Math.round((2 * Math.PI * ring) / 2.5));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2, px = x + Math.cos(a) * ring, pz = z + Math.sin(a) * ring;
        if (Math.hypot(px - avoid[0], pz - avoid[1]) < keepAway || !this.free(px, pz, r)) continue;
        if (others.some((o) => Math.hypot(px - o[0], pz - o[1]) < apart)) continue;
        // room to fight: the spots 2.5 m around it are walkable too
        let room = 0;
        for (let j = 0; j < 6; j++) if (this.free(px + Math.cos(j * 1.047) * 2.5, pz + Math.sin(j * 1.047) * 2.5, 0.4)) room++;
        if (room < 4) continue;
        // `wide`: dry, open ground this far out as well (a caster on a stream bank puts the player in the water)
        let far = 0;
        if (wide > 0) for (let j = 0; j < 8; j++) if (!this.free(px + Math.cos(j * 0.785) * wide, pz + Math.sin(j * 0.785) * wide, 0.4)) far++;
        const sc = (cover ? cover(px, pz) : 0) * 10 + ring * 0.35 + (6 - room) + far * 3;
        if (sc < bs) { bs = sc; best = [px, pz]; }
      }
    }
    return best ?? this.nearestFree(x, z, r) ?? [x, z];
  }

  spawn(kind: EnemyKind, x: number, z: number): Enemy | null {
    const def = ENEMIES[kind];
    const p = this.nearestFree(x, z, def.radius + 0.3);
    if (!p) return null;
    const e: Enemy = {
      id: this.nextId++, def, home: p, x: p[0], y: this.world.height(p[0], p[1]), z: p[1], yaw: this.rnd() * Math.PI * 2, hp: def.hp, phase: "Idle", t: this.rnd() * 2,
      travel: 0, speed: 0, aimYaw: 0, side: this.rnd() < 0.5 ? 1 : -1, hitPlayer: false, kx: 0, kz: 0, lastSwing: -1, flash: 0, deadFor: 0, wanderTo: null, attacksDone: 0, cd: 0.6, cd2: 0, tx: 0, tz: 0,
    };
    this.enemies.push(e);
    return e;
  }

  load(s: SaveData | null): void {
    if (!s || s.v !== 1) return;
    const p = this.player;
    p.level = clamp(Math.floor(s.level) || 1, 1, BATTLE.maxLevel);
    p.xp = Math.max(0, s.xp || 0);
    p.gold = Math.max(0, s.gold || 0);
    p.maxHp = maxHpAt(p.level);
    p.hp = clamp(s.hp > 0 ? s.hp : p.maxHp, 1, p.maxHp);
    p.kills = s.kills || 0;
    p.deaths = s.deaths || 0;
    p.items = { ...(s.items ?? {}) };
  }
  save(): SaveData {
    const p = this.player;
    return { v: 1, level: p.level, xp: p.xp, gold: p.gold, hp: Math.round(p.dead ? p.maxHp : p.hp), kills: p.kills, deaths: p.deaths, items: { ...p.items } };
  }

  private setPhase(e: Enemy, ph: EnemyPhase): void { e.phase = ph; e.t = 0; }

  /** move an enemy by (dx, dz), sliding around obstacles, staying dry */
  private move(e: Enemy, dx: number, dz: number): boolean {
    const r = e.def.radius;
    let nx = e.x + dx, nz = e.z + dz;
    for (const c of this.world.circles(nx, nz, r + 1.5)) {
      const ox = nx - c.x, oz = nz - c.z, d = Math.hypot(ox, oz), min = c.r + r;
      if (d < min && d > 1e-4) { nx = c.x + (ox / d) * min; nz = c.z + (oz / d) * min; }
    }
    const b = this.world.bound - 2;
    nx = clamp(nx, -b, b); nz = clamp(nz, -b, b);
    if (this.world.waterDepth(nx, nz) > 0.25) return false;
    e.x = nx; e.z = nz;
    return true;
  }

  private face(e: Enemy, yaw: number, dt: number, rate = e.def.turn): void {
    const d = wrap(yaw - e.yaw);
    e.yaw = wrap(e.yaw + clamp(d, -rate * dt, rate * dt));
  }

  private walk(e: Enemy, speed: number, dt: number): boolean {
    const ok = this.move(e, Math.sin(e.yaw) * speed * dt, Math.cos(e.yaw) * speed * dt);
    e.speed = ok ? speed : 0;
    if (ok) e.travel += speed * dt;
    return ok;
  }

  private addXp(n: number): void {
    const p = this.player;
    if (p.level >= BATTLE.maxLevel) return;
    p.xp += n;
    while (p.level < BATTLE.maxLevel && p.xp >= xpToNext(p.level)) {
      p.xp -= xpToNext(p.level);
      p.level++;
      p.maxHp = maxHpAt(p.level);
      p.hp = p.maxHp;
      this.events.push({ type: "levelUp", level: p.level });
    }
  }

  damageOf(attack: AttackId, crit: boolean): number {
    return Math.round(BATTLE.attackDamage[attack] * (1 + BATTLE.levelDamage * (this.player.level - 1)) * (crit ? BATTLE.critMul : 1));
  }

  private hurtEnemy(e: Enemy, attack: AttackId, inp: BattleInput): void {
    const p = this.player;
    const bonus = p.perfect > 0;
    const crit = bonus || this.rnd() < BATTLE.crit;
    const weak = !!e.def.caster && (e.phase === "Cast" || e.phase === "Snare");
    const dmg = Math.round(this.damageOf(attack, crit) * (bonus ? BATTLE.perfectBonus : 1) * (weak ? e.def.caster!.weakMul : 1));
    p.perfect = 0;
    e.hp = Math.max(0, e.hp - dmg);
    e.flash = 0.18;
    const dx = e.x - inp.px, dz = e.z - inp.pz, d = Math.hypot(dx, dz) || 1;
    e.kx = (dx / d) * BATTLE.knock[attack] * (e.def.knockMul ?? 1);
    e.kz = (dz / d) * BATTLE.knock[attack] * (e.def.knockMul ?? 1);
    p.calm = 0;
    p.combo++;
    p.comboT = BATTLE.comboWindow;
    this.hitStop = Math.max(this.hitStop, BATTLE.hitStop[attack] * (crit ? 1.4 : 1));
    this.shake = Math.max(this.shake, attack === "A3" ? 0.9 : crit ? 0.6 : 0.35);
    const killed = e.hp <= 0;
    const pos: V3 = [e.x, e.y + (e.def.bodyLow + e.def.bodyHigh) / 2, e.z];
    this.events.push({ type: "hit", enemy: e.id, attack, damage: dmg, crit, weak, pos, killed });
    if (killed) {
      this.setPhase(e, "Dead");
      e.deadFor = 0;
      const gold = e.def.gold[0] + Math.floor(this.rnd() * (e.def.gold[1] - e.def.gold[0] + 1));
      const drops: string[] = [];
      for (const dr of e.def.drops) if (this.rnd() < dr.chance) { drops.push(dr.name); p.items[dr.id] = (p.items[dr.id] ?? 0) + 1; }
      p.gold += gold;
      p.kills++;
      this.events.push({ type: "death", enemy: e.id, xp: e.def.xp, gold, drops, pos });
      this.addXp(e.def.xp);
    } else if (e.def.poise) {
      // heavy bodies shrug off light cuts; only the third, heavy cut breaks their stance (and whatever they were casting)
      if (attack === "A3") this.setPhase(e, "Stagger");
    } else if (attack === "A3") this.setPhase(e, "Down");
    // light hits stagger it unless it is already flying at the player (commitment: trade or dodge)
    else if (e.phase !== "Pounce") this.setPhase(e, "Stagger");
  }

  private updateEnemy(e: Enemy, inp: BattleInput, dt: number): void {
    const d = e.def, p = this.player;
    e.t += dt;
    e.flash = Math.max(0, e.flash - dt);
    e.speed = 0;
    // knock-back
    if (Math.abs(e.kx) + Math.abs(e.kz) > 0.05) {
      this.move(e, e.kx * dt, e.kz * dt);
      const k = Math.exp(-9 * dt);
      e.kx *= k; e.kz *= k;
    }
    const dx = inp.px - e.x, dz = inp.pz - e.z, dist = Math.hypot(dx, dz);
    const toPlayer = Math.atan2(dx, dz);
    const homeD = Math.hypot(e.x - e.home[0], e.z - e.home[1]);
    const canSee = inp.active && !p.dead && dist < d.sight && Math.abs(inp.py - e.y) < 3;
    if (d.caster) this.casterStep(e, inp, dt, dx, dz, dist, toPlayer, homeD, canSee);
    else switch (e.phase) {
      case "Idle":
        if (canSee) { this.setPhase(e, "Alert"); this.events.push({ type: "aggro", enemy: e.id }); }
        else if (e.t > 2.5) {
          const a = this.rnd() * Math.PI * 2, r = 1.5 + this.rnd() * 3.5;
          const w = this.nearestFree(e.home[0] + Math.cos(a) * r, e.home[1] + Math.sin(a) * r, d.radius);
          e.wanderTo = w;
          this.setPhase(e, w ? "Wander" : "Idle");
        }
        break;
      case "Wander": {
        if (canSee) { this.setPhase(e, "Alert"); this.events.push({ type: "aggro", enemy: e.id }); break; }
        const w = e.wanderTo!;
        const wd = Math.hypot(w[0] - e.x, w[1] - e.z);
        this.face(e, Math.atan2(w[0] - e.x, w[1] - e.z), dt, 3);
        if (wd < 0.4 || e.t > 6 || !this.walk(e, d.walk, dt)) this.setPhase(e, "Idle");
        break;
      }
      case "Alert":
        // noticed: turns to the player, a short growl before it comes
        this.face(e, toPlayer, dt);
        if (e.t > 0.45) this.setPhase(e, "Chase");
        break;
      case "Chase":
        if (!inp.active || p.dead || homeD > d.leash || dist > d.sight * 1.8) { this.setPhase(e, "Return"); break; }
        this.face(e, toPlayer, dt);
        // at most two enemies wind up at the same time; the others keep pacing (a pack takes turns, readable for the player)
        if (dist <= d.attackFrom && Math.abs(wrap(toPlayer - e.yaw)) < 0.5 && this.enemies.filter((o) => o.phase === "Telegraph" || o.phase === "Pounce").length >= BATTLE.maxAttackers) { e.side = this.rnd() < 0.5 ? 1 : -1; this.setPhase(e, "Circle"); }
        else if (dist <= d.attackFrom && Math.abs(wrap(toPlayer - e.yaw)) < 0.5) {
          this.setPhase(e, "Telegraph");
          this.events.push({ type: "telegraph", enemy: e.id });
        } else if (dist > d.attackFrom * 0.8) { if (!this.walk(e, d.run, dt) && e.t > 4) this.setPhase(e, "Return"); }
        break;
      case "Telegraph": {
        // crouches and locks on; the direction freezes shortly before the jump (readable, dodgeable by stepping aside)
        if (e.t < d.telegraph - 0.18) {
          const lead = 0.12;
          this.face(e, Math.atan2(dx + inp.pvx * lead, dz + inp.pvz * lead), dt, d.turn * 0.8);
        }
        if (e.t >= d.telegraph) {
          e.aimYaw = e.yaw;
          e.hitPlayer = false;
          this.setPhase(e, "Pounce");
          this.events.push({ type: "pounce", enemy: e.id });
        }
        break;
      }
      case "Pounce": {
        const k = Math.sin(Math.PI * clamp(e.t / d.pounceTime, 0, 1));
        const sp = d.pounceSpeed * (0.45 + 0.55 * k);
        e.yaw = e.aimYaw;
        const x0 = e.x, z0 = e.z;
        if (!this.move(e, Math.sin(e.yaw) * sp * dt, Math.cos(e.yaw) * sp * dt)) e.t = d.pounceTime;
        e.speed = sp;
        // swept: the nearest point of this frame's flight path to the player (a wolf covers ~1 m per frame at 10 FPS)
        const mx = e.x - x0, mz = e.z - z0, ml = mx * mx + mz * mz;
        const tt = ml > 1e-9 ? clamp(((inp.px - x0) * mx + (inp.pz - z0) * mz) / ml, 0, 1) : 0;
        const near = Math.hypot(inp.px - (x0 + mx * tt), inp.pz - (z0 + mz * tt));
        if (!e.hitPlayer && inp.active && !p.dead && p.invuln <= 0 && near < d.hitRadius + 0.3 && Math.abs(inp.py - e.y) < 1.4) {
          e.hitPlayer = true;
          this.hurtPlayer(e, d.damage, inp);
        }
        if (e.t >= d.pounceTime) { e.attacksDone++; this.setPhase(e, "Recover"); }
        break;
      }
      case "Recover":
        // lands and catches itself: the opening for the player
        if (e.t >= d.recover) { e.side = this.rnd() < 0.5 ? 1 : -1; this.setPhase(e, "Circle"); }
        break;
      case "Circle": {
        // paces around the player at a distance before coming in again (flanking, not a straight line)
        if (!inp.active || p.dead || homeD > d.leash) { this.setPhase(e, "Return"); break; }
        const ring = d.attackFrom + 1.1;
        const tang = toPlayer + e.side * (Math.PI / 2) * (dist < ring ? 1.15 : 0.75);
        this.face(e, tang, dt, d.turn);
        if (!this.walk(e, d.run * 0.55, dt)) e.side = -e.side as 1 | -1;
        if (e.t > 0.9 + (e.id % 3) * 0.35) this.setPhase(e, "Chase");
        break;
      }
      case "Stagger":
        if (e.t >= BATTLE.stagger) this.setPhase(e, "Chase");
        break;
      case "Down":
        if (e.t >= BATTLE.down) this.setPhase(e, "Chase");
        break;
      case "Return": {
        if (canSee && homeD < d.leash * 0.6) { this.setPhase(e, "Chase"); break; }
        this.face(e, Math.atan2(e.home[0] - e.x, e.home[1] - e.z), dt, 4);
        e.hp = Math.min(d.hp, e.hp + d.hp * 0.25 * dt);
        if (homeD < 0.6 || !this.walk(e, d.run * 0.7, dt) || e.t > 12) this.setPhase(e, "Idle");
        break;
      }
      case "Dead":
        e.deadFor += dt;
        if (e.deadFor > d.respawn && Math.hypot(inp.px - e.home[0], inp.pz - e.home[1]) > 22) {
          e.x = e.home[0]; e.z = e.home[1]; e.hp = d.hp; e.kx = e.kz = 0;
          this.setPhase(e, "Idle");
          this.events.push({ type: "enemyRespawn", enemy: e.id });
        }
        break;
    }
    // bodies do not overlap the player (the enemy gives way; the player's controller is left alone)
    if (e.phase !== "Dead" && e.phase !== "Pounce" && dist < d.radius + 0.32 && dist > 1e-4) {
      const push = d.radius + 0.32 - dist;
      this.move(e, (-dx / dist) * push, (-dz / dist) * push);
    }
    e.y = this.world.height(e.x, e.z);
  }

  /** Stage 5.4 — 翡翠樹靈: slow, keeps its distance, throws seed bolts, raises roots under a player who comes close */
  private casterStep(e: Enemy, inp: BattleInput, dt: number, dx: number, dz: number, dist: number, toPlayer: number, homeD: number, canSee: boolean): void {
    const d = e.def, c = d.caster!, p = this.player;
    e.cd = Math.max(0, e.cd - dt); e.cd2 = Math.max(0, e.cd2 - dt);
    const lost = !inp.active || p.dead || homeD > d.leash || dist > d.sight * 1.5;
    switch (e.phase) {
      case "Idle": case "Wander":
        if (canSee) { this.setPhase(e, "Alert"); this.events.push({ type: "aggro", enemy: e.id }); }
        break;
      case "Alert":
        this.face(e, toPlayer, dt);
        if (e.t > 0.7) this.setPhase(e, "Chase");
        break;
      case "Chase":
        if (lost) { this.setPhase(e, "Return"); break; }
        this.face(e, toPlayer, dt);
        if (dist <= c.snareRange && e.cd2 <= 0) {
          e.tx = inp.px; e.tz = inp.pz;
          this.setPhase(e, "Snare");
          this.events.push({ type: "snareWarn", enemy: e.id, pos: [e.tx, inp.py, e.tz] });
        } else if (e.cd <= 0 && dist <= d.attackFrom && Math.abs(wrap(toPlayer - e.yaw)) < 0.6) {
          this.setPhase(e, "Cast");
          this.events.push({ type: "cast", enemy: e.id });
        } else if (dist > c.keepRange) this.walk(e, d.walk, dt);
        break;
      case "Cast":
        // gathers a seed between its hands (core open: takes more damage); tracks the player until the throw
        this.face(e, toPlayer, dt, d.turn * 1.5);
        if (e.t >= c.castTime) {
          const sx = e.x + Math.sin(e.yaw) * 0.7, sz = e.z + Math.cos(e.yaw) * 0.7;
          const bx = inp.px - sx, bz = inp.pz - sz, bl = Math.hypot(bx, bz) || 1;
          this.bolts.push({ id: this.nextBolt++, x: sx, y: e.y + 1.5, z: sz, vx: (bx / bl) * c.boltSpeed, vz: (bz / bl) * c.boltSpeed, life: c.boltLife, damage: c.boltDamage, owner: e.id });
          this.events.push({ type: "bolt", enemy: e.id, pos: [sx, e.y + 1.5, sz] });
          e.cd = c.castCooldown; e.attacksDone++;
          this.setPhase(e, "Recover");
        }
        break;
      case "Snare":
        if (e.t >= c.snareDelay) {
          const hit = inp.active && !p.dead && p.invuln <= 0 && Math.hypot(inp.px - e.tx, inp.pz - e.tz) < c.snareRadius;
          if (hit) { p.slow = c.slowTime; this.hurtPlayer(e, c.snareDamage, inp); }
          this.events.push({ type: "snare", enemy: e.id, pos: [e.tx, inp.py, e.tz], hit });
          e.cd2 = c.snareCooldown; e.cd = Math.max(e.cd, 1.2); e.attacksDone++;
          this.setPhase(e, "Recover");
        }
        break;
      case "Recover":
        if (e.t >= d.recover) this.setPhase(e, "Chase");
        break;
      case "Stagger":
        if (e.t >= BATTLE.stagger * 2.2) { e.cd = Math.max(e.cd, 0.8); this.setPhase(e, "Chase"); }
        break;
      case "Return":
        if (canSee && homeD < d.leash * 0.6) { this.setPhase(e, "Chase"); break; }
        this.face(e, Math.atan2(e.home[0] - e.x, e.home[1] - e.z), dt, d.turn);
        e.hp = Math.min(d.hp, e.hp + d.hp * 0.2 * dt);
        if (homeD < 0.6 || !this.walk(e, d.walk, dt) || e.t > 30) this.setPhase(e, "Idle");
        break;
      case "Dead":
        e.deadFor += dt;
        if (e.deadFor > d.respawn && Math.hypot(inp.px - e.home[0], inp.pz - e.home[1]) > 22) {
          e.x = e.home[0]; e.z = e.home[1]; e.hp = d.hp; e.kx = e.kz = 0; e.cd = 0.6; e.cd2 = 0;
          this.setPhase(e, "Idle");
          this.events.push({ type: "enemyRespawn", enemy: e.id });
        }
        break;
      default: this.setPhase(e, "Chase");
    }
  }

  readonly bolts: Bolt[] = [];
  private nextBolt = 1;

  /** damage to the player from an enemy attack (health, brief invulnerability, defeat) */
  private hurtPlayer(e: Enemy, damage: number, inp: BattleInput): void {
    const p = this.player;
    p.hp = Math.max(0, p.hp - damage);
    p.invuln = BATTLE.playerInvuln;
    p.calm = 0; p.combo = 0;
    this.shake = Math.max(this.shake, 0.7);
    this.hitStop = Math.max(this.hitStop, BATTLE.hurtStop);
    this.events.push({ type: "playerHit", enemy: e.id, damage, pos: [inp.px, inp.py + 1.1, inp.pz] });
    if (p.hp <= 0) { p.dead = true; p.deadFor = 0; p.deaths++; this.events.push({ type: "playerDeath" }); }
  }

  /** seed bolts fly straight; trunks and rocks stop them; a dodge or a side-step lets them pass */
  private updateBolts(inp: BattleInput, dt: number): void {
    const p = this.player;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]!;
      const x0 = b.x, z0 = b.z;
      b.x += b.vx * dt; b.z += b.vz * dt; b.life -= dt;
      const mx = b.x - x0, mz = b.z - z0, ml = mx * mx + mz * mz;
      const tt = ml > 1e-9 ? clamp(((inp.px - x0) * mx + (inp.pz - z0) * mz) / ml, 0, 1) : 0;
      const near = Math.hypot(inp.px - (x0 + mx * tt), inp.pz - (z0 + mz * tt));
      let end = b.life <= 0, hit = false;
      if (!end && inp.active && !p.dead && near < 0.5 && Math.abs(inp.py + 1.1 - b.y) < 1.3) {
        // during a dodge (or right after another hit) it passes through
        if (p.invuln <= 0) { end = true; hit = true; const owner = this.enemies.find((e) => e.id === b.owner); if (owner) this.hurtPlayer(owner, b.damage, inp); }
      }
      if (!end) for (const c of this.world.circles(b.x, b.z, 1.5)) if (Math.hypot(c.x - b.x, c.z - b.z) < c.r) { end = true; break; }
      if (!end && this.world.height(b.x, b.z) > b.y - 0.1) end = true;
      if (end) { this.events.push({ type: "boltEnd", pos: [b.x, b.y, b.z], hit }); this.bolts.splice(i, 1); }
    }
  }

  /** enemies keep apart from each other */
  private separate(): void {
    const es = this.enemies;
    for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) {
      const a = es[i]!, b = es[j]!;
      if (a.phase === "Dead" || b.phase === "Dead") continue;
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), min = a.def.radius + b.def.radius + 0.15;
      if (d < min && d > 1e-4) {
        const k = (min - d) / 2;
        this.move(a, (-dx / d) * k, (-dz / d) * k);
        this.move(b, (dx / d) * k, (dz / d) * k);
      }
    }
  }

  /** real seconds of perfect-dodge slow motion left */
  slowMo = 0;
  /**
   * Stage 5.1: the player has just started a dodge. Attacks pass through for `invuln` seconds; if an enemy was about to
   * land a hit (just launched at the player, or in the last 0.15 s of its warning, within 4.5 m) it is a perfect dodge:
   * brief slow motion and a stronger, critical next hit.
   */
  dodgeStarted(px: number, pz: number, invuln: number): boolean {
    const p = this.player;
    if (p.dead) return false;
    p.invuln = Math.max(p.invuln, invuln);
    const boltNear = this.bolts.some((b) => { const dx = px - b.x, dz = pz - b.z, d = Math.hypot(dx, dz); return d < 2.2 && dx * b.vx + dz * b.vz > 0; });
    const snareNow = this.enemies.some((e) => e.phase === "Snare" && e.def.caster && e.t >= e.def.caster.snareDelay - 0.25 && Math.hypot(px - e.tx, pz - e.tz) < e.def.caster.snareRadius);
    const threat = boltNear || snareNow || this.enemies.some((e) => ((e.phase === "Pounce" && e.t <= BATTLE.perfectWindow) || (e.phase === "Telegraph" && e.t >= e.def.telegraph - 0.15)) && !e.hitPlayer && Math.hypot(e.x - px, e.z - pz) < 4.5);
    if (!threat) return false;
    p.perfect = BATTLE.perfectReady;
    p.perfectDodges++;
    this.slowMo = BATTLE.perfectSlow;
    this.events.push({ type: "perfectDodge" });
    return true;
  }

  /** the clock scale the game should run at right now (hit stop first, then perfect-dodge slow motion) */
  timeScale(): number { return this.hitStop > 0 ? 0.05 : this.slowMo > 0 ? BATTLE.perfectScale : 1; }

  /** real-time clock (not slowed by the hit stop itself): hit stop and camera shake run out */
  tickReal(realDt: number): void {
    this.slowMo = Math.max(0, this.slowMo - realDt);
    this.hitStop = Math.max(0, this.hitStop - realDt);
    this.shake *= Math.exp(-7 * realDt);
    if (this.shake < 0.01) this.shake = 0;
  }

  update(inp: BattleInput): void {
    const p = this.player, dt = inp.dt;
    if (dt <= 0) return;
    // ---- player timers
    p.invuln = Math.max(0, p.invuln - dt);
    p.perfect = Math.max(0, p.perfect - dt);
    p.slow = Math.max(0, p.slow - dt);
    p.calm += dt;
    if (p.comboT > 0) { p.comboT -= dt; if (p.comboT <= 0) p.combo = 0; }
    if (p.dead) {
      p.deadFor += dt;
      if (p.deadFor >= BATTLE.respawnAfter) {
        p.dead = false;
        p.hp = p.maxHp;
        p.invuln = 2;
        this.events.push({ type: "playerRespawn" });
      }
    } else if (p.calm > BATTLE.regenAfter && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * BATTLE.regenPerSec * dt);
    // ---- the player's blade against the enemies (one hit per enemy per swing)
    const co = inp.combat;
    if (co.attack) {
      if (co.attack !== this.lastAttack || co.u < this.lastU - 0.2) { this.swing++; this.prevBlade = null; }
      const def = ATTACKS[co.attack];
      const live = co.active || (this.prevBlade !== null && this.lastU < def.activeEnd && co.u >= def.windupEnd);
      if (live && inp.active && !p.dead) {
        const pivot: V3 = [inp.px, inp.py + 1.4, inp.pz];
        for (const e of this.enemies) {
          if (e.phase === "Dead" || e.lastSwing === this.swing) continue;
          if (Math.hypot(e.x - inp.px, e.z - inp.pz) > 3.2) continue;
          const cap = { a: [e.x, e.y + e.def.bodyLow, e.z] as V3, b: [e.x, e.y + e.def.bodyHigh, e.z] as V3, r: e.def.radius };
          if (bladeSweepHits(this.prevBlade, inp.blade, cap, 0.05, pivot)) {
            e.lastSwing = this.swing;
            this.hurtEnemy(e, co.attack, inp);
          }
        }
      }
      this.prevBlade = inp.blade;
      this.lastU = co.u;
    } else this.prevBlade = null;
    this.lastAttack = co.attack;
    // ---- enemies
    for (const e of this.enemies) this.updateEnemy(e, inp, dt);
    this.updateBolts(inp, dt);
    this.separate();
  }

  /** Stage 5.3: the enemy an attack started now would turn to (nearest roughly in front, ≤ `range`); shown on the HUD */
  softTarget(yaw: number, px: number, pz: number, range = 4.2): Enemy | null {
    let best: Enemy | null = null, bs = 1e9;
    for (const e of this.enemies) {
      if (e.phase === "Dead") continue;
      const dx = e.x - px, dz = e.z - pz, d = Math.hypot(dx, dz);
      if (d > range) continue;
      const off = Math.abs(wrap(Math.atan2(dx, dz) - yaw));
      if (off > 1.75) continue;
      const score = d + off * 1.5;
      if (score < bs) { bs = score; best = e; }
    }
    return best;
  }

  private assistTarget: Enemy | null = null;
  private assistAttack: AttackId | null = null;
  /**
   * Aim assist (touch play): when a swing starts, pick the nearest enemy roughly in front (≤ 4.2 m, ±100°) and turn
   * the character towards it during the wind-up. Returns the yaw to use.
   */
  assistYaw(yaw: number, px: number, pz: number, co: CombatOut, dt: number): number {
    if (!co.attack) { this.assistTarget = null; this.assistAttack = null; return yaw; }
    if (co.attack !== this.assistAttack) {
      this.assistAttack = co.attack;
      const best = this.softTarget(yaw, px, pz);
      this.assistTarget = best;
    }
    const t = this.assistTarget;
    if (!t || t.phase === "Dead" || co.phase !== "Windup") return yaw;
    const d = wrap(Math.atan2(t.x - px, t.z - pz) - yaw);
    return yaw + clamp(d, -9 * dt, 9 * dt);
  }

  /** events since the last call (the view, HUD and audio consume them) */
  drain(): BattleEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /** nearest living enemy in front of the player within a range (soft target for the HUD) */
  nearest(px: number, pz: number, range: number): Enemy | null {
    let best: Enemy | null = null, bd = range;
    for (const e of this.enemies) {
      if (e.phase === "Dead") continue;
      const d = Math.hypot(e.x - px, e.z - pz);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
}
