/**
 * Stage 3.1 — formal stream, mill race and the small north waterfall (runtime).
 * Geometry and per-vertex water attributes come from emeraldWater.ts (pure, unit-tested); shading
 * from WaterPlugin. Splash / mist are small CPU particle systems at the drop lips and the fall foot
 * (no fluid simulation). Quality tiers change ripple octaves and particle rates, never geometry.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import "@babylonjs/core/Particles/particleSystemComponent";
import type { TerrainQuery } from "./emeraldTerrain.ts";
import { WaterQuery, buildStreamMesh, buildRaceMesh, buildFallMesh, splashPoints, type WaterMesh } from "./emeraldWater.ts";
import { WaterPlugin, WATER_TIER, type WaterLook } from "./waterMaterial.ts";

export interface WaterInfo {
  meshes: number;
  triangles: number;
  particleSystems: number;
  particlesAlive: number;
  particleCapacity: number;
  octaves: number;
  tier: string;
  drops: { s: number; height: number }[];
}

/** shallow / deep colours (linear) — clear water over the dark stone bed, teal in the pools */
export const WATER_LOOK: WaterLook = { octaves: 2, normalStrength: 1, foamStrength: 1, shallow: [0.15, 0.25, 0.23], deep: [0.03, 0.1, 0.11] };

export class ForestWater {
  readonly meshes: Mesh[] = [];
  readonly query: WaterQuery;
  private readonly plugins: WaterPlugin[] = [];
  private readonly materials: PBRMaterial[] = [];
  private readonly systems: { ps: ParticleSystem; base: number }[] = [];
  private dot: RawTexture | null = null;
  private tier: "low" | "medium" | "high" = "medium";

  constructor(
    private readonly scene: Scene,
    q: TerrainQuery,
    private readonly register: (m: Mesh, cast: boolean) => void,
    private readonly unregister: (m: Mesh) => void,
  ) {
    this.query = new WaterQuery(q);
  }

  build(): void {
    const mk = (name: string, w: WaterMesh, twoSided: boolean) => {
      const m = new Mesh(name, this.scene);
      const vd = new VertexData();
      vd.positions = w.positions;
      vd.normals = w.normals;
      vd.indices = w.indices;
      vd.applyToMesh(m, false);
      m.setVerticesData("btaWater", w.water, false, 4);
      m.setVerticesData("btaWaterUV", w.waterUV, false, 4);
      const mat = new PBRMaterial(`${name}:mat`, this.scene);
      mat.metallic = 0;
      mat.roughness = 0.11;
      mat.albedoColor.set(1, 1, 1);
      mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      mat.backFaceCulling = !twoSided;
      mat.useRadianceOverAlpha = true;
      mat.useSpecularOverAlpha = true;
      const plugin = new WaterPlugin(mat, { ...WATER_LOOK, ...WATER_TIER[this.tier] });
      this.plugins.push(plugin);
      this.materials.push(mat);
      m.material = mat;
      m.isPickable = false;
      m.receiveShadows = true;
      // draw after the opaque world; the fall curtain sorts behind the pool surface
      m.alphaIndex = name.endsWith("fall") ? 1 : 2;
      m.freezeWorldMatrix();
      this.register(m, false);
      this.meshes.push(m);
      return m;
    };
    mk("forest:water:stream", buildStreamMesh(this.query), false);
    mk("forest:water:race", buildRaceMesh(this.query), false);
    mk("forest:water:fall", buildFallMesh(this.query), true);
    this.buildParticles();
  }

