/**
 * Stage 4 — character runtime (Babylon side). Loads the optimised GLBs, creates the PBR materials (KTX2 through the
 * shared TextureCache), and every frame: controller → animator → joint TransformNodes, equipment sockets, cape
 * cloth → dynamic mesh, follow camera. All behaviour lives in the pure modules (unit-tested); this file only
 * exchanges data with the scene. Model space is mapped to the world by the loader's "__root__" node, whose world
 * matrix is read back from Babylon (never assumed).
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Observer } from "@babylonjs/core/Misc/observable";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CombatMachine, HitTracker, type CombatOut } from "./combat.ts";
import { DodgeMachine, type DodgeOut } from "../battle/dodge.ts";
import { SkillMachine, type SkillId, type SkillOut } from "../battle/skills.ts";
import type { TextureCache, TexRequest } from "../lab/textureCache.ts";
import { Skeleton, SkinnedPoint, type RigJson } from "./skeleton.ts";
import { Animator, type FitJson } from "./animator.ts";
import { WeaponMachine, type WeaponPose } from "./weapon.ts";
import { CapeSim, CAPE_TIERS, capeMesh, fillCapeMesh, type CapeJson, type CapeMesh, type Capsule, type CapeTierId } from "./cape.ts";
import { CharacterController, FollowCamera, planarFrame, CAM, airborne, type JumpKind, type JumpStyle, type WorldQuery, type MoveInput } from "./controller.ts";
import { type M4, type V3, mInvAffine, mMul, mPoint, mPos, mRot } from "./mathx.ts";

interface TexMeta { ktx2?: string; fallback: string; bytes?: number; levels?: number }
export interface CharacterManifest {
  version: number;
  character: { glb: string; rig: string; fit: string; textures: Record<"albedo" | "normal" | "orm", TexMeta>; triangles: number[] };
  sword: { glb: string; textures: Record<"albedo" | "normal" | "orm", TexMeta>; triangles: number[] };
  scabbard: { glb: string; textures: Record<"albedo" | "normal" | "orm", TexMeta>; triangles: number[] };
  cape: { json: string; textures: Record<"albedo" | "normal" | "orm", TexMeta> };
  spawn: { x: number; z: number; yawDeg: number };
}

export type AnimOverride = "auto" | "idle" | "walk" | "run" | "strafeL" | "strafeR" | "back" | "turn";
export interface CharacterInfo {
  loaded: boolean;
  status: string;
  active: boolean;
  playing: boolean;
  lod: number;
  lodMode: "auto" | 0 | 1 | 2;
  triangles: { character: number; cape: number; sword: number; scabbard: number; total: number };
  bones: number;
  pos: [number, number, number];
  yawDeg: number;
  speed: number;
  blocked: string;
  onDeck: boolean;
  weapon: string;
  jump: { phase: string; vy: number; air: number; count: number; airWeight: number; crouch: number; tuck: number; grounded: boolean;
    /** Stage 4-R2 read-outs */
    kind: string; style: string; t: number; tti: number; apex: number; landSpeed: number; layer: number; footIK: number; lead: number; u: number; prep: number; pelvisDy: number; lean: number; locked: [boolean, boolean]; pelvisY: number };
  combat: { phase: string; attack: string | null; u: number; active: boolean; weight: number; queued: boolean; busy: boolean; count: Record<string, number>; hits: Record<string, number>; dummy: boolean; trail: { shown: number; maxSegments: number; shownWhileInactive: number; on: boolean }; bladeTip: number[]; body: { twist: number; chestTurn: number; elbow: number; reach: number; wristSwing: number; wristTwist: number; bladeErr: number; footLag: number[] } };
  fade: string[];
  swordParent: string;
  anim: { phase: number; weights: Record<string, number>; slidePerM: number; reachError: number; swordReachError: number; pelvisOffset: number; footIK: boolean; override: AnimOverride; speedScale: number };
  cape: { tier: CapeTierId; physics: boolean; stretch: number; penetration: number; meanSpeed: number; resets: number; nanResets: number; teleportResets: number; steps: number; hemBackM: number; windScale: number };
  camera: { dist: number; pitchDeg: number; yawDeg: number; hit: string; fovYDeg: number; fovXDeg: number; fovDefinition: string };
  timeMs: { anim: number; cape: number; total: number };
  texturesReady: boolean;
  nonFinite: number;
  debug: { skeleton: boolean; wire: boolean; sockets: boolean; proxies: boolean; capeGrid: boolean; normalMap: boolean };
  modelToWorldDet: number;
}

const CORE = /upperBack|midBack|lowerBack|pelvis|thigh|calf|pauldron|scabbard/;

export type CharLoadStage = "idle" | "model" | "equipment" | "animation" | "ready" | "failed";

/** LOD set that casts the shadows (see applyLod) */
const SHADOW_LOD = 2;
const MAIN_LAYER = 0x0fffffff;
const SHADOW_ONLY_LAYER = 0x10000000;
// Camera.FOVMODE_VERTICAL_FIXED / FOVMODE_HORIZONTAL_FIXED
const FOV_VERTICAL_FIXED = 0;
const FOV_HORIZONTAL_FIXED = 1;

const stickHeld = (x: number, y: number): boolean => Math.hypot(x, y) > 0.3;

