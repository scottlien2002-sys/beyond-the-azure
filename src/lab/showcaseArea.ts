/**
 * Stage 1.6 — natural-environment showcase (rendering-framework integration, NOT the Stage 2 map).
 * Built from the Stage 1.4 ground kit (shared KTX2 textures, own "show:" materials), with
 * low-cost vegetation: grass tufts (crossed alpha-tested cards, one merged mesh, no shadow
 * casting) and leaf-card bushes (one merged mesh, casts shadows). Loaded / released through
 * AreaResidency like the ground test area.
 */
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { GroundKit, GROUND_Y as Y } from "./groundKit.ts";
import { SHOWCASE, ROCKS, BUSHES, scatterTufts, showcaseMask } from "./showcaseLayout.ts";
import { makeNoise } from "./groundLayout.ts";

export interface ShowcaseInfo {
  built: boolean;
  builds: number;
  releases: number;
  meshes: number;
  materials: string[];
  masks: number;
  tufts: number;
  lastBuildMs: number | null;
}

const rng = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

export const TUFT_COUNT = 1400;
/** grass base extends past the clearing so the HDRI horizon, not a ground edge, ends the view */
export const GRASS_BASE_SIZE = 240;

export class ShowcaseArea extends GroundKit {
  built = false;
  builds = 0;
  releases = 0;
  tufts = 0;
  lastBuildMs: number | null = null;

