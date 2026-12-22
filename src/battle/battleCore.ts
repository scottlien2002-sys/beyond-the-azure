/**
 * Stage 5 — battle core (pure: no Babylon, runs in node tests and in the game).
 * Enemies with their own state machines, the player's health / experience / loot, hit resolution between the
 * player's blade and the enemies and between enemy attacks and the player, hit stop, events for the view / HUD / audio.
 * World space: metres, +Y up; a yaw of 0 faces +Z, forward = (sin yaw, cos yaw).
 */
import { ATTACKS, bladeSweepHits, type AttackId, type CombatOut } from "../character/combat.ts";
import type { V3 } from "../character/mathx.ts";
import { SKILLS, type SkillId } from "./skills.ts";

export type EnemyKind = "thornWolf" | "treant" | "thornKing";
export type EnemyPhase = "Idle" | "Wander" | "Alert" | "Chase" | "Circle" | "Telegraph" | "Pounce" | "Recover" | "Stagger" | "Down" | "Dead" | "Return" | "Cast" | "Snare" | "Slam" | "Howl";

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
  /** Stage 6 elite (荊棘狼王): chained pounces, a ground slam, howls that call wolves, a guard that has to be broken */
  elite?: {
    chain: number; chainEnraged: number; chainTelegraph: number;
    slamDelay: number; slamRadius: number; slamDamage: number;
    /** health fractions at which it howls; below the last one it is enraged */
    howls: number[]; howlTime: number; summons: number;
    /** guard points; broken = down for `breakTime` seconds and taking `breakMul` damage */
    guard: number; guardRegen: number; breakTime: number; breakMul: number;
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
  thornKing: {
    kind: "thornKing", name: "荊棘狼王", hp: 620, radius: 0.72, bodyLow: 0.7, bodyHigh: 1.45,
    walk: 1.4, run: 6.2, turn: 5, sight: 16, leash: 30, attackFrom: 4.6,
    telegraph: 0.78, pounceTime: 0.5, pounceSpeed: 11.5, recover: 1.15, damage: 20, hitRadius: 1.05,
    xp: 190, gold: [70, 110], drops: [{ id: "king_fang", name: "狼王之牙", chance: 1 }, { id: "azure_shard", name: "蒼穹碎片", chance: 0.5 }],
    respawn: 240, knockMul: 0.08, poise: true,
    elite: { chain: 1, chainEnraged: 2, chainTelegraph: 0.42, slamDelay: 1.0, slamRadius: 4.2, slamDamage: 28, howls: [0.7, 0.4], howlTime: 1.5, summons: 2, guard: 100, guardRegen: 2.5, breakTime: 3.2, breakMul: 1.35 },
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
  /** Stage 6: seconds it stays down; guard left, pounces chained, howls used (elite); a called wolf does not come back by itself */
  downFor: number; guard: number; chain: number; howled: number; called: boolean;
}

/** 蒼月斬 in flight */
export interface Wave { id: number; x: number; y: number; z: number; yaw: number; dist: number; hit: number[] }
export const WAVE = { speed: 17, range: 13, half: 1.55 } as const;
/** a falling blade of light (天穹裁決) */
export interface Strike { x: number; z: number; r: number; damage: number; t: number; big: boolean }
export const NOVA_RADIUS = 4.6;
export const JUDGE = { count: 7, every: 0.13, first: 0.3, spread: 3.4, r: 1.9, damage: 20, bigAt: 1.55, bigR: 5.4, reach: 12 } as const;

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
  | { type: "hit"; enemy: number; attack: AttackId; damage: number; crit: boolean; weak: boolean; pos: V3; killed: boolean; skill?: SkillId }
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
  | { type: "skill"; skill: SkillId; pos: V3; yaw: number }
  | { type: "strike"; pos: V3; r: number; big: boolean }
  | { type: "slamWarn"; enemy: number; pos: V3 }
  | { type: "slam"; enemy: number; pos: V3; r: number }
  | { type: "howl"; enemy: number; pos: V3 }
  | { type: "summon"; enemy: number; pos: V3 }
  | { type: "guardBreak"; enemy: number; pos: V3 }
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
  /** Stage 6: guard damage of the normal cuts (elite enemies) */
  guardDamage: { A1: 5, A2: 6, A3: 13 } as Record<AttackId, number>,
  skillGuard: { moon: 14, dash: 16, nova: 26, judge: 12 } as Record<SkillId, number>,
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
  /** Stage 6: the cut being played belongs to a skill — the blade itself does no damage */
  noBlade?: boolean;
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
      downFor: BATTLE.down, guard: def.elite?.guard ?? 0, chain: 0, howled: 0, called: false,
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
    p.perfect = 0;
    this.strikeEnemy(e, { attack, crit, base: this.damageOf(attack, crit) * (bonus ? BATTLE.perfectBonus : 1), knock: BATTLE.knock[attack], from: [inp.px, inp.pz], guard: BATTLE.guardDamage[attack],
      stop: BATTLE.hitStop[attack] * (crit ? 1.4 : 1), shake: attack === "A3" ? 0.9 : crit ? 0.6 : 0.35 });
  }

  /** one skill hit: damage grows with the level like the sword's; `heavy` knocks light enemies down */
  private skillHit(e: Enemy, skill: SkillId, base: number, heavy: boolean, from: [number, number], knock: number, stop: number, shake: number): void {
    const crit = this.rnd() < BATTLE.crit;
    this.strikeEnemy(e, { attack: heavy ? "A3" : "A1", skill, crit, base: base * (1 + BATTLE.levelDamage * (this.player.level - 1)) * (crit ? BATTLE.critMul : 1), knock, from, guard: BATTLE.skillGuard[skill], stop, shake });
  }

  private strikeEnemy(e: Enemy, h: { attack: AttackId; skill?: SkillId; crit: boolean; base: number; knock: number; from: [number, number]; guard: number; stop: number; shake: number }): void {
    const p = this.player, el = e.def.elite, attack = h.attack;
    const broken = !!el && e.phase === "Down";
    const weak = broken || (!!e.def.caster && (e.phase === "Cast" || e.phase === "Snare"));
    const dmg = Math.round(h.base * (broken ? el!.breakMul : weak ? e.def.caster!.weakMul : 1));
    e.hp = Math.max(0, e.hp - dmg);
    e.flash = 0.18;
    const dx = e.x - h.from[0], dz = e.z - h.from[1], d = Math.hypot(dx, dz) || 1;
    e.kx = (dx / d) * h.knock * (e.def.knockMul ?? 1);
    e.kz = (dz / d) * h.knock * (e.def.knockMul ?? 1);
    p.calm = 0;
    p.combo++;
    p.comboT = BATTLE.comboWindow;
    this.hitStop = Math.max(this.hitStop, h.stop);
    this.shake = Math.max(this.shake, h.shake);
    const killed = e.hp <= 0;
    const pos: V3 = [e.x, e.y + (e.def.bodyLow + e.def.bodyHigh) / 2, e.z];
    this.events.push({ type: "hit", enemy: e.id, attack, damage: dmg, crit: h.crit, weak, pos, killed, ...(h.skill ? { skill: h.skill } : {}) });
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
    } else if (el) {
      // the king is never interrupted by single hits: its guard has to be worn down, then it lies open
      if (broken || e.phase === "Howl") return;
      e.guard -= h.guard * (h.crit ? 1.3 : 1);
      if (e.guard <= 0) {
        e.guard = el.guard; e.chain = 0; e.downFor = el.breakTime;
        this.setPhase(e, "Down");
        this.hitStop = Math.max(this.hitStop, 0.16); this.shake = Math.max(this.shake, 1);
        this.events.push({ type: "guardBreak", enemy: e.id, pos });
      }
    } else if (e.def.poise) {
      // heavy bodies shrug off light cuts; only the third, heavy cut breaks their stance (and whatever they were casting)
      if (attack === "A3") this.setPhase(e, "Stagger");
    } else if (attack === "A3") { e.downFor = BATTLE.down; this.setPhase(e, "Down"); }
    // light hits stagger it unless it is already flying at the player (commitment: trade or dodge)
    else if (e.phase !== "Pounce" && e.phase !== "Down") this.setPhase(e, "Stagger");
  }

  // ------------------------------------------------------------------------------------------ Stage 6: skills
  readonly waves: Wave[] = [];
  readonly strikes: Strike[] = [];
  /** where the running 天穹裁決 comes down (the view draws its circle) */
  judgeAt: { x: number; z: number; t: number } | null = null;
  private nextWave = 1;
  private dashHit: number[] = [];

  private inReach(x: number, y: number, z: number, r: number): Enemy[] {
    return this.enemies.filter((e) => e.phase !== "Dead" && Math.hypot(e.x - x, e.z - z) < r + e.def.radius && Math.abs(e.y - y) < 3);
  }

  /** a skill's motion has begun: protection while casting; a dash forgets whom the last one hit */
  skillStarted(id: SkillId): void {
    this.player.invuln = Math.max(this.player.invuln, SKILLS[id].invuln);
    if (id === "dash") this.dashHit = [];
  }

  /** the effect goes off */
  releaseSkill(id: SkillId, x: number, y: number, z: number, yaw: number): void {
    if (this.player.dead) return;
    const def = SKILLS[id];
    this.events.push({ type: "skill", skill: id, pos: [x, y, z], yaw });
    if (id === "moon") this.waves.push({ id: this.nextWave++, x: x + Math.sin(yaw) * 0.6, y, z: z + Math.cos(yaw) * 0.6, yaw, dist: 0, hit: [] });
    else if (id === "nova") {
      this.shake = 1;
      for (const e of this.inReach(x, y, z, NOVA_RADIUS)) this.skillHit(e, "nova", def.damage, true, [x, z], 8, 0.12, 1);
    } else if (id === "judge") {
      const t = this.softTarget(yaw, x, z, JUDGE.reach);
      const cx = t ? t.x : x + Math.sin(yaw) * 5, cz = t ? t.z : z + Math.cos(yaw) * 5;
      this.judgeAt = { x: cx, z: cz, t: 0 };
      for (let i = 0; i < JUDGE.count; i++) {
        // golden-angle spiral: covers the circle evenly, never the same spot twice
        const a = i * 2.39996 + yaw, r = JUDGE.spread * Math.sqrt((i + 0.5) / JUDGE.count);
        this.strikes.push({ x: cx + Math.sin(a) * r, z: cz + Math.cos(a) * r, r: JUDGE.r, damage: JUDGE.damage, t: JUDGE.first + i * JUDGE.every, big: false });
      }
      this.strikes.push({ x: cx, z: cz, r: JUDGE.bigR, damage: def.damage, t: JUDGE.bigAt, big: true });
    }
  }

  /** 疾風突襲: everything within reach of this frame's path is cut once */
  dashSweep(x0: number, z0: number, x1: number, z1: number, y: number): void {
    const mx = x1 - x0, mz = z1 - z0, ml = mx * mx + mz * mz;
    for (const e of this.enemies) {
      if (e.phase === "Dead" || this.dashHit.includes(e.id) || Math.abs(e.y - y) > 3) continue;
      const tt = ml > 1e-9 ? clamp(((e.x - x0) * mx + (e.z - z0) * mz) / ml, 0, 1) : 0;
      if (Math.hypot(e.x - (x0 + mx * tt), e.z - (z0 + mz * tt)) > e.def.radius + 1.25) continue;
      this.dashHit.push(e.id);
      this.skillHit(e, "dash", SKILLS.dash.damage, true, [x0, z0], 4, 0.06, 0.7);
    }
  }

  private updateSkills(inp: BattleInput, dt: number): void {
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i]!, step = WAVE.speed * dt, fx = Math.sin(w.yaw), fz = Math.cos(w.yaw), x0 = w.x, z0 = w.z;
      w.x += fx * step; w.z += fz * step; w.dist += step;
      w.y = this.world.height(w.x, w.z);
      for (const e of this.enemies) {
        if (e.phase === "Dead" || w.hit.includes(e.id) || Math.abs(e.y - w.y) > 3) continue;
        const dx = e.x - x0, dz = e.z - z0, along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
        if (along > -0.5 - e.def.radius && along < step + 0.5 + e.def.radius && side < WAVE.half + e.def.radius) { w.hit.push(e.id); this.skillHit(e, "moon", SKILLS.moon.damage, false, [x0, z0], 3.5, 0.06, 0.55); }
      }
      if (w.dist >= WAVE.range) this.waves.splice(i, 1);
    }
    if (this.judgeAt) { this.judgeAt.t += dt; if (this.judgeAt.t > JUDGE.bigAt + 0.7) this.judgeAt = null; }
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const s = this.strikes[i]!;
      s.t -= dt;
      if (s.t > 0) continue;
      this.strikes.splice(i, 1);
      const y = this.world.height(s.x, s.z);
      this.events.push({ type: "strike", pos: [s.x, y, s.z], r: s.r, big: s.big });
      this.shake = Math.max(this.shake, s.big ? 1 : 0.35);
      if (s.big) this.slowMo = Math.max(this.slowMo, 0.4);
      for (const e of this.inReach(s.x, y, s.z, s.r)) this.skillHit(e, "judge", s.damage, s.big, [inp.px, inp.pz], s.big ? 7 : 0.6, s.big ? 0.16 : 0.03, s.big ? 1 : 0.4);
    }
  }

  // ------------------------------------------------------------------------------------------ Stage 6: elite
  enraged(e: Enemy): boolean { const el = e.def.elite; return !!el && e.hp <= e.def.hp * el.howls[el.howls.length - 1]!; }
  /** warning time of the attack it is winding up (chained pounces are quicker) */
  telegraphOf(e: Enemy): number { return e.def.elite && e.chain > 0 ? e.def.elite.chainTelegraph : e.def.telegraph; }

  /** wolves that answer the king's howl: dead called ones come back first, then new ones are spawned */
  private summon(king: Enemy): void {
    const n = king.def.elite!.summons;
    for (let i = 0; i < n; i++) {
      const a = king.yaw + (i % 2 ? 1 : -1) * 1.9, r = 3.2;
      const at = this.nearestFree(king.x + Math.sin(a) * r, king.z + Math.cos(a) * r, 0.7);
      if (!at) continue;
      if (this.enemies.filter((o) => o.called && o.phase !== "Dead").length >= n) break;
      let e = this.enemies.find((o) => o.called && o.phase === "Dead") ?? null;
      if (!e) { e = this.spawn("thornWolf", at[0], at[1]); if (!e) continue; e.called = true; }
      e.x = at[0]; e.z = at[1]; e.y = this.world.height(at[0], at[1]); e.home = [king.home[0], king.home[1]];
      e.hp = e.def.hp; e.kx = e.kz = 0; e.deadFor = 0; e.yaw = king.yaw;
      this.setPhase(e, "Alert");
      this.events.push({ type: "summon", enemy: e.id, pos: [e.x, e.y, e.z] });
    }
  }

  /** decisions only the king makes; true when it handled this frame */
  private eliteStep(e: Enemy, inp: BattleInput, dt: number, dist: number, toPlayer: number): boolean {
    const el = e.def.elite!, p = this.player;
    if (e.phase !== "Down") e.guard = Math.min(el.guard, e.guard + el.guardRegen * dt);
    if (e.phase === "Idle" && e.hp >= e.def.hp) { e.howled = 0; e.chain = 0; }
    if (e.phase === "Chase" && inp.active && !p.dead) {
      if (e.howled < el.howls.length && e.hp <= e.def.hp * el.howls[e.howled]!) {
        e.howled++;
        this.setPhase(e, "Howl");
        this.events.push({ type: "howl", enemy: e.id, pos: [e.x, e.y, e.z] });
        return true;
      }
      // a slam is due after two pounces: it closes in first (the player can keep running or meet it)
      if (e.attacksDone - e.cd2 >= 2 && dist > el.slamRadius * 0.7 && e.t < 2.5) { this.face(e, toPlayer, dt); this.walk(e, e.def.run * 0.8, dt); return true; }
      if (e.attacksDone - e.cd2 >= 2 && dist < el.slamRadius) {
        this.setPhase(e, "Slam");
        this.events.push({ type: "slamWarn", enemy: e.id, pos: [e.x, e.y, e.z] });
        return true;
      }
    }
    if (e.phase === "Howl") {
      this.face(e, toPlayer, dt, 2);
      if (e.t >= el.howlTime) { this.summon(e); e.chain = 0; this.setPhase(e, "Chase"); }
      return true;
    }
    if (e.phase === "Slam") {
      if (e.t >= el.slamDelay) {
        this.events.push({ type: "slam", enemy: e.id, pos: [e.x, e.y, e.z], r: el.slamRadius });
        this.shake = Math.max(this.shake, 0.8);
        if (inp.active && !p.dead && p.invuln <= 0 && dist < el.slamRadius && inp.py - e.y < 0.45) this.hurtPlayer(e, el.slamDamage, inp);
        e.attacksDone++; e.cd2 = e.attacksDone; // two or more pounces between slams
        this.setPhase(e, "Recover");
      }
      return true;
    }
    // landed: goes straight into the next pounce while the chain lasts
    if (e.phase === "Recover" && e.t < dt * 1.5 && e.chain > 0) {
      if (e.chain <= (this.enraged(e) ? el.chainEnraged : el.chain)) { this.setPhase(e, "Telegraph"); this.events.push({ type: "telegraph", enemy: e.id }); return true; }
      e.chain = 0;
    }
    return false;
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
    else if (d.elite && this.eliteStep(e, inp, dt, dist, toPlayer)) { /* handled */ }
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
        const tele = this.telegraphOf(e);
        if (e.t < tele - 0.18) {
          const lead = 0.12;
          this.face(e, Math.atan2(dx + inp.pvx * lead, dz + inp.pvz * lead), dt, d.turn * (e.chain > 0 ? 1.6 : 0.8));
        }
        if (e.t >= tele) {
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
        if (e.t >= d.pounceTime) { e.attacksDone++; if (d.elite) e.chain++; this.setPhase(e, "Recover"); }
        break;
      }
      case "Recover":
        // lands and catches itself: the opening for the player
        if (e.t >= d.recover) { e.chain = 0; e.side = this.rnd() < 0.5 ? 1 : -1; this.setPhase(e, "Circle"); }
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
        if (e.t >= e.downFor) this.setPhase(e, "Chase");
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
        if (!e.called && e.deadFor > d.respawn && Math.hypot(inp.px - e.home[0], inp.pz - e.home[1]) > 22) {
          e.x = e.home[0]; e.z = e.home[1]; e.hp = d.hp; e.kx = e.kz = 0; e.howled = 0; e.chain = 0; e.guard = d.elite?.guard ?? 0;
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
    if (p.hp <= 0) { p.dead = true; p.deadFor = 0; p.deaths++; this.strikes.length = 0; this.waves.length = 0; this.judgeAt = null; this.events.push({ type: "playerDeath" }); }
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
    const threat = boltNear || snareNow || this.enemies.some((e) => ((e.phase === "Pounce" && e.t <= BATTLE.perfectWindow) || (e.phase === "Telegraph" && e.t >= this.telegraphOf(e) - 0.15) || (e.phase === "Slam" && e.t >= e.def.elite!.slamDelay - 0.25)) && !e.hitPlayer && Math.hypot(e.x - px, e.z - pz) < 4.5);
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
      if (live && inp.active && !p.dead && !inp.noBlade) {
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
    this.updateSkills(inp, dt);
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
