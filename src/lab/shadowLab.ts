/**
 * Stage 1.2 Shadow Lab — test geometry for sun/shadow evaluation. NOT a game map, NOT forest assets.
 * Four areas, only enabled (and only casting) while a Shadow Lab zone is selected:
 *   E edge     (x=38) : grounded sphere / cube / cylinder, spheres floating at 0.3 / 1 / 2 m,
 *                       a 4 m pole, a plate floating at 1.5 m (penumbra vs occluder distance)
 *   C contact  (x=50) : existing rock / wood / mossy-stone PBR materials (KTX2) on resting,
 *                       stacked and leaning objects, plus a 2 cm gap between two blocks
 *   F foliage  (x=62) : procedural alpha-cutout leaf cards (merged, 1 draw call) on a trunk,
 *                       and an 8×8 checker-hole card (exactly 50 % coverage) for cutout checks
 *   R range    (x=78) : 165 m walkway with posts at 2 / 5 / 10 / 20 / 40 / 80 / 150 m from the
 *                       zone camera, for distance / cascade tests (150 m is test scale only)
 * Leaf / hole masks are drawn procedurally at runtime (no external asset, nothing to license).
 */
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";

import { SHADOW_ZONES, RANGE_EYE_Z, RANGE_DISTANCES } from "./shadowLabLayout.ts";
export { SHADOW_ZONES, SHADOW_CAMERAS, RANGE_EYE_Z, RANGE_DISTANCES, type ShadowZoneId } from "./shadowLabLayout.ts";

/** Named points for tests (world positions). */
export interface ShadowProbePoints {
  cubeBase: Vector3;
  holesCardCenter: Vector3;
  holesCardSize: number;
  holesGroundCenter: Vector3;
  rangePosts: { d: number; pos: Vector3 }[];
  edgePole: Vector3;
}

