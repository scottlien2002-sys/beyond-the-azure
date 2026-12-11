/**
 * Reusable environment lighting: prefiltered .env IBL + independent background sky.
 *  - IBL: CubeTexture.CreateFromPrefilteredData (specular mip chain + spherical harmonics),
 *    assigned to scene.environmentTexture; strength = scene.environmentIntensity.
 *  - Background: a separate, sharper .env on a skybox; strength = texture.level.
 *    IBL and background are switched independently.
 *  - Rotation (Y) is applied to both cube textures and to the sun direction.
 *  - Nothing is re-generated per frame (no reflection probes / render targets).
 *  - The sun's direction is estimated from the IBL's first-order spherical harmonics
 *    (luminance-weighted dominant direction); cause/accuracy is approximate and documented.
 */
import type { Scene } from "@babylonjs/core/scene";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { BackgroundMaterial } from "@babylonjs/core/Materials/Background/backgroundMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { formatFromBabylonType, estimateTextureBytes } from "../rendering/gpuMemory.ts";

export interface EnvState {
  iblEnabled: boolean;
  backgroundEnabled: boolean;
  iblIntensity: number;
  backgroundLevel: number;
  rotationDeg: number;
}

export interface EnvInfo {
  iblUrl: string;
  bgUrl: string;
  iblLoaded: boolean;
  bgLoaded: boolean;
  iblLoadMs: number | null;
  bgLoadMs: number | null;
  iblSize: number;
  bgSize: number;
  iblGpuBytes: number;
  bgGpuBytes: number;
  iblTexelFormat: string;
  bgTexelFormat: string;
  dominantDir: [number, number, number] | null;
}

export class EnvironmentLighting {
  ibl: CubeTexture;
  background: CubeTexture;
  /** Stage 3.6: the lab HDRI is released while the formal map shows its own sky (≈21 MB GPU) */
  suspended = false;
  private skyMat: BackgroundMaterial | null = null;
  private skybox: Mesh | null = null;
  private readonly t0 = performance.now();
  private iblLoadMs: number | null = null;
  private bgLoadMs: number | null = null;
  private baseDominant: Vector3 | null = null;
  readonly state: EnvState = { iblEnabled: true, backgroundEnabled: true, iblIntensity: 1, backgroundLevel: 1, rotationDeg: 0 };

  constructor(
    private readonly scene: Scene,
    readonly iblUrl: string,
    readonly bgUrl: string,
    private readonly sun: DirectionalLight | null,
    private readonly offClearColor: Color4,
  ) {
    this.ibl = CubeTexture.CreateFromPrefilteredData(iblUrl, scene);
    this.ibl.name = "env:ibl";
    this.ibl.onLoadObservable.addOnce(() => {
      this.iblLoadMs = performance.now() - this.t0;
      this.computeDominant();
      this.apply();
    });
    this.background = CubeTexture.CreateFromPrefilteredData(bgUrl, scene);
    this.background.name = "env:bg";
    this.background.onLoadObservable.addOnce(() => {
      this.bgLoadMs = performance.now() - this.t0;
    });
    // Own skybox with BackgroundMaterial: unaffected by scene.environmentIntensity, so sky
    // brightness (texture.level) and IBL intensity are truly independent. No texture clone.
    this.background.coordinatesMode = Texture.SKYBOX_MODE;
    const sky = MeshBuilder.CreateBox("env:skybox", { size: 1000, sideOrientation: 1 }, scene);
    const skyMat = new BackgroundMaterial("env:skyMat", scene);
    skyMat.backFaceCulling = false;
    skyMat.reflectionTexture = this.background;
    skyMat.reflectionBlur = 0;
    skyMat.useRGBColor = false;
    skyMat.primaryColor = Color3.White();
    sky.material = skyMat;
    this.skyMat = skyMat;
    sky.infiniteDistance = true;
    sky.isPickable = false;
    sky.applyFog = false;
    this.skybox = sky;
    this.apply();
  }

  /** luminance-weighted first-order SH direction (texture space) */
  private computeDominant(): void {
    const sp = this.ibl.sphericalPolynomial;
    if (!sp) return;
    const lum = (c: { x: number; y: number; z: number }) => 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z;
    const d = new Vector3(lum(sp.x), lum(sp.y), lum(sp.z));
    if (d.lengthSquared() > 1e-12) this.baseDominant = d.normalize();
  }

  /** Dominant light direction in world space after rotation (points TOWARDS the light). */
  dominantDirection(): Vector3 | null {
    if (!this.baseDominant) return null;
    // CubeTexture.rotationY sets reflectionMatrix = RotationY(θ) and the shader samples the
    // texture with M · worldDir, so a texture-space direction maps to world as M⁻¹ · dir.
    // Verified by e2e S02b (IBL-only shading of a matte sphere at 90° / 270°).
    const m = Matrix.RotationY(-(this.state.rotationDeg * Math.PI) / 180);
    return Vector3.TransformNormal(this.baseDominant, m).normalize();
  }

