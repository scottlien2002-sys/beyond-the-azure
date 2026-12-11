/**
 * Stage 3.1 — water surface shading as a MaterialPlugin on PBRMaterial (alpha blended).
 * The PBR core supplies IBL sky reflection, Fresnel, the sun's specular highlight, fog and the
 * scene's image processing; the plugin adds, per fragment:
 *   - flowing ripples: procedural gradient noise advected along the flow (no normal-map texture),
 *     1 / 2 / 3 octaves by quality tier
 *   - depth colour: clear shallow water over the visible bed → deeper teal; alpha rises with depth
 *     (cheap refraction stand-in: the stream bed stays visible through shallow water)
 *   - foam: rapids, drop lips, fall curtain and a thin shore line (depth ≈ 0), noise-broken
 * Per-vertex attributes (emeraldWater.ts): btaWater = (depth, foam, flowX, flowZ),
 * btaWaterUV = (along m, across m, speed m/s, fall flag).
 * Injection points CUSTOM_FRAGMENT_BEFORE_LIGHTS / UPDATE_ALPHA: reports/stage2/pbr-shader-points.txt.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { WindPlugin } from "./windMaterial.ts";

class WaterDefines extends MaterialDefines {
  BTA_WATER = false;
}

export interface WaterLook {
  /** ripple octaves 1–3 (quality tier) */
  octaves: number;
  normalStrength: number;
  foamStrength: number;
  shallow: [number, number, number];
  deep: [number, number, number];
}

export const WATER_TIER: Record<"low" | "medium" | "high", Pick<WaterLook, "octaves" | "foamStrength">> = {
  low: { octaves: 1, foamStrength: 0.8 },
  medium: { octaves: 2, foamStrength: 1 },
  high: { octaves: 3, foamStrength: 1 },
};

export class WaterPlugin extends MaterialPluginBase {
  look: WaterLook;

  constructor(material: PBRMaterial, look: WaterLook) {
    super(material, "BTAWater", 220, new WaterDefines());
    this.look = look;
    this._enable(true);
  }

  override getClassName(): string {
    return "BTAWaterPlugin";
  }

  override prepareDefines(defines: WaterDefines): void {
    defines.BTA_WATER = true;
  }

  override getAttributes(attributes: string[]): void {
    attributes.push("btaWater", "btaWaterUV");
  }

  override getUniforms() {
    return {
      ubo: [
        { name: "btaWaterA", size: 4, type: "vec4" },
        { name: "btaWaterS", size: 4, type: "vec4" },
        { name: "btaWaterD", size: 4, type: "vec4" },
      ],
      fragment: `#ifdef BTA_WATER
uniform vec4 btaWaterA;
uniform vec4 btaWaterS;
uniform vec4 btaWaterD;
#endif`,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    const l = this.look;
    ubo.updateFloat4("btaWaterA", WindPlugin.time, l.octaves, l.normalStrength, l.foamStrength);
    ubo.updateFloat4("btaWaterS", l.shallow[0], l.shallow[1], l.shallow[2], 0);
    ubo.updateFloat4("btaWaterD", l.deep[0], l.deep[1], l.deep[2], 0);
  }

  override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: `#ifdef BTA_WATER
attribute vec4 btaWater;
attribute vec4 btaWaterUV;
varying vec4 vBtaW;
varying vec4 vBtaUV;
#endif`,
        CUSTOM_VERTEX_MAIN_END: `#ifdef BTA_WATER
vBtaW = btaWater;
vBtaUV = btaWaterUV;
#endif`,
      };
    if (shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `#ifdef BTA_WATER
varying vec4 vBtaW;
varying vec4 vBtaUV;
float btaH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float btaN(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(btaH(i), btaH(i + vec2(1.0, 0.0)), u.x), mix(btaH(i + vec2(0.0, 1.0)), btaH(i + vec2(1.0, 1.0)), u.x), u.y);
}
// ripple height in (along, across) metres; flow advects it along +along
float btaRipple(vec2 p, float t, float speed, float oct) {
  vec2 q = p - vec2(t * speed, 0.0);
  float h = btaN(q * vec2(1.3, 2.1)) * 0.55;
  if (oct > 1.5) h += btaN(q * vec2(3.1, 4.3) + vec2(t * 0.35, 1.7)) * 0.3;
  if (oct > 2.5) h += btaN(q * vec2(7.9, 9.7) - vec2(t * 0.6, 3.1)) * 0.15;
  return h;
}
#endif`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `#ifdef BTA_WATER
{
  float t = btaWaterA.x, oct = btaWaterA.y;
  float depth = vBtaW.x, foamIn = vBtaW.y;
  vec2 flow = normalize(vBtaW.zw + vec2(1e-5));
  vec2 p = vBtaUV.xy;
  float speed = vBtaUV.z, fall = vBtaUV.w;
  float e = 0.06;
  float h0 = btaRipple(p, t, speed, oct);
  float hx = btaRipple(p + vec2(e, 0.0), t, speed, oct);
  float hy = btaRipple(p + vec2(0.0, e), t, speed, oct);
  vec2 g = vec2(hx - h0, hy - h0) / e * btaWaterA.z * (fall > 0.5 ? 0.4 : 1.0);
  // along → flow direction, across → its left normal (world xz)
  vec2 gw = g.x * flow + g.y * vec2(-flow.y, flow.x);
  normalW = normalize(normalW + vec3(-gw.x, 0.0, -gw.y) * 0.35);
  // foam: drop lips / rapids / fall (advected streaks) + a thin shore line
  float streak = btaN(vec2(p.x * 0.9 - t * speed * 1.2, p.y * 3.0)) * 0.6 + btaN(vec2(p.x * 2.7 - t * speed * 1.6, p.y * 6.0)) * 0.4;
  float shore = (1.0 - smoothstep(0.015, 0.09, depth)) * smoothstep(0.35, 0.75, btaN(p * 4.0 + t * 0.2));
  float foam = clamp(smoothstep(0.35, 0.85, streak + foamIn * 0.55 - 0.25) * foamIn + shore * 0.5, 0.0, 1.0) * btaWaterA.w;
  vec3 col = mix(btaWaterS.rgb, btaWaterD.rgb, smoothstep(0.05, 1.1, depth));
  surfaceAlbedo = mix(col, vec3(0.86, 0.9, 0.92), foam);
  // shallow water shows the bed; deep pools and foam are opaque
  alpha = clamp(mix(0.2, 0.86, smoothstep(0.03, 1.1, depth)) + foam * 0.8, 0.0, 0.97);
  alpha *= smoothstep(0.0, 0.025, depth) * (1.0 - fall) + fall;
}
#endif`,
    };
  }
}