export interface BuiltShadowLab {
  meshes: Mesh[];
  casters: Mesh[];
  materials: Material[];
  textures: DynamicTexture[];
  probes: ShadowProbePoints;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function buildShadowLab(
  scene: Scene,
  mats: { grey: Material; rock: Material | null; wood: Material | null; moss: Material | null },
  swatches: readonly (readonly [number, number, number])[] = [],
): BuiltShadowLab {
  const meshes: Mesh[] = [];
  const casters: Mesh[] = [];
  const materials: Material[] = [];
  const textures: DynamicTexture[] = [];
  const put = (m: Mesh, mat: Material | null, cast = true): Mesh => {
    m.material = mat ?? mats.grey;
    meshes.push(m);
    if (cast) casters.push(m);
    return m;
  };

  // ---------- E: edge ----------
  const ex = SHADOW_ZONES[0]!.x;
  put(MeshBuilder.CreateSphere("shadow:edge:sphere", { diameter: 1, segments: 32 }, scene), null).position.set(ex - 3, 0.5, 1);
  const cube = put(MeshBuilder.CreateBox("shadow:edge:cube", { size: 1 }, scene), null);
  cube.position.set(ex - 1.5, 0.5, 1);
  put(MeshBuilder.CreateCylinder("shadow:edge:cylinder", { height: 2, diameter: 0.6, tessellation: 32 }, scene), null).position.set(ex, 1, 1);
  [0.3, 1, 2].forEach((h, i) => {
    put(MeshBuilder.CreateSphere(`shadow:edge:float${h}`, { diameter: 0.6, segments: 24 }, scene), null).position.set(ex + 1.5 + i * 1.1, h + 0.3, 1);
  });
  const pole = put(MeshBuilder.CreateBox("shadow:edge:pole", { width: 0.15, height: 4, depth: 0.15 }, scene), null);
  pole.position.set(ex + 5.2, 2, 1);
  put(MeshBuilder.CreateBox("shadow:edge:plate", { width: 1.6, height: 0.05, depth: 1.6 }, scene), null).position.set(ex + 0.5, 1.5, 3.4);

  // ---------- C: contact / grounding (accepted PBR materials) ----------
  const cx = SHADOW_ZONES[1]!.x;
  put(MeshBuilder.CreateBox("shadow:contact:rock", { width: 1.2, height: 0.8, depth: 1.0 }, scene), mats.rock).position.set(cx - 3, 0.4, 1);
  for (let i = 0; i < 3; i++) {
    const p = put(MeshBuilder.CreateBox(`shadow:contact:plank${i}`, { width: 1.6, height: 0.12, depth: 0.3 }, scene), mats.wood);
    p.position.set(cx - 1 + i * 0.06, 0.06 + i * 0.12, 0.8 + (i % 2) * 0.32);
  }
  put(MeshBuilder.CreateBox("shadow:contact:stone", { width: 1, height: 0.6, depth: 1 }, scene), mats.moss).position.set(cx + 1.1, 0.3, 1);
  put(MeshBuilder.CreateBox("shadow:contact:stacked", { size: 0.4 }, scene), mats.rock).position.set(cx + 1.2, 0.8, 1.1);
  put(MeshBuilder.CreateSphere("shadow:contact:ball", { diameter: 0.6, segments: 32 }, scene), mats.rock).position.set(cx - 1.6, 0.3, 2.4);
  put(MeshBuilder.CreateBox("shadow:contact:gapA", { width: 0.5, height: 0.5, depth: 0.5 }, scene), null).position.set(cx + 2.6, 0.25, 1);
  put(MeshBuilder.CreateBox("shadow:contact:gapB", { width: 0.5, height: 0.5, depth: 0.5 }, scene), null).position.set(cx + 3.12, 0.25, 1); // 2 cm gap
  const lean = put(MeshBuilder.CreateBox("shadow:contact:lean", { width: 1.8, height: 0.08, depth: 0.25 }, scene), mats.wood);
  lean.rotation.z = Math.PI / 6; // 30°, lower end resting on the ground
  lean.position.set(cx + 0.2 + 0.9 * Math.cos(Math.PI / 6), 0.9 * Math.sin(Math.PI / 6) + 0.035, 2.4);

  // ---------- F: foliage (alpha cutout) ----------
  const fx = SHADOW_ZONES[2]!.x;
  const leafTex = new DynamicTexture("shadowlab:leafmask", { width: 512, height: 512 }, scene, true);
  {
    const g = leafTex.getContext() as unknown as CanvasRenderingContext2D;
    g.clearRect(0, 0, 512, 512);
    const r = rng(7);
    for (let i = 0; i < 95; i++) {
      const x = 30 + r() * 452, y = 30 + r() * 452, a = r() * Math.PI, l = 22 + r() * 30;
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.fillStyle = `rgb(${60 + r() * 40 | 0},${100 + r() * 50 | 0},${35 + r() * 25 | 0})`;
      g.beginPath();
      g.ellipse(0, 0, l, l * 0.42, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    leafTex.update(true);
    leafTex.hasAlpha = true;
  }
  textures.push(leafTex);
  const leafMat = new PBRMaterial("shadow:leaf", scene);
  leafMat.albedoTexture = leafTex;
  leafMat.useAlphaFromAlbedoTexture = true;
  leafMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
  leafMat.alphaCutOff = 0.5;
  leafMat.metallic = 0;
  leafMat.roughness = 0.75;
  leafMat.backFaceCulling = false;
  leafMat.twoSidedLighting = true;
  materials.push(leafMat);

  put(MeshBuilder.CreateCylinder("shadow:foliage:trunk", { height: 4.2, diameterTop: 0.25, diameterBottom: 0.4, tessellation: 24 }, scene), mats.wood).position.set(fx, 2.1, 2);
  const r = rng(42);
  const cards: Mesh[] = [];
  for (let i = 0; i < 40; i++) {
    const c = MeshBuilder.CreatePlane(`shadow:foliage:card${i}`, { size: 1.3 }, scene);
    const th = r() * Math.PI * 2, rad = 0.4 + r() * 1.9, hgt = 3.1 + r() * 1.6;
    c.position.set(fx + Math.cos(th) * rad, hgt, 2 + Math.sin(th) * rad);
    c.rotation.set(Math.PI / 2 + (r() - 0.5) * 1.2, r() * Math.PI * 2, (r() - 0.5) * 0.8);
    cards.push(c);
  }
  const canopy = Mesh.MergeMeshes(cards, true, true, undefined, false, false)!;
  canopy.name = "shadow:foliage:canopy";
  put(canopy, leafMat);

  const holeTex = new DynamicTexture("shadowlab:holes", { width: 256, height: 256 }, scene, true);
  {
    const g = holeTex.getContext() as unknown as CanvasRenderingContext2D;
    g.clearRect(0, 0, 256, 256);
    g.fillStyle = "rgb(70,110,45)";
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2 === 0) g.fillRect(x * 32, y * 32, 32, 32);
    holeTex.update(true);
    holeTex.hasAlpha = true;
  }
  textures.push(holeTex);
  const holeMat = new PBRMaterial("shadow:holes", scene);
  holeMat.albedoTexture = holeTex;
  holeMat.useAlphaFromAlbedoTexture = true;
  holeMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
  holeMat.alphaCutOff = 0.5;
  holeMat.metallic = 0;
  holeMat.roughness = 0.8;
  holeMat.backFaceCulling = false;
  holeMat.twoSidedLighting = true;
  materials.push(holeMat);
  const holes = put(MeshBuilder.CreatePlane("shadow:foliage:holes", { size: 2 }, scene), holeMat);
  holes.rotation.x = Math.PI / 2; // horizontal, 2 m above the ground
  holes.position.set(fx + 4.2, 2, 0.6);

  // ---------- R: range corridor ----------
  const rx = SHADOW_ZONES[3]!.x;
  const walkLen = 165;
  const walk = put(MeshBuilder.CreateBox("shadow:range:walkway", { width: 10, height: 0.04, depth: walkLen }, scene), null, false);
  walk.position.set(rx, 0.02, RANGE_EYE_Z + 2 - walkLen / 2);
  const posts: { d: number; pos: Vector3 }[] = [];
  RANGE_DISTANCES.forEach((d, i) => {
    const side = i % 2 === 0 ? -1.8 : 1.8;
    const z = RANGE_EYE_Z - d;
    const post = put(MeshBuilder.CreateBox(`shadow:range:post${d}`, { width: 0.3, height: 2.2, depth: 0.3 }, scene), null);
    post.position.set(rx + side, 1.14, z);
    put(MeshBuilder.CreateBox(`shadow:range:cap${d}`, { width: 1.2, height: 0.12, depth: 0.3 }, scene), null).position.set(rx + side, 2.3, z);
    posts.push({ d, pos: new Vector3(rx + side, 1.14, z) });
  });

  // ---------- S5: colour comparison (Stage 1.3, fixed camera) ----------
  // accepted PBR materials + foliage + neutral references: 18 % grey card, white & black matte
  // spheres (highlight roll-off / crushed blacks), a chrome sphere (reflections), colour swatches.
  const kx = SHADOW_ZONES[4]!.x;
  const matte = (name: string, rgb: readonly [number, number, number], metallic = 0, roughness = 0.6) => {
    const m = new PBRMaterial(`shadow:color:${name}`, scene);
    m.albedoColor = new Color3(rgb[0], rgb[1], rgb[2]);
    m.metallic = metallic;
    m.roughness = roughness;
    materials.push(m);
    return m;
  };
  put(MeshBuilder.CreateBox("shadow:color:rock", { width: 1.1, height: 0.7, depth: 0.9 }, scene), mats.rock).position.set(kx - 3.2, 0.35, 1.2);
  put(MeshBuilder.CreateBox("shadow:color:wood", { width: 1.2, height: 0.25, depth: 0.5 }, scene), mats.wood).position.set(kx - 1.9, 0.125, 0.6);
  put(MeshBuilder.CreateBox("shadow:color:moss", { width: 0.9, height: 0.55, depth: 0.9 }, scene), mats.moss).position.set(kx - 1.7, 0.275, 1.9);
  put(MeshBuilder.CreateSphere("shadow:color:white", { diameter: 0.6, segments: 32 }, scene), matte("white", [0.8, 0.8, 0.8], 0, 0.5)).position.set(kx - 0.5, 0.3, 0.9);
  put(MeshBuilder.CreateSphere("shadow:color:black", { diameter: 0.6, segments: 32 }, scene), matte("black", [0.04, 0.04, 0.04], 0, 0.6)).position.set(kx + 0.3, 0.3, 0.9);
  put(MeshBuilder.CreateSphere("shadow:color:chrome", { diameter: 0.6, segments: 48 }, scene), matte("chrome", [0.95, 0.93, 0.88], 1, 0.08)).position.set(kx + 1.1, 0.3, 0.9);
  const card = put(MeshBuilder.CreateBox("shadow:color:grey18", { width: 0.9, height: 1.2, depth: 0.04 }, scene), matte("grey18", [0.18, 0.18, 0.18], 0, 0.9));
  card.position.set(kx + 2.3, 0.6, 1.6);
  card.rotation.y = -0.35;
  swatches.forEach((sw, i) => {
    put(MeshBuilder.CreateBox(`shadow:color:sw${i}`, { width: 0.32, height: 0.32, depth: 0.04 }, scene), matte(`sw${i}`, sw)).position.set(kx - 0.9 + i * 0.36, 0.16, 0.25);
  });
  const bush: Mesh[] = [];
  const rb = rng(9);
  for (let i = 0; i < 14; i++) {
    const c = MeshBuilder.CreatePlane(`shadow:color:leaf${i}`, { size: 0.9 }, scene);
    c.position.set(kx + 0.6 + (rb() - 0.5) * 1.4, 0.45 + rb() * 0.7, 2.4 + (rb() - 0.5) * 1.0);
    c.rotation.set((rb() - 0.5) * 2, rb() * Math.PI * 2, (rb() - 0.5) * 1.2);
    bush.push(c);
  }
  const bushMesh = Mesh.MergeMeshes(bush, true, true, undefined, false, false)!;
  bushMesh.name = "shadow:color:bush";
  put(bushMesh, leafMat);

  for (const m of meshes) {
    m.receiveShadows = true;
    m.isPickable = false;
  }
  return {
    meshes,
    casters,
    materials,
    textures,
    probes: {
      cubeBase: new Vector3(ex - 1.5, 0, 1),
      holesCardCenter: holes.position.clone(),
      holesCardSize: 2,
      holesGroundCenter: new Vector3(fx + 4.2, 0, 0.6),
      rangePosts: posts,
      edgePole: pole.position.clone(),
    },
  };
}
