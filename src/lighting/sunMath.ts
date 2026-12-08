/**
 * Sun lighting math (engine-independent, unit-tested). Stage 1.2.
 *
 * Conventions (Babylon left-handed world, Y up):
 *  - azimuth: degrees, 0 = sun towards +Z, 90 = sun towards +X (clockwise seen from above)
 *  - elevation: degrees above the horizon
 *  - "toSun" is the unit vector pointing from the scene to the sun;
 *    DirectionalLight.direction is the opposite (the direction light travels).
 */

export type Vec3 = [number, number, number];

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function wrapDeg(a: number): number {
  return ((a % 360) + 360) % 360;
}

/** Unit vector from the scene towards the sun. */
export function toSunFromAzEl(azDeg: number, elDeg: number): Vec3 {
  const az = azDeg * D2R;
  const el = elDeg * D2R;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}

/** DirectionalLight.direction for a sun at (azimuth, elevation). */
export function lightDirFromAzEl(azDeg: number, elDeg: number): Vec3 {
  const t = toSunFromAzEl(azDeg, elDeg);
  return [-t[0], -t[1], -t[2]];
}

/** Inverse of lightDirFromAzEl. */
export function azElFromLightDir(dir: Vec3): { azimuthDeg: number; elevationDeg: number } {
  const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const t: Vec3 = [-dir[0] / l, -dir[1] / l, -dir[2] / l];
  return { azimuthDeg: wrapDeg(Math.atan2(t[0], t[2]) * R2D), elevationDeg: Math.asin(Math.max(-1, Math.min(1, t[1]))) * R2D };
}

/** Azimuth (deg) of any direction vector, same convention. */
export function azimuthOf(v: Vec3): number {
  return wrapDeg(Math.atan2(v[0], v[2]) * R2D);
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Black-body colour temperature → linear RGB, normalised so the largest channel is 1.
 * Tanner Helland's fit of the CIE 1964 10° black-body locus in sRGB (valid 1000–40000 K, error
 * under ~1 % for 2000–10000 K), converted to linear. Intensity is controlled separately.
 */
export function kelvinToLinearRgb(kelvin: number): Vec3 {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const lin = [r, g, b].map((c) => srgbToLinear(Math.max(0, Math.min(255, c)) / 255)) as Vec3;
  const m = Math.max(...lin);
  return [lin[0] / m, lin[1] / m, lin[2] / m];
}

export type SunPresetId = "hdri" | "morning" | "afternoon" | "low";

export interface SunPreset {
  id: SunPresetId;
  label: string;
  /** "hdri": direction follows the HDRI's dominant light (Stage 1.1 baseline) */
  mode: "hdri" | "manual";
  azimuthDeg: number;
  elevationDeg: number;
  kelvin: number;
  intensity: number;
  /** exact linear colour instead of the colour-temperature fit (baseline keeps the accepted Stage 1.1 colour) */
  fixedColor?: Vec3;
}

/**
 * Test lighting presets. Exposure, tone mapping, IBL (C preset, 1.0) and every other
 * non-compared parameter stay fixed when switching between them (Stage 1.3 owns colour/exposure).
 * Azimuths keep the sun on the camera side of the default lab view (camera looks towards +Z).
 */
export const SUN_PRESETS: readonly SunPreset[] = [
  // accepted Stage 1.1 sun: linear [1, 0.94, 0.86] (≈ 6100 K), intensity 2.2, direction from the HDRI
  { id: "hdri", label: "基準（跟隨 HDRI）", mode: "hdri", azimuthDeg: 0, elevationDeg: 0, kelvin: 6100, intensity: 2.2, fixedColor: [1.0, 0.94, 0.86] },
  { id: "morning", label: "A 上午柔和", mode: "manual", azimuthDeg: 120, elevationDeg: 32, kelvin: 5000, intensity: 1.8 },
  { id: "afternoon", label: "B 午後自然", mode: "manual", azimuthDeg: 215, elevationDeg: 52, kelvin: 5600, intensity: 2.2 },
  { id: "low", label: "C 低角度暖光", mode: "manual", azimuthDeg: 250, elevationDeg: 11, kelvin: 3400, intensity: 1.6 },
];

export const SUN_LIMITS = { elevationMin: 3, elevationMax: 85, intensityMin: 0, intensityMax: 5, kelvinMin: 2000, kelvinMax: 10000 } as const;

export interface SunState {
  presetId: SunPresetId | "custom";
  mode: "hdri" | "manual";
  azimuthDeg: number;
  elevationDeg: number;
  kelvin: number;
  intensity: number;
  /** manual mode: rotate the HDRI so its dominant light has the same azimuth as the sun */
  alignHdri: boolean;
  enabled: boolean;
  /** exact colour in use (null = from kelvin) */
  fixedColor: Vec3 | null;
}

export function sunColorOf(s: Pick<SunState, "kelvin" | "fixedColor">): Vec3 {
  return s.fixedColor ? [s.fixedColor[0], s.fixedColor[1], s.fixedColor[2]] : kelvinToLinearRgb(s.kelvin);
}

export function clampSun(s: SunState): SunState {
  return {
    ...s,
    azimuthDeg: wrapDeg(s.azimuthDeg),
    elevationDeg: Math.max(SUN_LIMITS.elevationMin, Math.min(SUN_LIMITS.elevationMax, s.elevationDeg)),
    kelvin: Math.max(SUN_LIMITS.kelvinMin, Math.min(SUN_LIMITS.kelvinMax, s.kelvin)),
    intensity: Math.max(SUN_LIMITS.intensityMin, Math.min(SUN_LIMITS.intensityMax, s.intensity)),
  };
}

export function sunStateFromPreset(id: SunPresetId): SunState {
  const p = SUN_PRESETS.find((x) => x.id === id)!;
  return { presetId: p.id, mode: p.mode, azimuthDeg: p.azimuthDeg, elevationDeg: p.elevationDeg, kelvin: p.kelvin, intensity: p.intensity, alignHdri: true, enabled: true, fixedColor: p.fixedColor ? [...p.fixedColor] : null };
}

/** Parse a stored state; anything malformed returns null (caller falls back to defaults). */
export function parseSunState(json: string | null): SunState | null {
  if (!json) return null;
  try {
    const o = JSON.parse(json) as Partial<SunState>;
    const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
    if (!num(o.azimuthDeg) || !num(o.elevationDeg) || !num(o.kelvin) || !num(o.intensity)) return null;
    if (o.mode !== "hdri" && o.mode !== "manual") return null;
    const ids = [...SUN_PRESETS.map((p) => p.id), "custom"];
    return clampSun({
      presetId: ids.includes(o.presetId as string) ? (o.presetId as SunState["presetId"]) : "custom",
      mode: o.mode,
      azimuthDeg: o.azimuthDeg!,
      elevationDeg: o.elevationDeg!,
      kelvin: o.kelvin!,
      intensity: o.intensity!,
      alignHdri: o.alignHdri !== false,
      enabled: o.enabled !== false,
      fixedColor: Array.isArray(o.fixedColor) && o.fixedColor.length === 3 && o.fixedColor.every((v) => num(v) && v >= 0 && v <= 4) ? [o.fixedColor[0]!, o.fixedColor[1]!, o.fixedColor[2]!] : null,
    });
  } catch {
    return null;
  }
}