export class CharacterSystem {
  loaded = false;
  status = "未載入";
  playing = false;
  private active = false;
  private manifest: CharacterManifest | null = null;
  private skel: Skeleton | null = null;
  anim: Animator | null = null;
  readonly weapon = new WeaponMachine();
  private wpose: WeaponPose = this.weapon.pose();
  controller: CharacterController | null = null;
  follow: FollowCamera | null = null;
  private cape: CapeSim | null = null;
  private capeJson: CapeJson | null = null;
  private capeMeshes: { data: CapeMesh; mesh: Mesh }[] = [];
  private capeBind: SkinnedPoint[] = [];
  private capeTargets = new Float64Array(0);
  private capeOut = 1;
  capeTier: CapeTierId = "medium";
  private root: TransformNode | null = null;
  private modelRoot: TransformNode | null = null;
  private joints: (TransformNode | null)[] = [];
  private lods: Mesh[] = [];
  private swordHolder: TransformNode | null = null;
  private scabbardHolder: TransformNode | null = null;
  private swordLods: Mesh[] = [];
  private scabLods: Mesh[] = [];
  private readonly meshes: Mesh[] = [];
  private readonly materials: PBRMaterial[] = [];
  private readonly acquired: Texture[] = [];
  private normalTex = new Map<PBRMaterial, Texture>();
  private obs: Observer<Scene> | null = null;
  private world: WorldQuery | null = null;
  input: MoveInput = { x: 0, y: 0, run: false, camYaw: 0 };
  // ---- Stage 4-R1: jump / attack
  readonly combat = new CombatMachine();
  combatOut: CombatOut = this.combat.out();
  private jumpPressed = false;
  private attackPressed = false;
  /** sword trail on / off and how many blade samples it keeps (quality tier) */
  trailEnabled = true;
  private trailMax = 12;
  private trailMesh: Mesh | null = null;
  private trailHist: { b: V3; t: V3; age: number }[] = [];
  private trailPos = new Float32Array(0);
  private trailCol = new Float32Array(0);
  trailStats = { shown: 0, maxSegments: 0, shownWhileInactive: 0 };
  /** Character Lab: test dummy for the hit sweep */
  private dummy: Mesh | null = null;
  private dummyMat: StandardMaterial | null = null;
  private dummyFlash = 0;
  private readonly hitTracker = new HitTracker();
  hits = { total: 0, A1: 0, A2: 0, A3: 0 };
  /** jump button: one press, consumed by the next frame */
  pressJump(): void { this.jumpPressed = true; }
  /** attack button: one press, consumed by the next frame */
  pressAttack(): void { this.attackPressed = true; }
  /** soft occluders the follow camera wants faded this frame (tree crowns, banners, roof) */
  /** slow motion for screenshots of short moments (tests only; 1 in the game) */
  debugTimeScale = 1;
  /** Stage 5: game-feel clock (hit stop); 1 outside a hit. Scales the same clock as everything else in the frame. */
  fxTimeScale = 1;
  /** Stage 5: no movement / jump / attack input while true (defeated, cut-scenes); animation and physics go on */
  frozen = false;
  /** Stage 5.4: movement speed multiplier from the battle (snared by roots); 1 = normal */
  moveScale = 1;
  /** Stage 5.1: dodge step (root motion through the controller's lunge input; see battle/dodge.ts) */
  readonly dodge = new DodgeMachine();
  dodgeOut: DodgeOut = { active: false, started: false, back: false, speed: 0, k: 0, invulnerable: false };
  private dodgePressed = false;
  /** Stage 6: active skills (energy, cooldowns, cast timing; effects are resolved by the battle system) */
  readonly skills = new SkillMachine();
  skillOut: SkillOut = { active: null, started: null, cut: null, released: null, dash: 0 };
  /** Stage 6: extra degrees of field of view while a big skill goes off (0 = the accepted camera) */
  fovKick = 0;
  pressSkill(id: SkillId): void { if (this.playing && !this.labStage && !this.frozen) this.skills.press(id); }
  /** Stage 5.3: body reaction (dodge crouch / lean, flinch when hit), smoothed; see Animator.reactLayer */
  private react = { crouch: 0, lean: 0, side: 0 };
  private flinchT = 0;
  private flinchSide = 0;
  /** the character has just been hit: a short recoil (`side` −1…1: which way the blow pushes the body) */
  flinch(side = 0): void { this.flinchT = 0.36; this.flinchSide = Math.max(-1, Math.min(1, side)); }
  pressDodge(): void { this.dodgePressed = true; }
  /** Stage 5: called at the end of every character frame with the frame's (scaled) dt, the blade in world space and the combat state */
  afterFrame: ((dt: number, blade: { base: V3; tip: V3 }, co: CombatOut) => void) | null = null;
  /** camera-occlusion fading (R1.3); off only for before/after comparison */
  fadeEnabled = true;
  fadeIds(): string[] { return this.fadeEnabled && this.playing && this.follow ? this.follow.s.fade : []; }
  setDummy(on: boolean): boolean {
    if (!this.loaded || !this.controller) return false;
    if (on && !this.dummy) {
      const d = CreateCylinder("char:lab:dummy", { height: 1.7, diameterTop: 0.22, diameterBottom: 0.3, tessellation: 10 }, this.scene);
      const m = new StandardMaterial("char:lab:dummyMat", this.scene);
      m.diffuseColor = new Color3(0.45, 0.33, 0.2);
      m.specularColor = new Color3(0.05, 0.05, 0.05);
      d.material = m;
      d.isPickable = false;
      this.dummy = d; this.dummyMat = m;
    }
    if (this.dummy) {
      const c = this.controller.s, yaw = c.yaw;
      // one sword-length in front of the character
      const x = c.x + Math.sin(yaw) * 1.15, z = c.z + Math.cos(yaw) * 1.15;
      this.dummy.position.set(x, (this.world?.height(x, z) ?? c.y) + 0.85, z);
      this.dummy.setEnabled(on && this.active);
    }
    this.hits = { total: 0, A1: 0, A2: 0, A3: 0 };
    return on;
  }
  dummyOn(): boolean { return !!this.dummy && this.dummy.isEnabled(); }
  lodMode: "auto" | 0 | 1 | 2 = "auto";
  private lod = 0;
  animOverride: AnimOverride = "auto";
  animSpeed = 1;
  private dbg = { skeleton: false, wire: false, sockets: false, proxies: false, capeGrid: false, normalMap: true, jumpMarkers: false };
  private dbgNodes: { skel: LinesMesh | null; grid: LinesMesh | null; sockets: Mesh[]; proxies: Mesh[]; jump: Mesh[] } = { skel: null, grid: null, sockets: [], proxies: [], jump: [] };
  // ---- Stage 4-R2 Character Lab jump tools (none of these exist outside the Lab)
  /** kind of jump the Lab button makes ("auto" = from the speed, as in the game) */
  labJumpKind: JumpKind | "auto" = "auto";
  /** paused: nothing moves until `stepFrame()` */
  paused = false;
  private stepOnce = false;
  /** distance the Lab's on-the-spot character would have travelled (walking / running jumps on a treadmill) */
  private labTravel = 0;
  private t = { anim: 0, cape: 0, total: 0 };
  private nonFinite = 0;
  private savedCam: { alpha: number; beta: number; radius: number; target: Vector3; lower: number | null } | null = null;
  private turntable = 0;
  private windT = 0;
  /** overrides the controller in the Character Lab (stand still, optional turntable) */
  labStage = false;

  constructor(
    private readonly scene: Scene,
    private readonly cache: TextureCache,
    private readonly baseUrl: string,
    private readonly register: (m: Mesh, cast: boolean) => void,
    private readonly unregister: (m: Mesh) => void,
    private readonly camera: ArcRotateCamera,
    private readonly wind: () => V3,
  ) {}

  private tex(f: TexMeta, kind: TexRequest["kind"]): Texture {
    const req: TexRequest = { url: `${this.baseUrl}${f.ktx2 ?? f.fallback}`, kind, fallbackUrl: `${this.baseUrl}${f.fallback}` };
    if (f.ktx2 && f.levels !== undefined) req.levels = f.levels;
    // KTX2 (compressed) data cannot be flipped at upload, PNG / JPG fallbacks are (invertY). The mesh UVs follow the
    // flipped (v up) convention, so the compressed textures are sampled through a v-mirroring texture matrix.
    if (f.ktx2) req.vScale = -1;
    if (f.bytes !== undefined) req.fileBytes = f.bytes;
    const t = this.cache.acquire(req);
    this.acquired.push(t);
    return t;
  }

  private material(name: string, t: Record<"albedo" | "normal" | "orm", TexMeta>, gltfTangents = true): PBRMaterial {
    const m = new PBRMaterial(`char:${name}`, this.scene);
    m.albedoTexture = this.tex(t.albedo, "color");
    const n = this.tex(t.normal, "normal");
    m.bumpTexture = n;
    this.normalTex.set(m, n);
    m.metallicTexture = this.tex(t.orm, "data");
    m.useAmbientOcclusionFromMetallicTextureRed = true;
    m.useRoughnessFromMetallicTextureGreen = true;
    m.useMetallnessFromMetallicTextureBlue = true;
    m.metallic = 1;
    m.roughness = 1;
    // GLB meshes carry glTF vertex tangents and sit under the loader's mirrored root: same normal-map handedness
    // setting the Babylon glTF loader applies in a left-handed scene
    if (gltfTangents) m.invertNormalMapX = true;
    // the Tripo sources are double-sided; the meshes sit under a mirrored loader root
    m.backFaceCulling = false;
    this.materials.push(m);
    return m;
  }

  /** what the loader is doing (drives the entry screen — real stages, not a timer) */
  loadStage: CharLoadStage = "idle";
  /** set when load() failed: the stage, the reason and the asset that was being fetched */
  loadError: { stage: CharLoadStage; message: string; asset: string } | null = null;
  /** asset currently being fetched */
  private currentAsset = "";
  /** appended to the JSON data files so a new build never reads a cached copy written for an older one */
  assetVersion = "";

  private async json<T>(path: string): Promise<T> {
    this.currentAsset = path;
    const url = `${this.baseUrl}${path}${this.assetVersion ? `?v=${encodeURIComponent(this.assetVersion)}` : ""}`;
    let r: Response;
    try {
      r = await fetch(url);
    } catch (e) {
      this.currentAsset = path; // several JSON files load in parallel: name the one that failed
      throw new Error(`無法下載 ${path}（${String(e)}）`);
    }
    if (!r.ok) {
      this.currentAsset = path;
      throw new Error(`${path} 回應 HTTP ${r.status}`);
    }
    try {
      return JSON.parse(await r.text()) as T;
    } catch (e) {
      this.currentAsset = path;
      throw new Error(`${path} 不是有效的 JSON（${String(e)}）`);
    }
  }

