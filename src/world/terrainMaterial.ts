/**
 * Stage 2.1 / 2.3 — Emerald Forest terrain material: a MaterialPlugin on Babylon's PBRMaterial
 * (lighting, IBL, shadows, image processing, fog stay Babylon's own) that replaces the surface
 * albedo and normal with a 4-layer blend driven by the baked splat:
 *   R grass, G forest dirt, B rock, A (= 1 − R − G − B) stone road.
 * Each layer is sampled in world space at its real-world size (Poly Haven dimensions).
 * Anti-tiling (Stage 1.6 far-field grid): grass and dirt are also sampled at a second, rotated and
 * 3.7× larger scale and the two are blended by camera distance; a low-frequency world-space noise
 * modulates brightness and hue. Height-aware blending lets stones and rock poke through softly.
 * Samplers: splat + 4 albedo + 4 normal = 9 (+ Babylon's IBL / BRDF / shadow ≈ 12 < 16 on iOS).
 * Per-layer ORM maps are not sampled (sampler budget): roughness is the material's constant and
 * AO comes from the scans' albedo cavity shading — recorded in the Stage 2 decision record.
 * Injection points verified against the locked Babylon 9.38.1 shader (reports/stage2/pbr-shader-points.txt):
 * surfaceAlbedo / normalW are mutable locals before CUSTOM_FRAGMENT_BEFORE_LIGHTS.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";

export interface TerrainLayer {
  albedo: Texture;
  normal: Texture;
  /** real-world tile size in metres */
  sizeM: number;
  /** linear albedo multiplier (Stage 1.4 grass tint) */
  tint: [number, number, number];
}

export const TERRAIN_SAMPLERS = ["btaSplat", "btaAlb0", "btaAlb1", "btaAlb2", "btaAlb3", "btaNor0", "btaNor1", "btaNor2", "btaNor3"] as const;

class TerrainDefines extends MaterialDefines {
  BTA_TERRAIN = false;
}

const srgbBuffer = (t: BaseTexture): boolean => !!(t.getInternalTexture() as unknown as { _useSRGBBuffer?: boolean } | null)?._useSRGBBuffer;

export class TerrainPlugin extends MaterialPluginBase {
  layers: TerrainLayer[] = [];
  splat: Texture | null = null;
  /** map extent: x0, z0, size (m) */
  extent: [number, number, number] = [-75, -75, 150];
  /** distance (m) over which the large-scale anti-tiling sample takes over */
  farBlend: [number, number] = [14, 55];
  macroStrength = 0.2;

  constructor(material: PBRMaterial) {
    super(material, "BTATerrain", 200, new TerrainDefines());
    this._enable(true);
  }

  override getClassName(): string {
    return "BTATerrainPlugin";
  }

  override prepareDefines(defines: TerrainDefines): void {
    defines.BTA_TERRAIN = true;
  }

  override isReadyForSubMesh(): boolean {
    if (!this.splat || this.layers.length !== 4) return false;
    return this.splat.isReady() && this.layers.every((l) => l.albedo.isReady() && l.normal.isReady());
  }

  override getSamplers(samplers: string[]): void {
    samplers.push(...TERRAIN_SAMPLERS);
  }

