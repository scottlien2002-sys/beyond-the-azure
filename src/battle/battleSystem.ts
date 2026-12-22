/**
 * Stage 5 — battle system in the game (Babylon side): owns the battle simulation, draws the enemies (one CPU-skinned
 * mesh each), attack warnings and hit flashes, drives hit stop / camera shake / sound / HUD, saves progress.
 * Runs from the character's end-of-frame hook, on the character's clock (so hit stop and test slow motion apply).
 */
import type { Sight } from "../world/sightClear.ts";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { CharacterSystem } from "../character/characterSystem.ts";
import type { WorldQuery } from "../character/controller.ts";
import type { CombatOut } from "../character/combat.ts";
import type { V3 } from "../character/mathx.ts";
import { BattleSim, BATTLE, ENEMIES, type BattleEvent, type Enemy, type EnemyKind, type SaveData } from "./battleCore.ts";
import { buildWolfGeometry, wolfPose, blendWolfPose, skinWolf, type WolfGeometry, type WolfPose, type WolfAnimInput } from "./wolfModel.ts";
import { buildTreantGeometry, treantPose } from "./treantModel.ts";
import { BattleHud } from "./battleHud.ts";
import { sfx, sfxUnlock, sfxState } from "./sfx.ts";
import { DODGE } from "./dodge.ts";
import { ENERGY, SKILLS } from "./skills.ts";
import { FxBatch, FX_MAX_QUADS } from "./skillFx.ts";

const SAVE_KEY = "bta.save.v1";
/** wolf packs in the Emerald Forest: wanted centre (world x, z) and size; each pack settles in the most open spot nearby */
export const WOLF_PACKS: { at: [number, number]; n: number }[] = [{ at: [6, -19], n: 2 }, { at: [11, -45], n: 2 }, { at: [-30, -14], n: 3 }];
const PLAYER_SPAWN: [number, number] = [-13, -34];
/** Stage 5.4: 翡翠樹靈 stand alone, deeper in the forest than the first wolf pack */
export const TREANT_SPOTS: [number, number][] = [[-14, -2], [30, -30]];

/** Stage 6: grounds 荊棘狼王 may claim, away from the first packs; the most open one wins (a big fight needs a clear view) */
export const KING_SPOTS: [number, number][] = [[-42, 22], [-6, 40], [44, 18], [46, 48], [18, 26], [-48, -48]];
const KING_SCALE = 1.72;

/** foliage over / around a spot: soft occluders (tree crowns, roofs) within 7 m, nearer ones count more */
function coverAt(world: WorldQuery, x: number, z: number): number {
  let c = 0;
  for (const o of world.soft?.(x, z, 7) ?? []) {
    const d = Math.hypot(o.c[0] - x, o.c[2] - z);
    c += Math.max(0, 1 - d / 9);
  }
  return c;
}

interface View {
  e: Enemy;
  mesh: Mesh; mat: PBRMaterial;
  ring: Mesh; ringMat: StandardMaterial;
  pose: WolfPose | null;
  P: Float32Array; N: Float32Array;
  seed: number; skip: number;
  geo: WolfGeometry; poseFn: (a: WolfAnimInput) => WolfPose;
}

export class BattleSystem {
  sim: BattleSim | null = null;
  private views: View[] = [];
  private target: Enemy | null = null;
  packCentres: { wanted: [number, number]; placed: [number, number]; cover: number }[] = [];
  private geo: WolfGeometry | null = null;
  private geoTreant: WolfGeometry | null = null;
  private bolts: { mesh: Mesh; id: number }[] = [];
  private boltMat: StandardMaterial | null = null;
  private sparks: { mesh: Mesh; mat: StandardMaterial; t: number; dur: number; size: number }[] = [];
  private fx: FxBatch | null = null;
  private fxMesh: Mesh | null = null;
  private fxCam: V3 = [0, 0, 0]; private fxRight: V3 = [1, 0, 0]; private fxUp: V3 = [0, 1, 0];
  private fovT = 0;
  private hud: BattleHud | null = null;
  private time = 0;
  private lastAttack: string | null = null;
  private saveT = 0;
  private lastReal = 0;
  private px = 0; private pz = 0; private pvx = 0; private pvz = 0; private hasPrev = false;
  enabled = true;
  /** test switch: enemies do not notice the player */
  passive = false;
  stats = { frames: 0, skinned: 0, ms: 0, events: 0, hitStops: 0, saves: 0, shownEnemies: 0, skillHits: 0, fxQuads: 0, fxQuadsMax: 0 };