  private async glb(path: string): Promise<{ root: TransformNode; meshes: Mesh[]; nodes: TransformNode[] }> {
    this.currentAsset = path;
    await import("@babylonjs/loaders/glTF/2.0");
    const { SceneLoader } = await import("@babylonjs/core/Loading/sceneLoader");
    const i = path.lastIndexOf("/");
    let c;
    try {
      c = await SceneLoader.LoadAssetContainerAsync(`${this.baseUrl}${path.slice(0, i + 1)}`, path.slice(i + 1), this.scene);
    } catch (e) {
      this.currentAsset = path;
      throw new Error(`無法載入模型 ${path}（${e instanceof Error ? e.message : String(e)}）`);
    }
    c.addAllToScene();
    for (const m of c.materials) m.dispose(); // replaced by our own PBR materials
    const meshes = c.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
    for (const m of meshes) {
      // project convention: textures are loaded bottom-up (v up) → flip the glTF v coordinate once
      const uv = m.getVerticesData(VertexBuffer.UVKind);
      if (uv) {
        for (let k = 1; k < uv.length; k += 2) uv[k] = 1 - uv[k]!;
        m.setVerticesData(VertexBuffer.UVKind, uv, false);
      }
      m.isPickable = false;
    }
    return { root: c.meshes[0] as unknown as TransformNode, meshes, nodes: c.transformNodes };
  }

  async load(world: WorldQuery): Promise<void> {
    if (this.loaded) return;
    this.loadError = null;
    this.loadStage = "model";
    this.status = "載入中";
    try {
      await this.loadInner(world);
      this.loadStage = "ready";
    } catch (e) {
      const stage = this.loadStage;
      const err = { stage, message: e instanceof Error ? e.message : String(e), asset: this.currentAsset };
      // no half-built character in the scene
      try { this.release(); } catch { /* best effort */ }
      this.loadError = err;
      this.status = `載入失敗：${err.message}`;
      this.loadStage = "failed";
      throw e;
    }
  }