  /** Alpha-cutout card texture drawn procedurally (no external asset). */
  private cardTexture(kind: "blades" | "leaves", seed: number): DynamicTexture {
    const size = 256;
    const t = new DynamicTexture(`show:${kind}`, { width: size, height: size }, this.scene, true);
    const g = t.getContext() as unknown as CanvasRenderingContext2D;
    g.clearRect(0, 0, size, size);
    const r = rng(seed);
    if (kind === "blades") {
      for (let i = 0; i < 46; i++) {
        const x0 = 20 + r() * (size - 40), h = size * (0.45 + r() * 0.5), lean = (r() - 0.5) * 60, w = 3 + r() * 4;
        const gr = g.createLinearGradient(0, size, 0, size - h);
        // darker at the root (self-shadowing), lighter dry tips — natural-looking without lighting tricks
        gr.addColorStop(0, `rgb(${60 + r() * 14 | 0},${82 + r() * 16 | 0},${28 + r() * 10 | 0})`);
        gr.addColorStop(0.55, `rgb(${108 + r() * 24 | 0},${142 + r() * 24 | 0},${50 + r() * 16 | 0})`);
        gr.addColorStop(1, `rgb(${150 + r() * 34 | 0},${170 + r() * 26 | 0},${76 + r() * 22 | 0})`);
        g.fillStyle = gr;
        g.beginPath();
        g.moveTo(x0 - w, size);
        g.quadraticCurveTo(x0 + lean * 0.4, size - h * 0.6, x0 + lean, size - h);
        g.quadraticCurveTo(x0 + lean * 0.4 + w * 0.3, size - h * 0.55, x0 + w, size);
        g.closePath();
        g.fill();
      }
    } else {
      for (let i = 0; i < 70; i++) {
        const x = 18 + r() * (size - 36), y = 18 + r() * (size - 36), a = r() * Math.PI, l = 10 + r() * 14;
        g.save();
        g.translate(x, y);
        g.rotate(a);
        g.fillStyle = `rgb(${52 + r() * 34 | 0},${80 + r() * 42 | 0},${30 + r() * 22 | 0})`;
        g.beginPath();
        g.ellipse(0, 0, l, l * 0.45, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
    t.update(false);
    t.hasAlpha = true;
    this.extraTextures.push(t);
    return t;
  }

  /** Vegetation normals: cards lit like the surface they stand on / like a rounded volume. */
  private static bendNormals(m: Mesh, centre: (x: number, y: number, z: number) => [number, number, number] | null, up: number): void {
    const pos = m.getVerticesData(VertexBuffer.PositionKind)!;
    const nor = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 3) {
      const c = centre(pos[i]!, pos[i + 1]!, pos[i + 2]!);
      let nx = 0, ny = 1, nz = 0;
      if (c) {
        nx = pos[i]! - c[0];
        ny = pos[i + 1]! - c[1] + up;
        nz = pos[i + 2]! - c[2];
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      nor[i] = nx / l;
      nor[i + 1] = ny / l;
      nor[i + 2] = nz / l;
    }
    m.setVerticesData(VertexBuffer.NormalKind, nor);
  }

  private cardMaterial(name: string, tex: DynamicTexture, roughness: number): PBRMaterial {
    const m = new PBRMaterial(name, this.scene);
    m.albedoTexture = tex;
    m.albedoColor = new Color3(1, 1, 1);
    m.useAlphaFromAlbedoTexture = true;
    m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
    m.alphaCutOff = 0.45;
    m.metallic = 0;
    m.roughness = roughness;
    m.backFaceCulling = false;
    // normals are bent (up / outward) for both faces, so no back-face normal flip
    m.twoSidedLighting = false;
    this.extraMats.push(m);
    return m;
  }

  async build(): Promise<void> {
    if (this.built) return;
    const t0 = performance.now();
    if (!(await this.loadManifest())) throw new Error("ground-assets.json 無法載入");
    const cx = SHOWCASE.x, cz = SHOWCASE.z, S = SHOWCASE.size;
    const R = (s: Parameters<GroundKit["realSize"]>[0]) => this.realSize(s);

    // ground layers (bottom → top): grass, grass variation, dirt (verges, trampled patches, rock rings),
    // path stones, dirt worn into the stones
    // macro variation: low-frequency brightness / hue noise in vertex colours breaks the 2 m texture
    // period at distance (no extra texture, no extra draw call)
    const base = this.add(this.patch("show:grass", cx, cz, GRASS_BASE_SIZE, GRASS_BASE_SIZE, R("grass"), { sub: 96 }));
    {
      const pos = base.getVerticesData(VertexBuffer.PositionKind)!;
      const col = new Float32Array((pos.length / 3) * 4);
      const n1 = makeNoise(41), n2 = makeNoise(43);
      for (let i = 0, c = 0; i < pos.length; i += 3, c += 4) {
        const x = pos[i]!, z = pos[i + 2]!;
        const b = 0.8 + 0.3 * n1(x * 0.045, z * 0.045);
        const h = n2(x * 0.02 + 5, z * 0.02) - 0.5;
        col[c] = b * (1 + 0.12 * h);
        col[c + 1] = b;
        col[c + 2] = b * (1 - 0.1 * h);
        col[c + 3] = 1;
      }
      base.setVerticesData(VertexBuffer.ColorKind, col);
    }
    base.material = this.mat("grass");
    this.add(this.patch("show:grass:variation", cx, cz, S, S, R("grass"), { y: Y + 0.002, rot: 0.61, scale: 1.73 })).material = this.overlay("grass", "show:grass:variation", this.maskFrom("variation", showcaseMask("variation", 256, 5), 256));
    const verge = showcaseMask("verge", 512, 7), rockDirt = showcaseMask("rockDirt", 512, 7);
    for (let i = 0; i < verge.length; i++) verge[i] = Math.max(verge[i]!, rockDirt[i]!);
    this.add(this.patch("show:dirt", cx, cz, S, S, R("dirt"), { y: Y + 0.003, rot: 0.3 })).material = this.overlay("dirt", "show:dirt:overlay", this.maskFrom("dirt", verge, 512));
    this.add(this.patch("show:stones", cx, cz, S, S, R("path"), { y: Y + 0.004 })).material = this.overlay("path", "show:path:stones", this.maskFrom("stones", showcaseMask("stones", 1024, 9), 1024));
    this.add(this.patch("show:wear", cx, cz, S, S, R("dirt"), { y: Y + 0.006, rot: 1.1 })).material = this.overlay("dirt", "show:dirt:wear", this.maskFrom("wear", showcaseMask("wear", 512, 11), 512));

    // rocks with vertex-alpha moss
    const rockMat = this.mat("rock");
    const mossMat = this.overlay("moss", "show:moss:overlay", null, true);
    ROCKS.forEach(([x, z, r, seed], i) => {
      const rock = this.add(this.boulder(`show:rock${i}`, cx + x, cz + z, r, seed, R("rock")), true);
      rock.material = rockMat;
      this.add(this.mossCover(rock, seed, mossMat));
    });

    // bushes: leaf cards on a dome, all merged (one draw call, casts shadows)
    const leafMat = this.cardMaterial("show:leaves", this.cardTexture("leaves", 3), 0.7);
    const cards: Mesh[] = [];
    BUSHES.forEach(([x, z, rad, seed]) => {
      const r = rng(seed);
      const n = Math.round(26 * rad);
      for (let i = 0; i < n; i++) {
        const c = MeshBuilder.CreatePlane(`show:bushcard`, { size: 0.55 + rad * 0.45 }, this.scene);
        const th = r() * Math.PI * 2, ph = r() * Math.PI * 0.45, d = rad * (0.45 + 0.55 * r());
        c.position.set(cx + x + Math.cos(th) * Math.sin(ph + 0.4) * d, 0.25 + Math.cos(ph) * rad * 0.75 * r() + rad * 0.2, cz + z + Math.sin(th) * Math.sin(ph + 0.4) * d);
        c.rotation.set((r() - 0.5) * 1.6, r() * Math.PI * 2, (r() - 0.5) * 1.2);
        cards.push(c);
      }
    });
    const bushes = Mesh.MergeMeshes(cards, true, true, undefined, false, false)!;
    bushes.name = "show:bushes";
    ShowcaseArea.bendNormals(
      bushes,
      (x, _y, z) => {
        let best: [number, number, number] | null = null, bd = Infinity;
        for (const [bx, bz, rad] of BUSHES) {
          const d = Math.hypot(x - (cx + bx), z - (cz + bz));
          if (d < bd) {
            bd = d;
            best = [cx + bx, rad * 0.35, cz + bz];
          }
        }
        return best;
      },
      0.35,
    );
    bushes.material = leafMat;
    this.add(bushes, true);

    // grass tufts: two crossed cards each, merged; receive shadows only
    const bladeMat = this.cardMaterial("show:blades", this.cardTexture("blades", 17), 0.85);
    const tuftData = scatterTufts(TUFT_COUNT, 3);
    const quads: Mesh[] = [];
    for (const [x, z, s, rot] of tuftData) {
      for (let k = 0; k < 2; k++) {
        const q = MeshBuilder.CreatePlane("show:tuft", { width: 0.55 * s, height: 0.38 * s }, this.scene);
        q.position.set(cx + x, 0.19 * s - 0.01, cz + z);
        q.rotation.y = rot + (k * Math.PI) / 2;
        quads.push(q);
      }
    }
    const tufts = Mesh.MergeMeshes(quads, true, true, undefined, false, false)!;
    tufts.name = "show:tufts";
    // grass cards take the ground's lighting (up normals), so they read as part of the lawn
    ShowcaseArea.bendNormals(tufts, () => null, 0);
    tufts.material = bladeMat;
    this.add(tufts, false);
    this.tufts = tuftData.length;

    for (const m of this.meshes) m.freezeWorldMatrix();
    this.built = true;
    this.builds++;
    this.lastBuildMs = performance.now() - t0;
  }

  release(): void {
    if (!this.built && this.meshes.length === 0) return;
    this.releaseAll();
    this.built = false;
    this.tufts = 0;
    this.releases++;
  }

  info(): ShowcaseInfo {
    return { built: this.built, builds: this.builds, releases: this.releases, meshes: this.meshes.length, materials: [...this.matNames, ...this.extraMats.map((m) => m.name)], masks: this.masks.length, tufts: this.tufts, lastBuildMs: this.lastBuildMs };
  }
}