  override getUniforms() {
    return {
      ubo: [
        { name: "btaExtent", size: 4, type: "vec4" },
        { name: "btaScales", size: 4, type: "vec4" },
        { name: "btaFar", size: 4, type: "vec4" },
        { name: "btaTint0", size: 4, type: "vec4" },
        { name: "btaTint1", size: 4, type: "vec4" },
        { name: "btaTint2", size: 4, type: "vec4" },
        { name: "btaTint3", size: 4, type: "vec4" },
      ],
      fragment: `#ifdef BTA_TERRAIN
uniform vec4 btaExtent;
uniform vec4 btaScales;
uniform vec4 btaFar;
uniform vec4 btaTint0;
uniform vec4 btaTint1;
uniform vec4 btaTint2;
uniform vec4 btaTint3;
#endif`,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    if (!this.splat || this.layers.length !== 4) return;
    const L = this.layers;
    ubo.updateFloat4("btaExtent", this.extent[0], this.extent[1], 1 / this.extent[2], 0);
    ubo.updateFloat4("btaScales", 1 / L[0]!.sizeM, 1 / L[1]!.sizeM, 1 / L[2]!.sizeM, 1 / L[3]!.sizeM);
    ubo.updateFloat4("btaFar", this.farBlend[0], 1 / Math.max(1, this.farBlend[1] - this.farBlend[0]), this.macroStrength, 0);
    // tint.w = 1 when the albedo texture is NOT hardware-decoded sRGB (shader linearises it)
    L.forEach((l, i) => ubo.updateFloat4(`btaTint${i}`, l.tint[0], l.tint[1], l.tint[2], srgbBuffer(l.albedo) ? 0 : 1));
    ubo.setTexture("btaSplat", this.splat);
    L.forEach((l, i) => {
      ubo.setTexture(`btaAlb${i}`, l.albedo);
      ubo.setTexture(`btaNor${i}`, l.normal);
    });
  }

  override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `#ifdef BTA_TERRAIN
uniform sampler2D btaSplat;
uniform sampler2D btaAlb0; uniform sampler2D btaAlb1; uniform sampler2D btaAlb2; uniform sampler2D btaAlb3;
uniform sampler2D btaNor0; uniform sampler2D btaNor1; uniform sampler2D btaNor2; uniform sampler2D btaNor3;
float btaHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float btaNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(btaHash(i), btaHash(i + vec2(1.0, 0.0)), u.x), mix(btaHash(i + vec2(0.0, 1.0)), btaHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec3 btaLin(vec3 c, float needLinear) { return needLinear > 0.5 ? pow(c, vec3(2.2)) : c; }
vec2 btaRot(vec2 p) { return vec2(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y); }
#endif`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `#ifdef BTA_TERRAIN
{
  vec2 wp = vPositionW.xz;
  vec2 suv = (wp - btaExtent.xy) * btaExtent.z;
  vec3 s3 = texture2D(btaSplat, suv).rgb;
  vec4 w = vec4(s3, max(0.0, 1.0 - s3.r - s3.g - s3.b));
  float dist = length(vEyePosition.xyz - vPositionW);
  float far = clamp((dist - btaFar.x) * btaFar.y, 0.0, 1.0);
  vec2 uv0 = wp * btaScales.x, uv1 = wp * btaScales.y, uv2 = wp * btaScales.z, uv3 = wp * btaScales.w;
  // anti-tiling: second sample at a rotated, 3.7x larger scale, faded in with distance
  vec2 big0 = btaRot(wp) * btaScales.x * 0.27, big1 = btaRot(wp) * btaScales.y * 0.27;
  vec4 a0 = texture2D(btaAlb0, uv0); vec4 a0b = texture2D(btaAlb0, big0);
  vec4 a1 = texture2D(btaAlb1, uv1); vec4 a1b = texture2D(btaAlb1, big1);
  vec3 c0 = btaLin(mix(a0.rgb, mix(a0.rgb, a0b.rgb, 0.5), far), btaTint0.w) * btaTint0.rgb;
  vec3 c1 = btaLin(mix(a1.rgb, mix(a1.rgb, a1b.rgb, 0.5), far), btaTint1.w) * btaTint1.rgb;
  // rock: tri-planar on steep ground (no smearing down the slopes)
  vec3 Ng = normalize(vNormalW);
  vec3 tw = pow(abs(Ng), vec3(4.0)); tw /= (tw.x + tw.y + tw.z);
  vec2 uvX = vPositionW.zy * btaScales.z, uvZ = vPositionW.xy * btaScales.z;
  // top projection also gets the rotated large-scale sample (rock was the most visible grid from afar)
  vec3 r2 = mix(texture2D(btaAlb2, uv2).rgb, texture2D(btaAlb2, btaRot(wp) * btaScales.z * 0.31).rgb, 0.5 * far);
  vec3 c2 = btaLin(r2 * tw.y + texture2D(btaAlb2, uvX).rgb * tw.x + texture2D(btaAlb2, uvZ).rgb * tw.z, btaTint2.w) * btaTint2.rgb;
  vec3 c3 = btaLin(texture2D(btaAlb3, uv3).rgb, btaTint3.w) * btaTint3.rgb;
  // height-aware blend: the brighter (higher) texels of stones / rock win at the transitions
  vec4 hgt = vec4(dot(c0, vec3(0.33)), dot(c1, vec3(0.33)), dot(c2, vec3(0.33)) + 0.1, dot(c3, vec3(0.33)) + 0.15);
  vec4 wb = w * (0.6 + hgt);
  wb = max(wb - (max(max(wb.x, wb.y), max(wb.z, wb.w)) - 0.35), 0.0);
  wb /= max(1e-4, wb.x + wb.y + wb.z + wb.w);
  vec3 alb = c0 * wb.x + c1 * wb.y + c2 * wb.z + c3 * wb.w;
  // macro variation: low-frequency brightness and hue drift in world space
  float m1 = btaNoise(wp * 0.031) * 0.65 + btaNoise(wp * 0.11) * 0.35;
  float m2 = btaNoise(wp * 0.017 + 17.0);
  alb *= 1.0 + (m1 - 0.5) * 2.0 * btaFar.z;
  // grass: dry olive patches and darker damp patches break the uniform "lawn" read
  float dry = smoothstep(0.45, 0.8, m2), lush = smoothstep(0.5, 0.15, m2);
  vec3 gAdj = mix(vec3(1.0), vec3(1.16, 1.0, 0.7), dry) * mix(vec3(1.0), vec3(0.8, 0.88, 0.84), lush);
  alb = mix(alb, alb * gAdj, clamp(wb.x * btaFar.z * 4.0, 0.0, 1.0));
  surfaceAlbedo = alb;
  // normals: blend tangent-space normals, apply on a world-aligned frame (terrain uv = world xz)
  vec3 n0 = texture2D(btaNor0, uv0).xyz * 2.0 - 1.0;
  vec3 n1 = texture2D(btaNor1, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = (texture2D(btaNor2, uv2).xyz * tw.y + texture2D(btaNor2, uvX).xyz * tw.x + texture2D(btaNor2, uvZ).xyz * tw.z) * 2.0 - 1.0;
  vec3 n3 = texture2D(btaNor3, uv3).xyz * 2.0 - 1.0;
  vec3 tn = normalize(n0 * wb.x + n1 * wb.y + n2 * wb.z + n3 * wb.w + vec3(0.0, 0.0, 0.001));
  tn.xy *= mix(1.0, 0.55, far);
  vec3 N = normalize(vNormalW);
  vec3 T = normalize(vec3(1.0, 0.0, 0.0) - N * N.x);
  vec3 B = normalize(cross(N, T));
  // world z grows with uv.y; the OpenGL normal map's +y points to +v
  normalW = normalize(T * tn.x - B * tn.y + N * tn.z);
}
#endif`,
    };
  }
}
