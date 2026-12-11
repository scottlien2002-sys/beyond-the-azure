/**
 * Stage 2.2 — GPU vertex wind for vegetation (MaterialPlugin on PBRMaterial; no per-object CPU work).
 * Per-vertex attribute btaWind: x sway weight (0 trunk base → 1 tips; trunks stay rigid), y phase,
 * z flutter (leaf cards / grass blades), w branch bend weight. The displacement is applied in world
 * space after the instance transform (thin instances sway coherently with the wind direction) and
 * fades out with camera distance (far trees cost nothing and do not shimmer).
 * Injection point CUSTOM_VERTEX_UPDATE_WORLDPOS verified in reports/stage2/pbr-shader-points.txt.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";

class WindDefines extends MaterialDefines {
  BTA_WIND = false;
}

export interface WindProfile {
  /** metres of sway at weight 1 */
  sway: number;
  /** metres of leaf / blade flutter */
  flutter: number;
  /** sway frequency (Hz) */
  freq: number;
}

export const WIND = { dirX: 0.8, dirZ: 0.6, strength: 1, fadeStart: 35, fadeEnd: 70 };

export class WindPlugin extends MaterialPluginBase {
  profile: WindProfile;
  static time = 0;
  /** tests / screenshots: hold the wind at a fixed time (null = live) */
  static frozen: number | null = null;

  constructor(material: PBRMaterial, profile: WindProfile) {
    super(material, "BTAWind", 210, new WindDefines());
    this.profile = profile;
    this._enable(true);
  }

  override getClassName(): string {
    return "BTAWindPlugin";
  }

  override prepareDefines(defines: WindDefines): void {
    defines.BTA_WIND = true;
  }

  override getAttributes(attributes: string[]): void {
    attributes.push("btaWind");
  }

  override getUniforms() {
    return {
      ubo: [
        { name: "btaWindA", size: 4, type: "vec4" },
        { name: "btaWindB", size: 4, type: "vec4" },
      ],
      vertex: `#ifdef BTA_WIND
uniform vec4 btaWindA;
uniform vec4 btaWindB;
#endif`,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    const p = this.profile;
    ubo.updateFloat4("btaWindA", WIND.dirX, WIND.dirZ, WindPlugin.time, WIND.strength);
    ubo.updateFloat4("btaWindB", p.sway, p.flutter, p.freq, 1 / Math.max(1, WIND.fadeEnd - WIND.fadeStart));
  }

  override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== "vertex") return null;
    return {
      CUSTOM_VERTEX_DEFINITIONS: `#ifdef BTA_WIND
attribute vec4 btaWind;
#endif`,
      CUSTOM_VERTEX_UPDATE_WORLDPOS: `#ifdef BTA_WIND
{
  vec3 inst = finalWorld[3].xyz;
  float fade = 1.0 - clamp((length(vEyePosition.xyz - inst) - ${WIND.fadeStart.toFixed(1)}) * btaWindB.w, 0.0, 1.0);
  float t = btaWindA.z * btaWindB.z * 6.2831;
  float ph = dot(inst.xz, vec2(0.071, 0.113)) + btaWind.y * 6.2831;
  // main sway: slow, coherent along the wind, gusts from two sines
  float gust = 0.6 + 0.4 * sin(t * 0.37 + inst.x * 0.05) * sin(t * 0.23 + inst.z * 0.04);
  float s = (sin(t + ph) * 0.6 + 0.4) * gust * btaWindA.w;
  vec2 dir = vec2(btaWindA.x, btaWindA.y);
  float w = btaWind.x * btaWind.x;
  worldPos.xz += dir * s * w * btaWindB.x * fade;
  worldPos.y -= abs(s) * w * btaWindB.x * 0.15 * fade;
  // leaf / blade flutter: fast, small, per vertex
  float f = sin(t * 3.7 + ph * 5.0 + worldPos.y * 1.7) * btaWind.z * btaWindB.y * fade;
  worldPos.xyz += vec3(f * 0.6, f * 0.3, f * 0.5);
  vPositionW = worldPos.xyz;
}
#endif`,
    };
  }
}