  constructor(
    private readonly scene: Scene,
    private readonly character: CharacterSystem,
    private readonly camera: ArcRotateCamera,
    private readonly register: (m: Mesh, cast: boolean) => void,
    private readonly unregister: (m: Mesh) => void,
  ) {}

  /** called once the forest and the character are ready */
  attach(world: WorldQuery, brush?: (x: number, z: number, radius: number) => number, sight?: (s: Sight | null) => void): void {
    this.brush = brush ?? null;
    this.sightFn = sight ?? null;
    if (this.sim) return;
    this.worldRef = world;
    const sim = (this.sim = new BattleSim({ height: (x, z) => world.height(x, z), waterDepth: (x, z) => world.waterDepth(x, z), circles: (x, z, r) => world.circles(x, z, r), ...(world.soft ? { cover: (x: number, z: number) => coverAt(world, x, z) + 0.6 * (brush ? brush(x, z, 7) : 0) } : {}), bound: world.bound }, (Date.now() & 0xffffff) | 1));
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) sim.load(JSON.parse(raw) as SaveData);
    } catch { /* a broken save starts fresh */ }
    this.geo = buildWolfGeometry();
    for (const p of WOLF_PACKS) {
      const c = sim.clearing(p.at[0], p.at[1], 14, PLAYER_SPAWN, 21);
      this.packCentres.push({ wanted: p.at, placed: c, cover: world.soft ? coverAt(world, c[0], c[1]) + 0.6 * (brush ? brush(c[0], c[1], 7) : 0) : -1 });
      for (let i = 0; i < p.n; i++) { const a = (i / p.n) * Math.PI * 2 + 0.6; this.addEnemy("thornWolf", c[0] + Math.cos(a) * 1.8, c[1] + Math.sin(a) * 1.8); }
    }
    this.geoTreant = buildTreantGeometry();
    for (const at of TREANT_SPOTS) {
      // a wide search: the deep forest is thick with brush, and a caster nobody can see is no fight
      const c = sim.clearing(at[0], at[1], 26, PLAYER_SPAWN, 24, 0.8, this.packCentres.map((p) => p.placed), 16, 5);
      this.packCentres.push({ wanted: at, placed: c, cover: world.soft ? coverAt(world, c[0], c[1]) + 0.6 * (brush ? brush(c[0], c[1], 7) : 0) : -1 });
      this.addEnemy("treant", c[0], c[1]);
    }
    {
      const taken = this.packCentres.map((p) => p.placed);
      let best: { wanted: [number, number]; placed: [number, number]; cover: number } | null = null;
      for (const at of KING_SPOTS) {
        const c = sim.clearing(at[0], at[1], 14, PLAYER_SPAWN, 30, 1.2, taken, 20, 5);
        const cover = world.soft ? coverAt(world, c[0], c[1]) + 0.6 * (brush ? brush(c[0], c[1], 7) : 0) : 0;
        if (!best || cover < best.cover) best = { wanted: at, placed: c, cover };
      }
      const c = best!.placed;
      this.packCentres.push(best!);
      this.addEnemy("thornKing", c[0], c[1]);
    }
    this.buildFx();
    this.character.afterFrame = (dt, blade, co) => this.frame(dt, blade, co);
    // outside the game (lab views, Character Lab, menus before entry) the enemies are not shown at all
    this.scene.onBeforeRenderObservable.add(() => {
      const ch = this.character;
      if (this.enabled && ch.playing && !ch.labStage) return;
      for (const v of this.views) { if (v.mesh.isEnabled()) v.mesh.setEnabled(false); if (v.ring.isEnabled()) v.ring.setEnabled(false); }
      for (const sp of this.sparks) if (sp.mesh.isEnabled()) sp.mesh.setEnabled(false);
      for (const bm of this.bolts) if (bm.mesh.isEnabled()) bm.mesh.setEnabled(false);
      if (this.fxMesh?.isEnabled()) this.fxMesh.setEnabled(false);
    });
    if (typeof window !== "undefined") window.addEventListener("pointerdown", () => sfxUnlock(), { passive: true });
  }

  addEnemy(kind: EnemyKind, x: number, z: number): Enemy | null {
    const sim = this.sim, g = kind === "treant" ? this.geoTreant : this.geo;
    if (!sim || !g) return null;
    const e = sim.spawn(kind, x, z);
    if (e) this.addView(e);
    return e;
  }

  /** draws an enemy the simulation already has (also wolves called by the king) */
  private addView(e: Enemy): void {
    const kind = e.def.kind, g = kind === "treant" ? this.geoTreant! : this.geo!;
    const poseFn = kind === "treant" ? treantPose : wolfPose;
    const mesh = new Mesh(`enemy:${kind}:${e.id}`, this.scene);
    const P = new Float32Array(g.vertexCount * 3), N = new Float32Array(g.vertexCount * 3);
    const pose = poseFn({ phase: "Idle", t: 0, dur: 0, travel: 0, speed: 0, time: 0, seed: 0, deadFor: 0 });
    skinWolf(g, pose, P, N);
    const vd = new VertexData();
    vd.positions = P; vd.normals = N; vd.colors = g.colors; vd.indices = g.indices;
    vd.applyToMesh(mesh, true);
    mesh.buildBoundingInfo(new Vector3(-1.8, -1.3, -1.8), new Vector3(1.8, 3.4, 1.8));
    const mat = new PBRMaterial(`enemy:mat:${e.id}`, this.scene);
    mat.metallic = 0; mat.roughness = 0.9;
    // dark fur: less of the bright sky / environment light than the default (it read as pale grey in the game)
    mat.environmentIntensity = 0.4; mat.specularIntensity = 0.25;
    mat.albedoColor = kind === "thornKing" ? new Color3(1.05, 0.66, 0.68) : new Color3(1, 1, 1);
    if (kind === "thornKing") mesh.scaling.set(KING_SCALE, KING_SCALE, KING_SCALE);
    mat.emissiveColor = new Color3(0, 0, 0);
    mesh.material = mat;
    mesh.useVertexColors = true;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    this.register(mesh, true);
    // attack warning: a flat ring on the ground under the wolf, red while it winds up
    const ring = new Mesh(`enemy:warn:${e.id}`, this.scene);
    const rp: number[] = [], ri: number[] = [];
    const SEG = 28;
    for (let i = 0; i <= SEG; i++) { const a = (i / SEG) * Math.PI * 2; rp.push(Math.cos(a) * 0.72, 0, Math.sin(a) * 0.72, Math.cos(a), 0, Math.sin(a)); }
    for (let i = 0; i < SEG; i++) ri.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    const rv = new VertexData();
    rv.positions = rp; rv.indices = ri;
    rv.normals = rp.map((_, i) => (i % 3 === 1 ? 1 : 0));
    rv.applyToMesh(ring, false);
    const ringMat = new StandardMaterial(`enemy:warnMat:${e.id}`, this.scene);
    ringMat.disableLighting = true;
    ringMat.emissiveColor = new Color3(1, 0.18, 0.1);
    ringMat.diffuseColor = new Color3(0, 0, 0); ringMat.specularColor = new Color3(0, 0, 0);
    ringMat.backFaceCulling = false; ringMat.disableDepthWrite = true; ringMat.alpha = 0.7;
    ring.material = ringMat; ring.isPickable = false;
    this.register(ring, false);
    ring.setEnabled(false);
    this.views.push({ e, mesh, mat, ring, ringMat, pose: null, P, N, seed: (e.id * 0.618) % 1, skip: 0, geo: g, poseFn });
  }

  /** Stage 6: the one mesh every skill effect is drawn into */
  private buildFx(): void {
    const w = this.worldRef;
    if (!w || this.fxMesh) return;
    const fx = (this.fx = new FxBatch((x, z) => w.height(x, z)));
    const mesh = new Mesh("fx:skills", this.scene);
    const idx = new Uint16Array(FX_MAX_QUADS * 6);
    for (let i = 0; i < FX_MAX_QUADS; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    const n = new Float32Array(FX_MAX_QUADS * 12);
    for (let i = 1; i < n.length; i += 3) n[i] = 1;
    const vd = new VertexData();
    vd.positions = fx.pos; vd.normals = n; vd.colors = fx.col; vd.indices = idx;
    vd.applyToMesh(mesh, true);
    const mat = new StandardMaterial("fx:skillMat", this.scene);
    mat.disableLighting = true; mat.emissiveColor = new Color3(1, 1, 1);
    mat.diffuseColor = new Color3(0, 0, 0); mat.specularColor = new Color3(0, 0, 0);
    mat.backFaceCulling = false; mat.disableDepthWrite = true; mat.fogEnabled = false;
    mat.alpha = 0.995; mat.alphaMode = 1; // additive
    mesh.material = mat; mesh.useVertexColors = true; mesh.hasVertexAlpha = false;
    mesh.isPickable = false; mesh.alwaysSelectAsActiveMesh = true;
    // drawing only part of the index buffer makes the sub-mesh "not global": it then needs bounds of its own (the
    // renderer sorts blended meshes by them; without this the frame throws)
    mesh.subMeshes[0]?.setBoundingInfo(mesh.getBoundingInfo());
    this.register(mesh, false);
    mesh.receiveShadows = false;
    mesh.setEnabled(false);
    this.fxMesh = mesh;
  }

  /** where the character stands right now (effects that stay with it) */
  private here = (): V3 => { const s = this.character.controller!.s; return [s.x, s.y, s.z]; };

  private drawFx(dt: number): void {
    const fx = this.fx, m = this.fxMesh, sim = this.sim;
    if (!fx || !m || !sim) return;
    let quads = 0;
    if (fx.busy || sim.waves.length || sim.judgeAt) {
      const v = this.scene.getViewMatrix().m, p = this.camera.globalPosition;
      this.fxCam = [p.x, p.y, p.z]; this.fxRight = [v[0]!, v[4]!, v[8]!]; this.fxUp = [v[1]!, v[5]!, v[9]!];
      quads = fx.build(dt, sim, this.fxCam, this.fxRight, this.fxUp);
    }
    if (m.isEnabled() !== quads > 0) m.setEnabled(quads > 0);
    if (quads > 0) {
      m.updateVerticesData(VertexBuffer.PositionKind, fx.pos, false, false);
      m.updateVerticesData(VertexBuffer.ColorKind, fx.col, false, false);
      const sub = m.subMeshes[0];
      if (sub) { sub.indexCount = quads * 6; sub.verticesCount = quads * 4; }
    }
    this.stats.fxQuads = quads; this.stats.fxQuadsMax = Math.max(this.stats.fxQuadsMax, quads);
  }

  private spark(pos: V3, size: number, crit: boolean): void {
    let s = this.sparks.find((k) => k.t >= k.dur);
    if (!s && this.sparks.length < 6) {
      // a four-point star: two crossed thin diamonds, always facing the camera
      const mesh = new Mesh(`fx:spark:${this.sparks.length}`, this.scene);
      const vd = new VertexData();
      vd.positions = [-1, 0, 0, 0, 0.09, 0, 1, 0, 0, 0, -0.09, 0, 0, -1, 0, 0.09, 0, 0, 0, 1, 0, -0.09, 0, 0, -0.6, -0.6, 0, 0.06, -0.06, 0, 0.6, 0.6, 0, -0.06, 0.06, 0];
      vd.indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11];
      vd.normals = vd.positions.map((_: number, i: number) => (i % 3 === 2 ? 1 : 0));
      vd.applyToMesh(mesh, false);
      const mat = new StandardMaterial(`fx:sparkMat:${this.sparks.length}`, this.scene);
      mat.disableLighting = true; mat.emissiveColor = new Color3(1, 0.95, 0.8);
      mat.diffuseColor = new Color3(0, 0, 0); mat.specularColor = new Color3(0, 0, 0);
      mat.backFaceCulling = false; mat.disableDepthWrite = true; mat.alphaMode = 1;
      mesh.material = mat; mesh.isPickable = false; mesh.billboardMode = 7;
      mesh.alwaysSelectAsActiveMesh = true;
      this.register(mesh, false);
      s = { mesh, mat, t: 1, dur: 1, size: 1 };
      this.sparks.push(s);
    }
    if (!s) s = this.sparks.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    s.t = 0; s.dur = crit ? 0.22 : 0.15; s.size = size;
    s.mesh.position.set(pos[0], pos[1], pos[2]);
    s.mesh.rotation.z = Math.random() * Math.PI;
    s.mat.emissiveColor.set(1, crit ? 0.8 : 0.95, crit ? 0.3 : 0.8);
    s.mesh.setEnabled(true);
  }

  private groundY(x: number, z: number): number { return this.worldRef ? this.worldRef.height(x, z) : 0; }
  private worldRef: WorldQuery | null = null;
  private brush: ((x: number, z: number, radius: number) => number) | null = null;
  private sightFn: ((s: Sight | null) => void) | null = null;
  private sightOn = false;
  /** B-008 view clearing (a test switch for before/after pictures) */
  sightClear = true;

  /** world point → screen fractions (0…1) and whether it is in front of the camera */
  private project = (x: number, y: number, z: number): [number, number, boolean] => {
    const m = this.scene.getTransformMatrix().m;
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    if (w <= 0.05) return [0, 0, false];
    const cx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w, cy = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w;
    return [cx * 0.5 + 0.5, 0.5 - cy * 0.5, Math.abs(cx) < 1.1 && Math.abs(cy) < 1.1];
  };

  private handle(ev: BattleEvent): void {
    this.stats.events++;
    this.hud?.handle(ev);
    switch (ev.type) {
      case "hit":
        if (ev.skill) { this.stats.skillHits++; this.fx?.impact(ev.pos, ev.skill); }
        else this.character.skills.gain(ENERGY.hit[ev.attack]);
        sfx.hit(ev.attack === "A3", ev.crit); this.spark(ev.pos, ev.attack === "A3" ? 0.75 : ev.crit ? 0.65 : 0.45, ev.crit); this.stats.hitStops++; break;
      case "aggro": sfx.growl(); break;
      case "telegraph": sfx.telegraph(); break;
      case "pounce": sfx.pounce(); break;
      case "playerHit": {
        sfx.hurt();
        // recoil away from the attacker (which side of the body it came from)
        const e = this.sim?.enemies.find((x) => x.id === ev.enemy), cs = this.character.controller?.s;
        const rel = e && cs ? Math.atan2(Math.sin(Math.atan2(e.x - cs.x, e.z - cs.z) - cs.yaw), Math.cos(Math.atan2(e.x - cs.x, e.z - cs.z) - cs.yaw)) : 0;
        this.character.flinch(-Math.sin(rel));
        break;
      }
      case "death": this.character.skills.gain(ENERGY.kill); sfx.enemyDeath(); sfx.reward(); this.save(); break;
      case "levelUp": this.fx?.levelUp(this.here); sfx.levelUp(); this.save(); break;
      case "playerDeath": sfx.playerDeath(); this.character.frozen = true; this.save(); break;
      case "perfectDodge": this.character.skills.gain(ENERGY.perfect); sfx.perfect(); break;
      case "cast": sfx.cast(); break;
      case "bolt": sfx.bolt(); break;
      case "boltEnd": this.spark(ev.pos, ev.hit ? 0.55 : 0.3, false); break;
      case "snareWarn": sfx.cast(); break;
      case "snare": sfx.snare(); this.spark([ev.pos[0], ev.pos[1] + 0.4, ev.pos[2]], 0.9, false); break;
      case "skill":
        this.fx?.skill(ev.skill, ev.pos, ev.yaw);
        if (ev.skill === "moon") sfx.moon(); else if (ev.skill === "nova") { sfx.nova(); this.fovT = 0.35; }
        break;
      case "strike": this.fx?.strike(ev.pos, ev.r, ev.big); sfx.strike(ev.big); break;
      case "slamWarn": sfx.telegraph(); break;
      case "slam": this.fx?.slam(ev.pos, ev.r); sfx.slam(); break;
      case "howl": this.fx?.howl(ev.pos); sfx.howl(); break;
      case "summon": {
        const e = this.sim?.enemies.find((x) => x.id === ev.enemy);
        if (e && !this.views.some((v) => v.e === e)) this.addView(e);
        this.fx?.summon(ev.pos);
        break;
      }
      case "guardBreak": this.fx?.guardBreak(ev.pos); sfx.guardBreak(); break;
      case "playerRespawn": this.character.frozen = false; this.character.respawn(); this.hasPrev = false; break;
      default: break;
    }
  }

  save(): void {
    if (!this.sim) return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.sim.save())); this.stats.saves++; } catch { /* storage may be unavailable (private mode) */ }
  }

  /** start over: level 1, full health, every enemy back at its home */
  resetProgress(): void {
    const sim = this.sim;
    if (!sim) return;
    try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
    const p = sim.player;
    Object.assign(p, { level: 1, xp: 0, gold: 0, hp: BATTLE.baseHp, maxHp: BATTLE.baseHp, dead: false, deadFor: 0, invuln: 0, calm: 99, combo: 0, comboT: 0, kills: 0, deaths: 0, items: {}, perfect: 0, perfectDodges: 0, slow: 0 });
    sim.bolts.length = 0; sim.waves.length = 0; sim.strikes.length = 0; sim.judgeAt = null;
    this.character.skills.reset(); this.fx?.clear();
    for (const e of sim.enemies) {
      e.x = e.home[0]; e.z = e.home[1]; e.hp = e.def.hp; e.phase = "Idle"; e.t = 0; e.kx = e.kz = 0;
      e.chain = 0; e.howled = 0; e.guard = e.def.elite?.guard ?? 0;
      if (e.called) { e.phase = "Dead"; e.hp = 0; e.deadFor = 99; }
    }
    this.character.frozen = false;
  }

  private frame(dt: number, blade: { base: V3; tip: V3 }, co: CombatOut): void {
    const sim = this.sim, g = this.geo, ch = this.character;
    if (!sim || !g) return;
    const t0 = performance.now();
    const inGame = this.enabled && ch.playing && !ch.labStage;
    if (!this.hud && typeof document !== "undefined") {
      const host = document.getElementById("playHud");
      if (host) this.hud = new BattleHud(document, host);
    }
    this.hud?.setVisible(inGame);
    // B-008: bushes between the lens and the player / the enemies shrink out of the way
    if (this.sightFn) {
      const cs = ch.controller?.s, cam = this.scene.activeCamera;
      if (inGame && cs && cam && this.sightClear) {
        const en: [number, number][] = [];
        for (const e of sim.enemies) if (e.phase !== "Dead" && Math.hypot(e.x - cs.x, e.z - cs.z) < 22) en.push([e.x, e.z]);
        this.sightFn({ cam: [cam.globalPosition.x, cam.globalPosition.z], player: [cs.x, cs.z], enemies: en });
        this.sightOn = true;
      } else if (this.sightOn) { this.sightFn(null); this.sightOn = false; }
    }
    if (!inGame) {
      for (const v of this.views) { if (v.mesh.isEnabled()) v.mesh.setEnabled(false); if (v.ring.isEnabled()) v.ring.setEnabled(false); }
      ch.fxTimeScale = 1; ch.fovKick = 0;
      if (this.fxMesh?.isEnabled()) this.fxMesh.setEnabled(false);
      this.stats.ms = performance.now() - t0;
      return;
    }
    const now = performance.now();
    const real = this.lastReal ? Math.min(0.1, (now - this.lastReal) / 1000) : 0;
    this.lastReal = now;
    const cs = ch.controller!.s;
    const x0 = this.hasPrev ? this.px : cs.x, z0 = this.hasPrev ? this.pz : cs.z;
    if (this.hasPrev && dt > 1e-5) { this.pvx = (cs.x - this.px) / dt; this.pvz = (cs.z - this.pz) / dt; }
    this.px = cs.x; this.pz = cs.z; this.hasPrev = true;
    this.time += dt;
    // ---- swing sound, aim assist (a new swing turns the character towards the nearest enemy in front)
    if (co.attack && co.attack !== this.lastAttack) sfx.swing(co.attack === "A3");
    this.lastAttack = co.attack;
    cs.yaw = sim.assistYaw(cs.yaw, cs.x, cs.z, co, dt);
    // ---- dodge step: attacks pass through; a dodge at the last moment is a perfect dodge
    const dg = ch.dodgeOut;
    if (dg.started) { sfx.dodge(); sim.dodgeStarted(cs.x, cs.z, DODGE.invuln); }
    // ---- Stage 6 skills: the machine says when, the simulation does the damage, the batch draws it
    const sk = ch.skillOut;
    if (sk.started) { sim.skillStarted(sk.started); this.fx?.cast(sk.started, this.here); if (sk.started === "dash") sfx.dash(); else if (sk.started === "judge") sfx.judgeCast(); }
    if (sk.dash > 0 && !sk.started || sk.cut && sk.active === "dash") { sim.dashSweep(x0, z0, cs.x, cs.z, cs.y); this.fx?.dashTrail(x0, z0, cs.x, cs.z, cs.y); }
    if (sk.started === "dash") sim.dashSweep(x0, z0, cs.x, cs.z, cs.y);
    if (sk.released) sim.releaseSkill(sk.released, cs.x, cs.y, cs.z, cs.yaw);
    if (ch.skills.refused) { sfx.refuse(); this.hud?.refused(ch.skills.refused.id, ch.skills.refused.why); ch.skills.refused = null; }
    // ---- simulation
    sim.tickReal(real);
    sim.update({ dt, px: cs.x, py: cs.y, pz: cs.z, pyaw: cs.yaw, pvx: this.pvx, pvz: this.pvz, combat: co, blade, active: !this.passive, noBlade: !!sk.active && co.attack === SKILLS[sk.active].anim });
    for (const ev of sim.drain()) this.handle(ev);
    ch.fxTimeScale = sim.timeScale();
    // ---- camera shake (the follow camera sets the target fresh every frame, so this never drifts)
    if (sim.shake > 0) {
      const a = sim.shake * 0.07;
      this.camera.target.x += (Math.random() - 0.5) * a; this.camera.target.y += (Math.random() - 0.5) * a; this.camera.target.z += (Math.random() - 0.5) * a;
    }
    // the ultimate pulls the view wide, the dash a little; always eases back to the accepted camera
    this.fovT = Math.max(0, this.fovT - real);
    const fov = sim.judgeAt ? 9 : sk.dash > 0 ? 6 : this.fovT > 0 ? 4 : 0;
    ch.fovKick += (fov - ch.fovKick) * (1 - Math.exp(-(fov > ch.fovKick ? 7 : 4) * real));
    if (fov === 0 && ch.fovKick < 0.02) ch.fovKick = 0;
    this.drawFx(dt);
    // ---- enemies
    let shown = 0, skinned = 0;
    for (const v of this.views) {
      const e = v.e, d = e.def;
      const dist = Math.hypot(e.x - cs.x, e.z - cs.z);
      const gone = e.phase === "Dead" && e.deadFor > 4.8;
      const vis = !gone && dist < 60;
      if (v.mesh.isEnabled() !== vis) v.mesh.setEnabled(vis);
      const cst = d.caster;
      const warn = vis && (e.phase === "Telegraph" || e.phase === "Snare" || e.phase === "Slam");
      if (v.ring.isEnabled() !== warn) v.ring.setEnabled(warn);
      if (!vis) { v.pose = null; continue; }
      shown++;
      v.mesh.position.set(e.x, e.y, e.z);
      v.mesh.rotation.y = e.yaw;
      if (warn) {
        const snare = e.phase === "Snare" && cst;
        const slam = e.phase === "Slam" && d.elite;
        const k = Math.min(1, e.t / (snare ? cst.snareDelay : slam ? slam.slamDelay : sim.telegraphOf(e)));
        // a wolf's ring is under the wolf; a treant's is where its roots will come up (step out of it)
        if (snare) v.ring.position.set(e.tx, sim.enemies.length ? this.groundY(e.tx, e.tz) + 0.07 : e.y, e.tz);
        else v.ring.position.set(e.x, e.y + 0.06, e.z);
        const sc = snare ? cst.snareRadius * (1.15 - 0.15 * k) : slam ? slam.slamRadius * (0.55 + 0.45 * k) : (1.25 - 0.45 * k) * (d.elite ? 1.6 : 1);
        v.ring.scaling.set(sc, 1, sc);
        v.ringMat.alpha = 0.35 + 0.55 * k;
      }
      const f = (e.flash / 0.18) * (d.elite ? 0.4 : 1); // a big body flashing at full strength turns the screen red
      const glow = cst && (e.phase === "Cast" || e.phase === "Snare") ? 0.16 * Math.min(1, e.t / cst.castTime) * (0.8 + 0.2 * Math.sin(this.time * 30)) : 0;
      const rage = d.elite && e.phase !== "Dead" && sim.enraged(e) ? 0.07 + 0.04 * Math.sin(this.time * 7) : 0;
      v.mat.emissiveColor.set(0.9 * f + rage + (e.phase === "Telegraph" || e.phase === "Slam" ? 0.1 * Math.min(1, e.t / d.telegraph) : 0), 0.25 * f + glow, 0.15 * f + glow * 0.3 + rage * 0.15);
      // far wolves animate at half rate
      if (dist > 22 && (v.skip = (v.skip + 1) % 2) === 1 && v.pose) continue;
      const dur = e.phase === "Telegraph" ? sim.telegraphOf(e) : e.phase === "Howl" ? d.elite?.howlTime ?? 0 : e.phase === "Slam" ? d.elite?.slamDelay ?? 0 : e.phase === "Pounce" ? d.pounceTime : e.phase === "Recover" ? d.recover : e.phase === "Stagger" ? BATTLE.stagger * (cst ? 2.2 : 1) : e.phase === "Down" ? e.downFor : e.phase === "Cast" && cst ? cst.castTime : e.phase === "Snare" && cst ? cst.snareDelay : 0;
      const target = v.poseFn({ phase: e.phase, t: e.t, dur, travel: e.travel, speed: e.speed, time: this.time, seed: v.seed, deadFor: e.deadFor });
      if (!v.pose) v.pose = target;
      else blendWolfPose(v.pose, target, 1 - Math.exp(-(e.phase === "Pounce" || e.phase === "Stagger" ? 30 : 16) * Math.max(dt, 1e-4)));
      skinWolf(v.geo, v.pose, v.P, v.N);
      v.mesh.updateVerticesData(VertexBuffer.PositionKind, v.P, false, false);
      v.mesh.updateVerticesData(VertexBuffer.NormalKind, v.N, false, false);
      skinned++;
    }
    this.stats.shownEnemies = shown; this.stats.skinned = skinned;
    // ---- seed bolts (pooled glowing darts), slowed movement while snared
    for (let i = 0; i < Math.max(this.bolts.length, sim.bolts.length); i++) {
      const b = sim.bolts[i];
      let m = this.bolts[i];
      if (b && !m && this.bolts.length < 8) {
        const mesh = new Mesh(`fx:bolt:${i}`, this.scene);
        const vd = new VertexData();
        vd.positions = [0, 0, 0.42, 0.13, 0, 0, 0, 0.13, 0, -0.13, 0, 0, 0, -0.13, 0, 0, 0, -0.3];
        vd.indices = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 5, 2, 1, 5, 3, 2, 5, 4, 3, 5, 1, 4];
        vd.normals = [0, 0, 1, 1, 0, 0, 0, 1, 0, -1, 0, 0, 0, -1, 0, 0, 0, -1];
        vd.applyToMesh(mesh, false);
        if (!this.boltMat) {
          const bm = (this.boltMat = new StandardMaterial("fx:boltMat", this.scene));
          bm.disableLighting = true; bm.emissiveColor = new Color3(0.55, 1, 0.5); bm.diffuseColor = new Color3(0, 0, 0); bm.specularColor = new Color3(0, 0, 0); bm.backFaceCulling = false;
        }
        mesh.material = this.boltMat; mesh.isPickable = false; mesh.alwaysSelectAsActiveMesh = true;
        this.register(mesh, false);
        m = { mesh, id: 0 };
        this.bolts.push(m);
      }
      if (!m) continue;
      if (b) {
        if (!m.mesh.isEnabled()) m.mesh.setEnabled(true);
        m.mesh.position.set(b.x, b.y, b.z);
        m.mesh.rotation.y = Math.atan2(b.vx, b.vz);
        m.mesh.rotation.z = this.time * 14;
      } else if (m.mesh.isEnabled()) m.mesh.setEnabled(false);
    }
    ch.moveScale = sim.player.slow > 0 ? 0.45 : 1;
    // ---- hit flashes
    for (const s of this.sparks) {
      if (s.t >= s.dur) { if (s.mesh.isEnabled()) s.mesh.setEnabled(false); continue; }
      s.t += real > 0 ? real : dt;
      const k = Math.min(1, s.t / s.dur), sc = s.size * (0.5 + 1.1 * Math.sqrt(k));
      s.mesh.scaling.set(sc, sc, sc);
      s.mat.alpha = 1 - k * k;
    }
    // ---- HUD, periodic save
    if (this.hud) {
      const el = this.scene.getEngine().getRenderingCanvas();
      this.target = sim.softTarget(cs.yaw, cs.x, cs.z, 5);
      this.hud.update(real > 0 ? real : dt, sim, ch.dodge.stamina / DODGE.stamina, ch.skills, this.target, this.project, el?.clientWidth ?? window.innerWidth, el?.clientHeight ?? window.innerHeight);
    }
    this.saveT += real;
    if (this.saveT > 20) { this.saveT = 0; this.save(); }
    this.stats.frames++;
    this.stats.ms = performance.now() - t0;
  }

  /** for tests and diagnostics */
  info(): Record<string, unknown> {
    const sim = this.sim;
    if (!sim) return { ready: false };
    const ch0 = this.character.skills;
    const cs = this.character.controller?.s;
    return {
      ready: true, player: { ...sim.player, items: { ...sim.player.items } }, hitStop: sim.hitStop, shake: sim.shake, timeScale: this.character.fxTimeScale, frozen: this.character.frozen, dodge: { stamina: this.character.dodge.stamina, count: this.character.dodge.count, refused: this.character.dodge.refused, active: this.character.dodge.active }, slowMo: sim.slowMo,
      skills: { energy: ch0.energy, cd: { ...ch0.cd }, count: { ...ch0.count }, active: ch0.active }, waves: sim.waves.length, strikes: sim.strikes.length, judge: sim.judgeAt !== null, fovKick: this.character.fovKick,
      bolts: sim.bolts.length, slow: sim.player.slow,
      enemies: sim.enemies.map((e) => ({ id: e.id, kind: e.def.kind, x: e.x, y: e.y, z: e.z, yaw: e.yaw, hp: e.hp, maxHp: e.def.hp, phase: e.phase, t: e.t, guard: e.guard, called: e.called, dist: cs ? Math.hypot(e.x - cs.x, e.z - cs.z) : -1, home: e.home })),
      target: this.target?.id ?? null, packs: this.packCentres, stats: { ...this.stats }, hud: this.hud ? { ...this.hud.stats } : null, sfx: { ...sfxState }, save: (() => { try { return localStorage.getItem(SAVE_KEY); } catch { return null; } })(),
      defs: ENEMIES,
    };
  }

  dispose(): void {
    for (const v of this.views) { this.unregister(v.mesh); this.unregister(v.ring); v.mesh.dispose(); v.ring.dispose(); v.mat.dispose(); v.ringMat.dispose(); }
    for (const s of this.sparks) { this.unregister(s.mesh); s.mesh.dispose(); s.mat.dispose(); }
    if (this.fxMesh) { this.unregister(this.fxMesh); this.fxMesh.material?.dispose(); this.fxMesh.dispose(); this.fxMesh = null; }
    this.views = []; this.sparks = [];
    if (this.character.afterFrame) this.character.afterFrame = null;
  }
}