  private buildParticles(): void {
    // soft round sprite, generated (no texture asset)
    const N = 32, px = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const d = Math.hypot(i - N / 2 + 0.5, j - N / 2 + 0.5) / (N / 2);
        const a = Math.max(0, 1 - d) ** 1.6;
        px.set([255, 255, 255, Math.round(a * 255)], (j * N + i) * 4);
      }
    this.dot = RawTexture.CreateRGBATexture(px, N, N, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    this.dot.name = "forest:water:particleDot";
    for (const sp of splashPoints(this.query)) {
      // spray: short ballistic droplets above the lip
      const spray = new ParticleSystem(`forest:water:spray:${sp.kind}`, sp.kind === "fall" ? 160 : 70, this.scene);
      spray.particleTexture = this.dot;
      spray.emitter = new Vector3(sp.x, sp.y + 0.05, sp.z);
      spray.minEmitBox = new Vector3(-0.9, 0, -0.5);
      spray.maxEmitBox = new Vector3(0.9, 0.1, 0.5);
      spray.direction1 = new Vector3(-0.6, 1.6, -0.6);
      spray.direction2 = new Vector3(0.6, 2.4, 0.6);
      spray.gravity = new Vector3(0, -9.8, 0);
      spray.minLifeTime = 0.25;
      spray.maxLifeTime = 0.6;
      spray.minSize = 0.05;
      spray.maxSize = sp.kind === "fall" ? 0.22 : 0.15;
      spray.minEmitPower = 0.6;
      spray.maxEmitPower = 1.3 * sp.strength;
      spray.color1 = new Color4(0.95, 0.97, 1, 0.55);
      spray.color2 = new Color4(0.85, 0.9, 0.95, 0.4);
      spray.colorDead = new Color4(0.9, 0.95, 1, 0);
      spray.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      const base = (sp.kind === "fall" ? 110 : 45) * sp.strength;
      spray.emitRate = base;
      spray.start();
      this.systems.push({ ps: spray, base });
      // mist: few large, slow, faint puffs (the fall and the bridge cascade)
      if (sp.kind === "fall" || sp.strength > 0.6) {
        const mist = new ParticleSystem(`forest:water:mist:${sp.kind}`, 40, this.scene);
        mist.particleTexture = this.dot;
        mist.emitter = new Vector3(sp.x, sp.y + 0.3, sp.z);
        mist.minEmitBox = new Vector3(-1.2, 0, -0.8);
        mist.maxEmitBox = new Vector3(1.2, 0.4, 0.8);
        mist.direction1 = new Vector3(-0.2, 0.25, -0.2);
        mist.direction2 = new Vector3(0.2, 0.6, 0.2);
        mist.minLifeTime = 1.6;
        mist.maxLifeTime = 3.0;
        mist.minSize = 0.7;
        mist.maxSize = 1.6;
        mist.minEmitPower = 0.1;
        mist.maxEmitPower = 0.3;
        mist.color1 = new Color4(0.92, 0.95, 0.98, 0.1);
        mist.color2 = new Color4(0.9, 0.93, 0.97, 0.06);
        mist.colorDead = new Color4(0.9, 0.93, 0.97, 0);
        mist.blendMode = ParticleSystem.BLENDMODE_STANDARD;
        const mb = sp.kind === "fall" ? 12 : 6;
        mist.emitRate = mb;
        mist.start();
        this.systems.push({ ps: mist, base: mb });
      }
    }
  }

  /** quality tier: ripple octaves and particle rates (geometry unchanged) */
  setTier(t: "low" | "medium" | "high"): void {
    this.tier = t;
    for (const p of this.plugins) p.look = { ...p.look, ...WATER_TIER[t] };
    const k = t === "low" ? 0.5 : t === "high" ? 1.25 : 1;
    for (const s of this.systems) s.ps.emitRate = s.base * k;
  }

  /** pause / resume effects when the forest is hidden (lifecycle) */
  setActive(on: boolean): void {
    for (const s of this.systems) {
      if (on && !s.ps.isStarted()) s.ps.start();
      if (!on) {
        // stop emitting and drop live particles so nothing lingers over another area
        if (s.ps.isStarted()) s.ps.stop();
        s.ps.reset();
      }
    }
  }

  info(): WaterInfo {
    return {
      meshes: this.meshes.length,
      triangles: this.meshes.reduce((t, m) => t + m.getTotalIndices() / 3, 0),
      particleSystems: this.systems.length,
      particlesAlive: this.systems.reduce((t, s) => t + s.ps.getActiveCount(), 0),
      particleCapacity: this.systems.reduce((t, s) => t + s.ps.getCapacity(), 0),
      octaves: WATER_TIER[this.tier].octaves,
      tier: this.tier,
      drops: this.query.drops().map((d) => ({ s: d.s, height: Math.round(d.height * 100) / 100 })),
    };
  }

  release(): void {
    for (const s of this.systems) s.ps.dispose(false);
    this.systems.length = 0;
    this.dot?.dispose();
    this.dot = null;
    for (const m of this.meshes) {
      this.unregister(m);
      m.dispose(false, false);
    }
    this.meshes.length = 0;
    for (const m of this.materials) m.dispose(false, false);
    this.materials.length = 0;
    this.plugins.length = 0;
  }
}