  set(partial: Partial<EnvState>): void {
    Object.assign(this.state, partial);
    this.apply();
  }

  /** release the lab HDRI GPU textures (the caller owns scene.environmentTexture meanwhile) */
  suspend(): void {
    if (this.suspended) return;
    this.suspended = true;
    if (this.skyMat) this.skyMat.reflectionTexture = null;
    this.skybox?.setEnabled(false);
    if (this.scene.environmentTexture === this.ibl) this.scene.environmentTexture = null;
    this.ibl.dispose();
    this.background.dispose();
  }

  /** reload the lab HDRI (same files; re-applies the state when loaded) */
  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    this.ibl = CubeTexture.CreateFromPrefilteredData(this.iblUrl, this.scene);
    this.ibl.name = "env:ibl";
    this.ibl.onLoadObservable.addOnce(() => this.apply());
    this.background = CubeTexture.CreateFromPrefilteredData(this.bgUrl, this.scene);
    this.background.name = "env:bg";
    this.background.coordinatesMode = Texture.SKYBOX_MODE;
    if (this.skyMat) this.skyMat.reflectionTexture = this.background;
    this.apply();
  }

  apply(): void {
    if (this.suspended) return;
    const s = this.state;
    const rad = (s.rotationDeg * Math.PI) / 180;
    this.ibl.rotationY = rad;
    this.background.rotationY = rad;
    this.scene.environmentTexture = s.iblEnabled ? this.ibl : null;
    this.scene.environmentIntensity = s.iblEnabled ? s.iblIntensity : 0;
    this.background.level = s.backgroundLevel;
    if (this.skybox) this.skybox.setEnabled(s.backgroundEnabled);
    this.scene.clearColor = s.backgroundEnabled ? new Color4(0, 0, 0, 1) : this.offClearColor.clone();
    const dir = this.dominantDirection();
    if (this.sun && dir && dir.y > 0.05) this.sun.direction = dir.scale(-1);
    this.onApply?.();
  }

  /** Called after every apply() (Stage 1.2: the SunLighting module decides the sun direction). */
  onApply: (() => void) | null = null;

  /**
   * HDRI rotation (deg) that puts the dominant light at the given world azimuth
   * (0 = +Z, 90 = +X). Derived numerically from dominantDirection() so it always uses the
   * same verified rotation convention. null until the IBL is loaded.
   */
  rotationForWorldAzimuth(azimuthDeg: number): number | null {
    if (!this.baseDominant) return null;
    const azAt = (rotDeg: number) => {
      const m = Matrix.RotationY(-(rotDeg * Math.PI) / 180);
      const v = Vector3.TransformNormal(this.baseDominant!, m);
      return (((Math.atan2(v.x, v.z) * 180) / Math.PI) % 360 + 360) % 360;
    };
    const a0 = azAt(0);
    const d90 = ((azAt(90) - a0 + 540) % 360) - 180; // ±90
    const sign = d90 >= 0 ? 1 : -1;
    return (((sign * (azimuthDeg - a0)) % 360) + 360) % 360;
  }

  isReady(): boolean {
    if (this.suspended) return true;
    return this.ibl.isReady() && this.background.isReady();
  }

  info(): EnvInfo {
    const it = this.ibl.getInternalTexture();
    const bt = this.background.getInternalTexture();
    const iblFmt = formatFromBabylonType(it?.type);
    const bgFmt = formatFromBabylonType(bt?.type);
    const iblSize = it?.width ?? 0;
    const bgSize = bt?.width ?? 0;
    const d = this.dominantDirection();
    return {
      iblUrl: this.iblUrl,
      bgUrl: this.bgUrl,
      iblLoaded: this.ibl.isReady(),
      bgLoaded: this.background.isReady(),
      iblLoadMs: this.iblLoadMs,
      bgLoadMs: this.bgLoadMs,
      iblSize,
      bgSize,
      iblGpuBytes: estimateTextureBytes({ width: iblSize, height: iblSize, cube: true, format: iblFmt }),
      bgGpuBytes: estimateTextureBytes({ width: bgSize, height: bgSize, cube: true, format: bgFmt }),
      iblTexelFormat: iblFmt,
      bgTexelFormat: bgFmt,
      dominantDir: d ? [d.x, d.y, d.z] : null,
    };
  }

  /** Expose the sun colour helper for callers that log the baseline. */
  static sunColor(rgb: readonly [number, number, number]): Color3 {
    return new Color3(rgb[0], rgb[1], rgb[2]);
  }
}