  private async loadInner(world: WorldQuery): Promise<void> {
    this.world = world;
    const M = await this.json<CharacterManifest>("assets/characters/character-manifest.json");
    this.manifest = M;
    const [rig, fit, capeJ] = await Promise.all([this.json<RigJson>(M.character.rig), this.json<FitJson>(M.character.fit), this.json<CapeJson>(M.cape.json)]);
    this.skel = new Skeleton(rig);
    this.anim = new Animator(this.skel, fit);
    this.controller = new CharacterController(world);
    this.follow = new FollowCamera(world);
    // --- character
    const ch = await this.glb(M.character.glb);
    this.root = new TransformNode("char:root", this.scene);
    this.modelRoot = ch.root;
    ch.root.parent = this.root;
    const byName = new Map(ch.nodes.map((n) => [n.name, n]));
    this.joints = this.skel.names.map((n) => byName.get(n) ?? null);
    const missing = this.joints.filter((j) => !j).length;
    if (missing) throw new Error(`character rig: ${missing} joint nodes missing in the GLB`);
    const mat = this.material("adventurer", M.character.textures);
    this.lods = [0, 1, 2].map((i) => ch.meshes.find((m) => m.name.includes(`LOD${i}`))!).filter(Boolean);
    if (this.lods.length !== 3) throw new Error("character GLB: LOD meshes not found");
    for (const [li, m] of this.lods.entries()) {
      m.material = mat;
      // the bind-pose bounds are widened so strides, the sword arm and slopes never get the mesh frustum-culled
      const bb = m.getBoundingInfo().boundingBox;
      m.buildBoundingInfo(bb.minimum.subtract(new Vector3(0.7, 0.3, 0.9)), bb.maximum.add(new Vector3(0.7, 0.3, 0.9)));
      this.add(m, li === SHADOW_LOD);
    }
    // --- sword / scabbard: geometry re-parented under holders that live in model space (under the loader root)
    const equip = async (name: string, spec: CharacterManifest["sword"]) => {
      const g = await this.glb(spec.glb);
      const holder = new TransformNode(`char:${name}`, this.scene);
      holder.parent = this.modelRoot;
      holder.rotationQuaternion = Quaternion.Identity();
      const m = this.material(name, spec.textures);
      const lods = [0, 1, 2].map((i) => g.meshes.find((x) => x.name.includes(`LOD${i}`))!).filter(Boolean);
      for (const [li, x] of lods.entries()) {
        x.parent = holder;
        x.material = m;
        this.add(x, li === SHADOW_LOD);
      }
      g.root.dispose(true, false);
      return { holder, lods };
    };
    this.loadStage = "equipment";
    const sw = await equip("sword", M.sword);
    const sc = await equip("scabbard", M.scabbard);
    this.swordHolder = sw.holder; this.swordLods = sw.lods;
    this.scabbardHolder = sc.holder; this.scabLods = sc.lods;
    // --- cape: dynamic meshes (world space, positioned at the character root)
    this.loadStage = "animation";
    this.currentAsset = M.cape.json;
    this.capeJson = capeJ;
    this.cape = new CapeSim(capeJ);
    this.capeBind = capeJ.rest.map((p, i) => new SkinnedPoint(this.skel!, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
    this.capeTargets = new Float64Array(this.cape.n * 3);
    const cmat = this.material("cape", M.cape.textures, false);
    cmat.backFaceCulling = false;
    for (const sub of [3, 2, 1]) {
      const data = capeMesh(capeJ, sub);
      const mesh = new Mesh(`char:cape:lod${3 - sub}`, this.scene);
      const vd = new VertexData();
      vd.positions = data.positions;
      vd.normals = data.normals;
      vd.uvs = data.uvs;
      vd.indices = data.indices;
      vd.applyToMesh(mesh, true);
      mesh.material = cmat;
      mesh.isPickable = false;
      mesh.buildBoundingInfo(new Vector3(-1.8, -0.4, -1.8), new Vector3(1.8, 2.4, 1.8));
      this.add(mesh, 3 - sub === SHADOW_LOD);
      this.capeMeshes.push({ data, mesh });
    }
    this.respawn();
    this.obs = this.scene.onBeforeRenderObservable.add(() => this.frame());
    this.scene.getEngine().onContextRestoredObservable.add(() => this.cape?.reset(this.capeTargets));
    this.loaded = true;
    this.status = "已載入";
    this.applyLod();
    this.setActive(this.active);
  }

  private add(m: Mesh, cast: boolean): void {
    this.register(m, cast);
    this.meshes.push(m);
  }

  allMeshes(): Mesh[] {
    return this.meshes;
  }

  texturesReady(): boolean {
    return this.acquired.every((t) => this.cache.isReady(t));
  }

  /** last frame's CPU time of the character update (ms) */
  timings(): { anim: number; cape: number; total: number } {
    return this.t;
  }

  /** set by the lab: world detail that depends on the play camera */
  onPlayingChanged: () => void = () => {};

  /** Character Lab / tests: the camera stays in front of the spawn heading (on the road, clear of foliage) and the
   * character turns so the camera sees it from `rel` (0 = front, π/2 = its left, π = back) */
  labView(rel: number): number {
    const y0 = ((this.manifest?.spawn.yawDeg ?? 0) * Math.PI) / 180;
    if (this.controller) this.controller.s.yaw = y0 + rel;
    this.needCapeReset = true;
    this.camera.inertialAlphaOffset = 0;
    this.camera.alpha = Math.PI / 2 - y0;
    return this.camera.alpha;
  }

  /** play camera field of view: CAM.fovDeg measured horizontally in landscape (vertically in portrait) */
  playFovDeg: number = CAM.fovDeg;
  private savedFov: { fov: number; mode: number } | null = null;
  private applyPlayFov(): void {
    const c = this.camera, e = this.scene.getEngine();
    const landscape = e.getRenderWidth() >= e.getRenderHeight();
    c.fovMode = landscape ? FOV_HORIZONTAL_FIXED : FOV_VERTICAL_FIXED;
    c.fov = ((this.playFovDeg + this.fovKick) * Math.PI) / 180;
  }

  /** Character Lab: put the orbit camera at an angle measured from the character's front (0 = front, π/2 = its left, π = back) */
  orbitFrom(rel: number): number {
    const a = Math.PI / 2 - (this.controller?.s.yaw ?? 0) + rel;
    this.camera.inertialAlphaOffset = 0;
    this.camera.alpha = a;
    return a;
  }

  /**
   * Stage 4-R1.6 sword trail: a ribbon between the last few blade positions, only while the blade is live, cool
   * white, additive-looking alpha that dies out towards the tail and after the cut. One small dynamic mesh.
   */
  private updateTrail(dt: number, co: CombatOut, blade: { base: V3; tip: V3 }): void {
    const N = this.trailMax, h = this.trailHist;
    for (const s of h) s.age += dt;
    const LIFE = 0.16;
    while (h.length && h[0]!.age > LIFE) h.shift();
    if (co.active && this.trailEnabled && this.wpose.parent === "hand") {
      // the outer 70 % of the blade draws the arc
      const b: V3 = [blade.base[0] + (blade.tip[0] - blade.base[0]) * 0.3, blade.base[1] + (blade.tip[1] - blade.base[1]) * 0.3, blade.base[2] + (blade.tip[2] - blade.base[2]) * 0.3];
      h.push({ b, t: blade.tip, age: 0 });
      while (h.length > N) h.shift();
    }
    const show = h.length >= 2 && this.trailEnabled;
    if (!this.trailMesh) {
      if (!show) return;
      const MAXN = 16;
      const mesh = new Mesh("char:trail", this.scene);
      this.trailPos = new Float32Array(MAXN * 2 * 3);
      this.trailCol = new Float32Array(MAXN * 2 * 4);
      const idx: number[] = [];
      for (let i = 0; i < MAXN - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      const vd = new VertexData();
      vd.positions = this.trailPos;
      vd.colors = this.trailCol;
      vd.indices = idx;
      vd.applyToMesh(mesh, true);
      const m = new StandardMaterial("char:trailMat", this.scene);
      m.disableLighting = true;
      m.emissiveColor = new Color3(0.86, 0.94, 1.0);
      m.diffuseColor = new Color3(0, 0, 0);
      m.specularColor = new Color3(0, 0, 0);
      m.backFaceCulling = false;
      m.disableDepthWrite = true;
      mesh.hasVertexAlpha = true;
      mesh.useVertexColors = true;
      mesh.material = m;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.receiveShadows = false;
      this.trailMesh = mesh;
    }
    const mesh = this.trailMesh;
    mesh.setEnabled(show && this.active);
    if (!show) return;
    const P = this.trailPos, C = this.trailCol, n = h.length, MAXN = P.length / 6;
    for (let i = 0; i < MAXN; i++) {
      const s = h[Math.min(i, n - 1)]!;
      P.set(s.b, i * 6); P.set(s.t, i * 6 + 3);
      // newest sample brightest; the base edge is fainter than the tip edge
      const a = i < n ? Math.max(0, 1 - s.age / LIFE) * (0.25 + 0.75 * (i / Math.max(1, n - 1))) : 0;
      C.set([0.86, 0.94, 1, 0.1 * a], i * 8); C.set([0.9, 0.97, 1, 0.5 * a], i * 8 + 4);
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, P, false, false);
    mesh.updateVerticesData(VertexBuffer.ColorKind, C, false, false);
    this.trailStats.shown++;
    this.trailStats.maxSegments = Math.max(this.trailStats.maxSegments, n - 1);
    if (!co.active && !h.some((s) => s.age < LIFE)) this.trailStats.shownWhileInactive++;
  }

  /** test hit detection against the Character Lab dummy: one hit per swing, flash on contact */
  private updateHits(dt: number, co: CombatOut, blade: { base: V3; tip: V3 }): void {
    if (this.dummyFlash > 0 && this.dummyMat) {
      this.dummyFlash = Math.max(0, this.dummyFlash - dt);
      const f = this.dummyFlash / 0.25;
      this.dummyMat.emissiveColor.set(0.9 * f, 0.35 * f, 0.1 * f);
    }
    const d = this.dummy, cs = this.controller?.s;
    const on = !!d && d.isEnabled();
    const p = d?.position;
    const target = on && p ? { a: [p.x, p.y - 0.85, p.z] as V3, b: [p.x, p.y + 0.85, p.z] as V3, r: 0.15 } : null;
    const hit = this.hitTracker.update(co, blade, target, cs ? [cs.x, cs.y + 1.4, cs.z] : null);
    if (hit) {
      this.hits.total++;
      this.hits[hit]++;
      this.dummyFlash = 0.25;
    }
  }

  replaceTexture(o: Texture, n: Texture): void {
    // the replacement is the PNG / JPG fallback (flipped at upload): no v mirroring
    if (this.acquired.includes(o)) n.vScale = 1;
    for (const m of this.materials) {
      if (m.albedoTexture === o) m.albedoTexture = n;
      if (m.bumpTexture === o) m.bumpTexture = n;
      if (m.metallicTexture === o) m.metallicTexture = n;
      if (this.normalTex.get(m) === o) this.normalTex.set(m, n);
    }
    const k = this.acquired.indexOf(o);
    if (k >= 0) this.acquired[k] = n;
  }

  /** the forest area is shown (the character exists only there) */
  setActive(on: boolean): void {
    this.active = on;
    if (!this.loaded) return;
    for (const m of this.meshes) m.setEnabled(on);
    if (on) this.applyLod();
    if (!on) { this.trailMesh?.setEnabled(false); this.dummy?.setEnabled(false); }
    if (!on && this.playing) this.setPlaying(false);
  }

  respawn(): void {
    if (!this.controller || !this.manifest || !this.follow) return;
    const s = this.manifest.spawn;
    this.controller.teleport(s.x, s.z, (s.yawDeg * Math.PI) / 180);
    this.follow.snap(this.controller.s);
    this.weapon.reset(false);
    this.wpose = this.weapon.pose();
    this.anim?.reset();
    this.combat.reset();
    this.combatOut = this.combat.out();
    this.jumpPressed = this.attackPressed = this.dodgePressed = false;
    this.dodge.reset();
    this.skills.cancel();
    this.trailHist.length = 0;
    this.needCapeReset = true;
  }
  private needCapeReset = true;

  teleport(x: number, z: number, yawDeg = 0): void {
    if (!this.controller || !this.follow) return;
    this.controller.teleport(x, z, (yawDeg * Math.PI) / 180);
    this.follow.snap(this.controller.s);
    this.anim?.reset();
  }

  /** third-person play: the follow camera drives the lab's ArcRotateCamera, whose own inputs are detached */
  setPlaying(on: boolean): void {
    if (!this.loaded || on === this.playing) return;
    this.playing = on;
    this.onPlayingChanged();
    const c = this.camera;
    if (on) {
      this.savedCam = { alpha: c.alpha, beta: c.beta, radius: c.radius, target: c.target.clone(), lower: c.lowerRadiusLimit };
      this.savedFov = { fov: c.fov, mode: c.fovMode };
      c.detachControl();
      c.lowerRadiusLimit = 0.4;
      c.inertialAlphaOffset = c.inertialBetaOffset = c.inertialRadiusOffset = 0;
      this.follow!.snap(this.controller!.s);
    } else {
      c.attachControl(this.scene.getEngine().getRenderingCanvas(), true);
      if (this.savedCam) {
        c.lowerRadiusLimit = this.savedCam.lower;
        c.setTarget(this.savedCam.target);
        c.alpha = this.savedCam.alpha; c.beta = this.savedCam.beta; c.radius = this.savedCam.radius;
      }
      if (this.savedFov) { c.fov = this.savedFov.fov; c.fovMode = this.savedFov.mode; }
      this.input.x = this.input.y = 0;
    }
  }

  toggleWeapon(): boolean {
    if (this.combat.busy) return false; // no sheathing in the middle of a cut
    // the sword does not change hands in the middle of a jump
    const j = this.controller?.s.jump ?? "Grounded";
    if (j !== "Grounded" && j !== "Recovery") return false;
    return this.weapon.toggle();
  }
  rotateCamera(dYaw: number, dPitch: number): void {
    this.follow?.rotate(dYaw, dPitch);
  }
  zoomCamera(d: number): void {
    this.follow?.zoom(d);
  }

  setTier(t: CapeTierId): void {
    this.capeTier = t;
    // sword trail: fewer blade samples on the lower tiers
    this.trailMax = t === "low" ? 7 : t === "medium" ? 11 : 15;
    this.applyLod();
  }

  private applyLod(): void {
    if (!this.loaded && this.lods.length !== 3) return;
    // the player character is always close to the camera in play: LOD0 on medium / high, LOD1 on the low tier;
    // LOD2 only through the Character Lab switch
    const lod = this.lodMode === "auto" ? (this.capeTier === "low" ? 1 : 0) : this.lodMode;
    this.lod = lod;
    // shadows are always cast by the LOD2 set (the only registered casters): when another LOD is on screen the LOD2
    // meshes stay enabled for the shadow pass and are masked out of the main camera
    const show = (arr: Mesh[] | { mesh: Mesh }[], i: number) =>
      arr.forEach((m, k) => {
        const mesh = "mesh" in m ? m.mesh : m;
        mesh.setEnabled(this.active && (k === i || k === SHADOW_LOD));
        mesh.layerMask = k === i ? MAIN_LAYER : SHADOW_ONLY_LAYER;
      });
    show(this.lods, lod);
    show(this.swordLods, lod);
    show(this.scabLods, lod);
    show(this.capeMeshes, lod);
  }
  setLod(mode: "auto" | 0 | 1 | 2): void {
    this.lodMode = mode;
    this.applyLod();
  }

  private setHolder(h: TransformNode, m: M4): void {
    const p = mPos(m), q = mRot(m);
    h.position.set(p[0], p[1], p[2]);
    h.rotationQuaternion!.set(q[0], q[1], q[2], q[3]);
  }

  private frame(): void {
    if (!this.loaded || !this.active) return;
    const t0 = performance.now();
    const engine = this.scene.getEngine();
    let dt = Math.min(0.1, engine.getDeltaTime() / 1000) * this.debugTimeScale * this.fxTimeScale;
    if (this.paused) { dt = this.stepOnce ? 1 / 60 : 0; this.stepOnce = false; if (dt === 0) { this.t.total = performance.now() - t0; return; } }
    const ctl = this.controller!, an = this.anim!, cs = ctl.s;
    // ---------------- controller
    let speed = 0, moveLocal: V3 = [0, 0, 1], turn = 0, accel = 0;
    // ---------------- combat: buffered presses, combo, auto-draw (no attacks in the air)
    // an attack can follow a landing at once (the landing gives way to it); never in the air or while pushing off
    const onGround = cs.jump === "Grounded" || cs.jump === "Landing" || cs.jump === "Recovery";
    // Stage 6: a skill may break into the recovery of a cut, never into its wind-up or live part
    const cut = this.combatOut, inGame = this.playing && !this.labStage;
    if (this.frozen) this.skills.cancel();
    const wantSkill = this.skills.pending;
    if (inGame && wantSkill && this.weapon.state === "Sheathed" && onGround && !this.combat.busy) this.weapon.toggle();
    const sk = this.skills.update(inGame ? dt : 0, inGame && !this.frozen && onGround && !this.dodge.active && (!cut.attack || cut.phase === "Recovery"), this.weapon.state === "Drawn");
    this.skillOut = sk;
    if (sk.started && sk.dash > 0) this.combat.reset(); // the dash runs first, its cut comes at the end
    if (sk.started && stickHeld(this.input.x, this.input.y)) {
      // aim with the stick, like the dodge
      const cy = this.follow!.s.yaw, c = Math.cos(cy), sn = Math.sin(cy);
      cs.yaw = Math.atan2(this.input.x * c + this.input.y * sn, -this.input.x * sn + this.input.y * c);
    }
    if (sk.cut) this.combat.play(sk.cut);
    const co = this.combat.update({ dt: dt * this.animSpeed, attack: this.attackPressed && !this.frozen && !this.dodge.active && !this.skills.locked, weapon: this.weapon.state, grounded: onGround });
    if (co.wantDraw && this.weapon.state === "Sheathed") this.weapon.toggle();
    this.combatOut = co;
    let act = { jump: this.jumpPressed, noJump: this.combat.busy, speedScale: co.speedScale * this.moveScale, turnScale: co.turnScale, lunge: co.lunge };
    // ---------------- dodge step (Stage 5.1): only in the game, on the ground, outside an attack
    if (this.dodgePressed && this.playing && !this.labStage) this.dodge.press();
    const stickMag = Math.hypot(this.input.x, this.input.y);
    const dg = this.dodge.update(dt, this.playing && !this.labStage && !this.frozen && cs.jump === "Grounded" && !this.combat.busy && !this.skills.locked, stickMag > 0.3);
    this.dodgeOut = dg;
    if (dg.started && !dg.back) {
      // face the stick's direction at once (camera-relative, same mapping as the controller)
      const cy = this.follow!.s.yaw, c = Math.cos(cy), sn = Math.sin(cy);
      cs.yaw = Math.atan2(this.input.x * c + this.input.y * sn, -this.input.x * sn + this.input.y * c);
    }
    if (dg.active) act = { jump: false, noJump: true, speedScale: 0, turnScale: 0, lunge: dg.back ? -dg.speed : dg.speed };
    if (sk.dash > 0) act = { jump: false, noJump: true, speedScale: 0, turnScale: 0, lunge: sk.dash };
    this.jumpPressed = this.attackPressed = this.dodgePressed = false;
    if (this.playing && !this.labStage) {
      this.input.camYaw = this.follow!.s.yaw;
      ctl.update(dt, this.frozen || dg.active || sk.dash > 0 ? { x: 0, y: 0, run: false, camYaw: this.input.camYaw, ...act, jump: false } : { ...this.input, ...act });
      speed = cs.speed; moveLocal = ctl.moveLocal(); turn = -cs.turnRate; accel = cs.accel;
      // the dash plays as a burst of the (accepted) run / back-step gait at the speed the body really moves
      if (dg.active) { speed = Math.max(speed, dg.speed); moveLocal = dg.back ? [0, 0, -1] : [0, 0, 1]; accel = dg.back ? -8 : 10 * (1 - dg.k); turn = 0; }
      if (sk.dash > 0) { speed = Math.max(speed, Math.min(9, sk.dash)); moveLocal = [0, 0, 1]; accel = 8; turn = 0; }
    } else if (this.labStage) {
      // Character Lab: on the spot — jumps and attacks work, the stick does not
      const yaw0 = cs.yaw;
      const jk = this.labJumpKind === "auto" ? undefined : this.labJumpKind;
      ctl.update(dt, { x: 0, y: 0, run: false, camYaw: 0, ...act, lunge: 0, ...(jk ? { jumpKind: jk } : {}) });
      cs.yaw = yaw0 + this.turntable * dt;
    }
    if (this.animOverride !== "auto") {
      const o = this.animOverride;
      speed = o === "idle" || o === "turn" ? 0 : o === "run" ? 4 : o === "walk" ? 1.6 : 1.4;
      moveLocal = o === "strafeL" ? [1, 0, 0] : o === "strafeR" ? [-1, 0, 0] : o === "back" ? [0, 0, -1] : [0, 0, 1];
      turn = o === "turn" ? 2.5 : 0;
      accel = 0;
    }
    this.root!.position.set(cs.x, cs.y, cs.z);
    this.root!.rotation.y = cs.yaw;
    this.root!.computeWorldMatrix(true);
    const M = this.modelRoot!.computeWorldMatrix(true).m as unknown as M4;
    const Minv = mInvAffine(M);
    // ---------------- animation
    this.wpose = this.weapon.update(dt * this.animSpeed);
    // Lab treadmill: the character stays on the stage, but the animation (locked feet) sees the ground pass by
    if (this.labStage && speed > 0) this.labTravel += speed * dt * this.animSpeed;
    else if (!this.labStage) this.labTravel = 0;
    const lt = this.labStage ? this.labTravel : 0;
    const frame = planarFrame(cs.x + Math.sin(cs.yaw) * lt, cs.z + Math.cos(cs.yaw) * lt, cs.yaw);
    const w = this.world!;
    const baseY = cs.y;
    const ground = (mx: number, mz: number) => {
      const [wx, wz] = frame.toWorld(mx, mz);
      const d = w.deck(wx, wz);
      const t = w.height(wx, wz);
      const h = d !== null && d > t && baseY > d - 0.7 ? d : t;
      const nw = d !== null && h === d ? ([0, 1, 0] as V3) : w.normal(wx, wz);
      // world normal → model space (rotation only)
      const nm: V3 = [Minv[0]! * nw[0] + Minv[4]! * nw[1] + Minv[8]! * nw[2], Minv[1]! * nw[0] + Minv[5]! * nw[1] + Minv[9]! * nw[2], Minv[2]! * nw[0] + Minv[6]! * nw[1] + Minv[10]! * nw[2]];
      return { h: h - baseY, n: nm };
    };
    const ta = performance.now();
    // ---------------- body reaction targets (Stage 5.3): dodge = low and leaning into the dash; hit = recoil
    {
      const dgo = this.dodgeOut;
      let crouch = 0, lean = 0, side = 0;
      if (dgo.active) { const b = Math.sin(Math.PI * Math.min(1, dgo.k * 1.15)); crouch = 0.17 * b; lean = (dgo.back ? -0.16 : 0.34) * b; }
      if (this.skillOut.dash > 0) { crouch = 0.16; lean = 0.4; }
      if (this.flinchT > 0) {
        this.flinchT = Math.max(0, this.flinchT - dt);
        const f = Math.sin(Math.PI * Math.pow(1 - this.flinchT / 0.36, 0.6));
        lean -= 0.3 * f; crouch += 0.06 * f; side += 0.2 * f * this.flinchSide;
      }
      const k = 1 - Math.exp(-28 * dt), r = this.react;
      r.crouch += (crouch - r.crouch) * k; r.lean += (lean - r.lean) * k; r.side += (side - r.side) * k;
    }
    an.update({ dt: dt * this.animSpeed, speed, moveLocal, turnRate: turn, accel, weapon: this.wpose, react: this.react, ground, frame, jump: { phase: cs.jump, t: cs.jumpT, vy: cs.vy, air: cs.air, landSpeed: cs.landSpeed, kind: cs.jumpKind, v0: cs.jumpV0, tti: cs.tti, style: ctl.style }, combat: co });
    const pose = an.pose;
    if (!pose.finite()) {
      this.nonFinite++;
      pose.reset();
      pose.fk();
    }
    for (let i = 0; i < this.joints.length; i++) {
      const n = this.joints[i]!, r = pose.r[i]!, t = pose.t[i]!;
      n.position.set(t[0], t[1], t[2]);
      n.rotationQuaternion!.set(r[0], r[1], r[2], r[3]);
    }
    this.setHolder(this.swordHolder!, an.sword);
    this.setHolder(this.scabbardHolder!, an.socket("SOCKET_Scabbard"));
    this.t.anim = performance.now() - ta;
    // ---------------- cape
    const tc = performance.now();
    const cape = this.cape!, tg = this.capeTargets;
    for (let i = 0; i < this.capeBind.length; i++) {
      const p = mPoint(M, this.capeBind[i]!.at(pose));
      tg[i * 3] = p[0]; tg[i * 3 + 1] = p[1]; tg[i * 3 + 2] = p[2];
    }
    cape.airborne = airborne(cs.jump);
    if (this.needCapeReset) {
      cape.reset(tg);
      this.needCapeReset = false;
      // which side of the grid normal is outside: away from the upper back
      const back = mPoint(M, an.pose.pos(this.skel!.id("Spine02")));
      const mid = Math.floor(this.capeJson!.rows / 2) * this.capeJson!.cols + Math.floor(this.capeJson!.cols / 2);
      const data = this.capeMeshes[0]!.data;
      fillCapeMesh(data, this.capeJson!, cape.pos, 1, [0, 0, 0]);
      const R = data.R, C = data.C, o = (Math.floor(R / 2) * C + Math.floor(C / 2)) * 3;
      const nx = data.normals[o]!, ny = data.normals[o + 1]!, nz = data.normals[o + 2]!;
      const dx = cape.pos[mid * 3]! - back[0], dy = cape.pos[mid * 3 + 1]! - back[1], dz = cape.pos[mid * 3 + 2]! - back[2];
      this.capeOut = nx * dx + ny * dy * 0.2 + nz * dz >= 0 ? 1 : -1;
    }
    const caps: Capsule[] = [];
    for (const c of an.fit.proxies) {
      const j = this.skel!.id(c.joint);
      const jm = mMul(M, pose.world[j]!);
      caps.push({ a: mPoint(jm, c.a), b: mPoint(jm, c.b), r: c.r, core: CORE.test(c.name) });
    }
    // the drawn blade pushes the cloth too (a thin capsule along the blade)
    const bladeW = { base: mPoint(M, an.state.bladeBase), tip: mPoint(M, an.state.bladeTip) };
    if (this.wpose.parent === "hand") caps.push({ a: bladeW.base, b: bladeW.tip, r: 0.035, core: true });
    this.windT += dt;
    const wv = this.wind();
    const gust = 0.55 + 0.45 * Math.sin(this.windT * 0.9) * Math.sin(this.windT * 0.37 + 1.3);
    cape.update(dt, tg, caps, [wv[0] * gust, 0, wv[2] * gust], CAPE_TIERS[this.capeTier]);
    const cm = this.capeMeshes[this.lod] ?? this.capeMeshes[0]!;
    const origin: V3 = [cs.x, cs.y, cs.z];
    fillCapeMesh(cm.data, this.capeJson!, cape.pos, this.capeOut, origin);
    cm.mesh.position.set(origin[0], origin[1], origin[2]);
    cm.mesh.updateVerticesData(VertexBuffer.PositionKind, cm.data.positions, false, false);
    cm.mesh.updateVerticesData(VertexBuffer.NormalKind, cm.data.normals, false, false);
    const sm = this.capeMeshes[SHADOW_LOD];
    if (sm && sm !== cm) {
      fillCapeMesh(sm.data, this.capeJson!, cape.pos, this.capeOut, origin);
      sm.mesh.position.set(origin[0], origin[1], origin[2]);
      sm.mesh.updateVerticesData(VertexBuffer.PositionKind, sm.data.positions, false, false);
    }
    this.t.cape = performance.now() - tc;
    // ---------------- camera
    if (this.playing) {
      const f = this.follow!;
      f.update(dt, cs);
      const c = this.camera, s = f.s;
      this.applyPlayFov();
      const ox = s.px - s.tx, oy = s.py - s.ty, oz = s.pz - s.tz, r = Math.hypot(ox, oy, oz) || 1;
      c.target.set(s.tx, s.ty, s.tz);
      c.radius = r;
      c.beta = Math.acos(Math.max(-1, Math.min(1, oy / r)));
      c.alpha = Math.atan2(oz, ox);
    }
    this.updateTrail(dt, co, bladeW);
    this.updateHits(dt, co, bladeW);
    this.afterFrame?.(dt, bladeW, co);
    this.updateDebug(M, caps);
    this.t.total = performance.now() - t0;
  }

  // ---------------- Character Lab debug views
  setDebug(k: keyof CharacterSystem["dbg"], on: boolean): void {
    this.dbg[k] = on;
    if (k === "wire") for (const m of this.materials) m.wireframe = on;
    if (k === "normalMap") for (const m of this.materials) m.bumpTexture = on ? (this.normalTex.get(m) ?? null) : null;
    if (!on) {
      if (k === "skeleton") { this.dbgNodes.skel?.dispose(); this.dbgNodes.skel = null; }
      if (k === "capeGrid") { this.dbgNodes.grid?.dispose(); this.dbgNodes.grid = null; }
      if (k === "sockets") { this.dbgNodes.sockets.forEach((m) => m.dispose()); this.dbgNodes.sockets = []; }
      if (k === "proxies") { this.dbgNodes.proxies.forEach((m) => m.dispose()); this.dbgNodes.proxies = []; }
      if (k === "jumpMarkers") { this.dbgNodes.jump.forEach((m) => m.dispose()); this.dbgNodes.jump = []; }
    }
  }
  /** Stage 4-R2 Lab: R1 (old) or R2 (new) jump — Character Lab comparison only */
  setJumpStyle(st: JumpStyle): void {
    if (this.controller) this.controller.style = st;
    this.anim?.jumpPoser.reset();
  }
  jumpStyle(): JumpStyle { return this.controller?.style ?? "r2"; }
  /** Lab: one frame of 1/60 s while paused */
  stepFrame(): void { this.stepOnce = true; }
  setCapePhysics(on: boolean): void {
    if (this.cape) this.cape.enabled = on;
  }
  setWindScale(s: number): void {
    if (this.cape) this.cape.windScale = s;
  }
  setFootIK(on: boolean): void {
    if (this.anim) this.anim.ikEnabled = on;
  }
  setTurntable(radPerSec: number): void {
    this.turntable = radPerSec;
  }

  private dbgMat(name: string, c: Color3): StandardMaterial {
    const m = new StandardMaterial(`char:dbg:${name}`, this.scene);
    m.disableLighting = true;
    m.emissiveColor = c;
    m.alpha = 0.45;
    return m;
  }

  private updateDebug(M: M4, caps: Capsule[]): void {
    const d = this.dbg, pose = this.anim!.pose, sk = this.skel!;
    if (d.jumpMarkers) {
      // pelvis (centre of mass stand-in) and the two feet: green = planted / held, orange = in the air
      const an = this.anim!;
      if (!this.dbgNodes.jump.length) {
        const mk = (name: string, dia: number, c: Color3) => {
          const m = CreateSphere(`char:dbg:jump:${name}`, { diameter: dia, segments: 8 }, this.scene);
          m.material = this.dbgMat(`jump:${name}`, c);
          m.renderingGroupId = 1;
          m.isPickable = false;
          this.dbgNodes.jump.push(m);
          return m;
        };
        mk("pelvis", 0.11, new Color3(0.3, 0.6, 1));
        mk("footL", 0.08, new Color3(0.2, 1, 0.3));
        mk("footR", 0.08, new Color3(0.2, 1, 0.3));
        mk("ground", 0.05, new Color3(0.3, 0.6, 1));
      }
      const [pm, fl, fr, gm] = this.dbgNodes.jump;
      const hp = mPoint(M, pose.pos(an.body.hip));
      pm!.position.set(hp[0], hp[1], hp[2]);
      // pelvis projected onto the ground under it
      gm!.position.set(hp[0], (this.controller?.s.y ?? 0) - (this.controller?.s.air ?? 0) + 0.01, hp[2]);
      const air = airborne(this.controller?.s.jump ?? "Grounded");
      const lk = an.state.jump.locked;
      [fl, fr].forEach((m, i) => {
        const p = mPoint(M, pose.pos(an.body.legs[i]!.foot));
        m!.position.set(p[0], p[1], p[2]);
        const on = !air || lk[i]!;
        (m!.material as StandardMaterial).emissiveColor = on ? new Color3(0.2, 1, 0.3) : new Color3(1, 0.55, 0.1);
      });
    }
    if (d.skeleton) {
      const lines: Vector3[][] = [];
      for (let i = 0; i < sk.count; i++) {
        const p = sk.parent[i]!;
        if (p < 0) continue;
        const a = mPoint(M, pose.pos(p)), b = mPoint(M, pose.pos(i));
        lines.push([new Vector3(a[0], a[1], a[2]), new Vector3(b[0], b[1], b[2])]);
      }
      this.dbgNodes.skel = CreateLineSystem("char:dbg:skeleton", { lines, updatable: true, instance: this.dbgNodes.skel }, this.scene);
      this.dbgNodes.skel.color = new Color3(0.2, 1, 0.4);
      this.dbgNodes.skel.renderingGroupId = 1;
      this.dbgNodes.skel.isPickable = false;
    }
    if (d.capeGrid && this.cape && this.capeJson) {
      const nc = this.capeJson.cols, nr = this.capeJson.rows, p = this.cape.pos;
      const V = (i: number) => new Vector3(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
      const lines: Vector3[][] = [];
      for (let r = 0; r < nr; r++) lines.push(Array.from({ length: nc }, (_, c) => V(r * nc + c)));
      for (let c = 0; c < nc; c++) lines.push(Array.from({ length: nr }, (_, r) => V(r * nc + c)));
      this.dbgNodes.grid = CreateLineSystem("char:dbg:capeGrid", { lines, updatable: true, instance: this.dbgNodes.grid }, this.scene);
      this.dbgNodes.grid.color = new Color3(1, 0.85, 0.2);
      this.dbgNodes.grid.renderingGroupId = 1;
      this.dbgNodes.grid.isPickable = false;
    }
    if (d.sockets) {
      const names = this.anim!.socketNames();
      if (!this.dbgNodes.sockets.length) {
        const mat = this.dbgMat("socket", new Color3(0.2, 0.8, 1));
        mat.alpha = 0.9;
        for (const n of names) {
          const b = CreateBox(`char:dbg:${n}`, { width: 0.07, height: 0.02, depth: 0.02 }, this.scene);
          b.material = mat;
          b.renderingGroupId = 1;
          b.isPickable = false;
          b.rotationQuaternion = Quaternion.Identity();
          this.dbgNodes.sockets.push(b);
        }
      }
      names.forEach((n, i) => {
        const m = mMul(M, this.anim!.socket(n));
        const b = this.dbgNodes.sockets[i]!;
        const mat = Matrix.FromArray(m as number[]);
        const s = new Vector3(), q = new Quaternion(), t = new Vector3();
        mat.decompose(s, q, t);
        b.position.copyFrom(t);
        b.rotationQuaternion!.copyFrom(q);
      });
    }
    if (d.proxies) {
      if (!this.dbgNodes.proxies.length) {
        const mat = this.dbgMat("proxy", new Color3(1, 0.3, 0.3));
        for (const c of caps) for (let k = 0; k < 3; k++) {
          const s = CreateSphere("char:dbg:proxy", { diameter: c.r * 2, segments: 8 }, this.scene);
          s.material = mat;
          s.isPickable = false;
          this.dbgNodes.proxies.push(s);
        }
      }
      caps.forEach((c, i) => {
        for (let k = 0; k < 3; k++) {
          const f = k / 2;
          this.dbgNodes.proxies[i * 3 + k]!.position.set(c.a[0] + (c.b[0] - c.a[0]) * f, c.a[1] + (c.b[1] - c.a[1]) * f, c.a[2] + (c.b[2] - c.a[2]) * f);
        }
      });
    }
  }

  /** world position of a joint / socket (tests) */
  jointWorld(name: string): [number, number, number] | null {
    if (!this.loaded) return null;
    const M = this.modelRoot!.getWorldMatrix().m as unknown as M4;
    return mPoint(M, this.anim!.pose.pos(this.skel!.id(name)));
  }
  socketWorld(name: string): number[] | null {
    if (!this.loaded) return null;
    const M = this.modelRoot!.getWorldMatrix().m as unknown as M4;
    return [...mMul(M, this.anim!.socket(name))];
  }
  swordWorld(): number[] | null {
    if (!this.loaded) return null;
    return [...(this.swordHolder!.computeWorldMatrix(true).m as unknown as number[])];
  }
  /** GPU-skinned mesh sanity: the Babylon bone node of a joint in world space (must match jointWorld) */
  nodeWorld(name: string): [number, number, number] | null {
    const n = this.joints[this.skel?.id(name) ?? -1];
    if (!n) return null;
    const p = n.getAbsolutePosition();
    return [p.x, p.y, p.z];
  }

  info(): CharacterInfo {
    const cs = this.controller?.s, an = this.anim, cape = this.cape, f = this.follow?.s;
    const tri = (arr: Mesh[]) => (arr[this.lod] ? Math.round(arr[this.lod]!.getTotalIndices() / 3) : 0);
    const ct = this.capeMeshes[this.lod]?.data.triangles ?? 0;
    const triangles = { character: tri(this.lods), cape: ct, sword: tri(this.swordLods), scabbard: tri(this.scabLods), total: 0, shadowPass: 0 };
    triangles.total = triangles.character + triangles.cape + triangles.sword + triangles.scabbard;
    const st = (arr: Mesh[]) => (arr[SHADOW_LOD] ? Math.round(arr[SHADOW_LOD]!.getTotalIndices() / 3) : 0);
    triangles.shadowPass = st(this.lods) + st(this.swordLods) + st(this.scabLods) + (this.capeMeshes[SHADOW_LOD]?.data.triangles ?? 0);
    const eng = this.scene.getEngine();
    const aspect = eng.getRenderWidth() / Math.max(1, eng.getRenderHeight());
    const horiz = this.camera.fovMode === FOV_HORIZONTAL_FIXED;
    const fovY = horiz ? 2 * Math.atan(Math.tan(this.camera.fov / 2) / aspect) : this.camera.fov;
    const fovX = horiz ? this.camera.fov : 2 * Math.atan(Math.tan(this.camera.fov / 2) * aspect);
    let hem = 0;
    if (cape && cs && this.capeJson) {
      const i = (this.capeJson.rows - 1) * this.capeJson.cols + Math.floor(this.capeJson.cols / 2);
      const m = planarFrame(cs.x, cs.z, cs.yaw).toModel(cape.pos[i * 3]!, cape.pos[i * 3 + 2]!);
      hem = -m[1];
    }
    const det = this.modelRoot ? (this.modelRoot.getWorldMatrix() as Matrix).determinant() : 0;
    return {
      loaded: this.loaded,
      status: this.status,
      active: this.active,
      playing: this.playing,
      lod: this.lod,
      lodMode: this.lodMode,
      triangles,
      bones: this.skel?.count ?? 0,
      pos: cs ? [cs.x, cs.y, cs.z] : [0, 0, 0],
      yawDeg: cs ? (cs.yaw * 180) / Math.PI : 0,
      speed: cs?.speed ?? 0,
      blocked: cs?.blocked ?? "",
      onDeck: cs?.onDeck ?? false,
      weapon: this.wpose.state,
      jump: (() => {
        const c = this.controller?.s, jd = an?.state.jump;
        const hip = an && cs ? an.pose.pos(an.body.hip)[1] + cs.y : 0;
        return { phase: c?.jump ?? "Grounded", vy: c?.vy ?? 0, air: c?.air ?? 0, count: c?.jumps ?? 0, airWeight: an?.state.airWeight ?? 0, crouch: an?.state.jumpCrouch ?? 0, tuck: an?.state.jumpTuck ?? 0, grounded: c?.grounded ?? true,
          kind: c?.jumpKind ?? "idle", style: this.controller?.style ?? "r2", t: c?.jumpT ?? 0, tti: Number.isFinite(c?.tti ?? 0) ? (c?.tti ?? 0) : -1, apex: c?.jumpApex ?? 0, landSpeed: c?.landSpeed ?? 0,
          layer: jd?.w ?? 0, footIK: an?.state.footIKWeight ?? 1, lead: jd?.lead ?? 0, u: jd?.u ?? 0, prep: jd?.prep ?? 0, pelvisDy: jd?.pelvisDy ?? 0, lean: jd?.lean ?? 0, locked: [jd?.locked[0] ?? false, jd?.locked[1] ?? false] as [boolean, boolean], pelvisY: hip };
      })(),
      combat: { phase: this.combatOut.phase, attack: this.combatOut.attack, u: this.combatOut.u, active: this.combatOut.active, weight: this.anim?.state.attackWeight ?? 0, queued: this.combatOut.queued, busy: this.combat.busy, count: { ...this.combat.count }, hits: { ...this.hits }, dummy: this.dummyOn(), trail: { ...this.trailStats, on: !!this.trailMesh && this.trailMesh.isEnabled() }, bladeTip: this.anim?.state.bladeTip ?? [0, 0, 0], body: { twist: an?.state.attackTwist ?? 0, chestTurn: an?.state.attackChestTurn ?? 0, elbow: an?.state.attackElbow ?? 0, reach: an?.state.attackReach ?? 0, wristSwing: an?.state.wristSwing ?? 0, wristTwist: an?.state.wristTwist ?? 0, bladeErr: an?.state.attackBladeErr ?? 0, footLag: [...(an?.state.attackFootLag ?? [0, 0])] } },
      fade: this.fadeIds(),
      swordParent: this.wpose.parent,
      anim: { phase: an?.state.phase ?? 0, weights: { ...(an?.state.weights ?? {}) }, slidePerM: an && an.state.travelled > 0.5 ? an.state.slide / an.state.travelled : 0, reachError: an?.state.reachError ?? 0, swordReachError: an?.state.swordReachError ?? 0, pelvisOffset: an?.state.pelvisOffset ?? 0, footIK: an?.ikEnabled ?? false, override: this.animOverride, speedScale: this.animSpeed },
      cape: { tier: this.capeTier, physics: cape?.enabled ?? false, stretch: cape?.stats.maxStretch ?? 0, penetration: cape?.stats.maxPenetration ?? 0, meanSpeed: cape?.stats.meanSpeed ?? 0, resets: cape?.stats.resets ?? 0, nanResets: cape?.stats.nanResets ?? 0, teleportResets: cape?.stats.teleportResets ?? 0, steps: cape?.stats.steps ?? 0, hemBackM: hem, windScale: cape?.windScale ?? 1 },
      camera: { dist: f?.dist ?? 0, pitchDeg: ((f?.pitch ?? 0) * 180) / Math.PI, yawDeg: ((f?.yaw ?? 0) * 180) / Math.PI, hit: f?.hit ?? "", fovYDeg: (fovY * 180) / Math.PI, fovXDeg: (fovX * 180) / Math.PI, fovDefinition: horiz ? "horizontal" : "vertical" },
      timeMs: { ...this.t },
      texturesReady: this.texturesReady(),
      nonFinite: this.nonFinite,
      debug: { ...this.dbg },
      modelToWorldDet: det,
    };
  }

  release(): void {
    if (this.obs) this.scene.onBeforeRenderObservable.remove(this.obs);
    this.obs = null;
    if (this.playing) this.setPlaying(false);
    for (const k of ["skeleton", "capeGrid", "sockets", "proxies"] as const) this.setDebug(k, false);
    this.trailMesh?.material?.dispose();
    this.trailMesh?.dispose();
    this.trailMesh = null;
    this.trailHist.length = 0;
    this.dummy?.dispose();
    this.dummyMat?.dispose();
    this.dummy = null; this.dummyMat = null;
    this.combat.reset();
    for (const m of this.meshes) {
      this.unregister(m);
      m.dispose(false, false);
    }
    this.meshes.length = 0;
    for (const m of this.materials) m.dispose(false, false);
    this.materials.length = 0;
    for (const t of this.acquired) this.cache.release(t);
    this.acquired.length = 0;
    this.root?.dispose(false, false);
    this.root = null;
    this.modelRoot = null;
    this.joints = [];
    this.lods = [];
    this.swordLods = [];
    this.scabLods = [];
    this.capeMeshes = [];
    this.normalTex.clear();
    this.swordHolder = this.scabbardHolder = null;
    this.cape = null;
    this.needCapeReset = true;
    this.loaded = false;
    this.loadStage = "idle";
    this.status = "已釋放";
  }
}

export { CAM };
export type { AbstractMesh };
