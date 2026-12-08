import { Vector3, Color3 } from "@babylonjs/core/Maths/math";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import {
  lightDirFromAzEl,
  azElFromLightDir,
  azimuthOf,
  sunColorOf,
  clampSun,
  sunStateFromPreset,
  parseSunState,
  SUN_PRESETS,
  type SunState,
  type SunPresetId,
  type Vec3,
} from "../lighting/sunMath.ts";
import type { EnvironmentLighting } from "./environmentLighting.ts";

const STORE_KEY = "bta.sun.v1";

export interface SunInfo {
  state: SunState;
  /** DirectionalLight.direction actually applied */
  direction: Vec3;
  /** azimuth/elevation of the applied direction (in HDRI mode: the HDRI's light) */
  azimuthDeg: number;
  elevationDeg: number;
  colorLinear: Vec3;
  intensity: number;
  hdriDominantAzimuthDeg: number | null;
  hdriRotationDeg: number | null;
  saved: boolean;
}

/**
 * Single main sun (one DirectionalLight) for the game and the lab. Stage 1.2.
 *  - "hdri" mode: direction follows the HDRI's dominant light (Stage 1.1 accepted baseline)
 *  - "manual" mode: azimuth / elevation; optionally rotates the HDRI so its dominant light has
 *    the same azimuth (sky, IBL and sun stay consistent; HDRI elevation cannot be changed)
 *  - colour from colour temperature (linear), intensity separate; exposure is NOT touched here.
 */
export class SunLighting {
  state: SunState = sunStateFromPreset("hdri");
  env: EnvironmentLighting | null = null;
  private saved = false;
  onChange: (() => void) | null = null;

  constructor(readonly light: DirectionalLight) {}

  attachEnvironment(env: EnvironmentLighting): void {
    this.env = env;
    env.onApply = () => {
      if (this.state.mode === "hdri") this.applyDirection();
    };
    this.apply();
  }

  setPreset(id: SunPresetId): void {
    this.state = { ...sunStateFromPreset(id), alignHdri: this.state.alignHdri, enabled: this.state.enabled };
    this.apply();
  }

  set(partial: Partial<SunState>): void {
    const next = { ...this.state, ...partial };
    const touchesSun = ["azimuthDeg", "elevationDeg", "kelvin", "intensity", "mode"].some((k) => k in partial);
    if (touchesSun && !("presetId" in partial)) next.presetId = "custom";
    if ("kelvin" in partial) next.fixedColor = null;
    // leaving HDRI mode keeps the current direction as the manual starting point
    if (partial.mode === "manual" && this.state.mode === "hdri" && !("azimuthDeg" in partial)) {
      const ae = azElFromLightDir([this.light.direction.x, this.light.direction.y, this.light.direction.z]);
      next.azimuthDeg = ae.azimuthDeg;
      next.elevationDeg = ae.elevationDeg;
    }
    this.state = clampSun(next);
    this.apply();
  }

  /** Re-apply direction, colour, intensity and the HDRI alignment. */
  apply(): void {
    const s = this.state;
    const c = sunColorOf(s);
    this.light.diffuse = new Color3(c[0], c[1], c[2]);
    this.light.specular = new Color3(c[0], c[1], c[2]);
    this.light.intensity = s.intensity;
    this.light.setEnabled(s.enabled);
    if (s.mode === "manual" && s.alignHdri && this.env) {
      const rot = this.env.rotationForWorldAzimuth(s.azimuthDeg);
      // env.set() calls onApply, which only touches the sun in HDRI mode
      if (rot !== null && Math.abs(rot - this.env.state.rotationDeg) > 1e-6) this.env.set({ rotationDeg: rot });
    }
    this.applyDirection();
    this.onChange?.();
  }

  private applyDirection(): void {
    if (this.state.mode === "hdri") {
      const d = this.env?.dominantDirection();
      if (d && d.y > 0.05) this.light.direction = d.scale(-1);
    } else {
      const d = lightDirFromAzEl(this.state.azimuthDeg, this.state.elevationDeg);
      this.light.direction = new Vector3(d[0], d[1], d[2]);
    }
  }

  info(): SunInfo {
    const d = this.light.direction.clone().normalize();
    const ae = azElFromLightDir([d.x, d.y, d.z]);
    const dom = this.env?.dominantDirection();
    const c = this.light.diffuse;
    return {
      state: { ...this.state },
      direction: [d.x, d.y, d.z],
      azimuthDeg: ae.azimuthDeg,
      elevationDeg: ae.elevationDeg,
      colorLinear: [c.r, c.g, c.b],
      intensity: this.light.intensity,
      hdriDominantAzimuthDeg: dom ? azimuthOf([dom.x, dom.y, dom.z]) : null,
      hdriRotationDeg: this.env ? this.env.state.rotationDeg : null,
      saved: this.saved,
    };
  }

  /** Settings persistence (per viewer, this browser). Failures are non-fatal and reported. */
  save(): boolean {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.state));
      this.saved = true;
      return true;
    } catch {
      return false;
    }
  }

  restore(): boolean {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
    } catch {
      return false;
    }
    const s = parseSunState(raw);
    if (!s) return false;
    this.state = s;
    this.apply();
    return true;
  }

  resetDefaults(): void {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* storage unavailable */
    }
    this.saved = false;
    this.state = sunStateFromPreset("hdri");
    this.apply();
  }

  static presets() {
    return SUN_PRESETS;
  }
}
