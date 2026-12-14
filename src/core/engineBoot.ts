/**
 * Engine bootstrap + lifecycle (Stage 0-R2) hosting the Stage 1.1 Rendering Lab
 * (src/lab/renderingLab.ts). The lab is a technical/art test field, NOT formal game content.
 *
 * Lifecycle rules (verified by scripts/e2e-boot.ts):
 *  - exactly one Engine and one Scene per page (module-level singleton; a second boot call
 *    returns the existing handle and is counted as a duplicate attempt)
 *  - exactly one render loop; start/stop are idempotent
 *  - every DOM listener is registered through Telemetry.listen with one AbortSignal and is
 *    removed by dispose()
 *  - background (visibilitychange / pagehide) stops the loop; foreground (visibilitychange /
 *    pageshow) restarts it; redundant events are ignored and counted
 *  - rotation / resize only resize the existing engine
 *  - context loss/restore is left to Babylon's built-in recovery (not disabled); counting is
 *    done from DOM events in Telemetry, Babylon observables are diagnostics only
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowSystem } from "../lab/shadowSystem.ts";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MAX_HARDWARE_SCALING_DPR } from "./config.ts";
import type { PerfSampler } from "../performance/perfSampler.ts";
import type { Telemetry } from "../debug/telemetry.ts";
import { RenderingLab } from "../lab/renderingLab.ts";
import { BASELINE } from "../lab/labPresets.ts";

export interface EngineCapsSummary {
  babylonVersion: string;
  webGLVersion: number;
  glVendor: string;
  glRenderer: string;
  glVersion: string;
  astc: boolean;
  etc2: boolean;
  s3tc: boolean;
  bptc: boolean;
  webAssembly: boolean;
  /** Best GPU format a KTX2/Basis texture would transcode to on this device. */
  ktx2Target: "ASTC" | "BPTC" | "S3TC" | "ETC2" | "RGBA32 (uncompressed)";
  floatRender: boolean;
  halfFloatRender: boolean;
  maxTextureSize: number;
  maxMSAASamples: number;
}

export interface RenderCounters {
  drawCalls: number;
  activeMeshes: number;
  activeIndices: number;
  textures: number;
  materials: number;
}

export interface EngineStatus {
  caps: EngineCapsSummary;
  renderWidth: number;
  renderHeight: number;
  hardwareScaling: number;
  rendering: boolean;
  hidden: boolean;
  activeRenderLoops: number;
  counters: RenderCounters;
}

export interface RenderHealth {
  sceneReady: boolean;
  materialsReady: boolean;
  shadowMapReady: boolean;
  shadowCasters: number;
  cameraAlpha: number;
  cameraRadius: number;
  contextLost: boolean;
}

export interface BootHandle {
  engine: Engine;
  scene: Scene;
  lab: RenderingLab;
  status(): EngineStatus;
  health(): RenderHealth;
  /** Arms a test request (classified as "test") and forces a context loss; restores after `restoreAfterMs`. */
  simulateContextLoss(source: string, restoreAfterMs?: number): boolean;
  /** Same code path as the DOM lifecycle events (used by tests). */
  setBackground(hidden: boolean, reason: string): void;
  dispose(): void;
}

let active: BootHandle | null = null;

function summarizeCaps(engine: Engine): EngineCapsSummary {
  const caps = engine.getCaps();
  const gl = engine.getGlInfo();
  const astc = !!caps.astc;
  const bptc = !!caps.bptc;
  const s3tc = !!caps.s3tc;
  const etc2 = !!caps.etc2;
  return {
    babylonVersion: Engine.Version,
    webGLVersion: engine.webGLVersion,
    glVendor: gl.vendor,
    glRenderer: gl.renderer,
    glVersion: gl.version,
    astc,
    etc2,
    s3tc,
    bptc,
    webAssembly: typeof WebAssembly === "object",
    ktx2Target: astc ? "ASTC" : bptc ? "BPTC" : s3tc ? "S3TC" : etc2 ? "ETC2" : "RGBA32 (uncompressed)",
    floatRender: !!caps.textureFloatRender,
    halfFloatRender: !!caps.textureHalfFloatRender,
    maxTextureSize: caps.maxTextureSize,
    maxMSAASamples: caps.maxMSAASamples,
  };
}

const isPortrait = () => window.innerHeight > window.innerWidth;

export function bootEngine(canvas: HTMLCanvasElement, perf: PerfSampler, tel: Telemetry, baseUrl = "/"): BootHandle {
  if (active) {
    tel.lifecycle.duplicateBootAttempts++;
    tel.log.record("info", "duplicate bootEngine call ignored (singleton)");
    return active;
  }

  const ac = new AbortController();
  const engine = new Engine(
    canvas,
    true,
    { stencil: true, preserveDrawingBuffer: false, powerPreference: "high-performance", disableWebGL2Support: false, doNotHandleContextLost: false },
    false,
  );
  tel.lifecycle.engineInits++;
  if (engine.webGLVersion < 2) tel.log.record("error", `Expected WebGL2, got WebGL${engine.webGLVersion}`);

  // render-resolution cap: MAX_HARDWARE_SCALING_DPR (accepted Stage 0/1.1 value) unless a Stage 1.5
  // quality tier lowers it; re-applied on every resize / rotation
  let dprCap = MAX_HARDWARE_SCALING_DPR;
  // Stage 4-R1.2: render scale — a factor on the 3D resolution only, on top of the tier's own resolution (1 = 100 %)
  let renderScale = 1;
  const applyScaling = () => {
    const level = 1 / (Math.max(1, Math.min(window.devicePixelRatio || 1, dprCap)) * renderScale);
    if (Math.abs(engine.getHardwareScalingLevel() - level) > 1e-6) engine.setHardwareScalingLevel(level);
  };
  applyScaling();

  const scene = new Scene(engine);
  tel.lifecycle.sceneInits++;
  scene.onDisposeObservable.add(() => tel.lifecycle.sceneDisposals++);
  scene.clearColor = new Color4(0.55, 0.7, 0.85, 1);
  const ip = scene.imageProcessingConfiguration;
  ip.toneMappingEnabled = true;
  ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  ip.exposure = BASELINE.exposure;
  ip.contrast = BASELINE.contrast;

  const camera = new ArcRotateCamera("bootCam", -Math.PI / 3, Math.PI / 2.6, 6, new Vector3(0, 1, 0), scene);
  camera.lowerRadiusLimit = 1.5;
  camera.upperRadiusLimit = 60;
  camera.lowerBetaLimit = 0.15;
  camera.upperBetaLimit = Math.PI / 2 - 0.02;
  camera.panningSensibility = 0; // one finger rotates, two fingers zoom; zones are selected by buttons
  camera.pinchPrecision = 40;
  camera.wheelPrecision = 20;
  camera.minZ = 0.1;
  camera.maxZ = 2000;
  camera.attachControl(canvas, true);

  // ONE main sun (Stage 1.2 SunLighting module) and ONE shadow generator owned by ShadowSystem.
  // Default = the accepted Stage 1.1 configuration (1024 map, PCF medium).
  const sun = new DirectionalLight("sun", new Vector3(-0.5, -1, -0.35).normalize(), scene);
  sun.position = new Vector3(0, 30, -20);
  const shadows = new ShadowSystem(scene, sun, camera);

  const lab = new RenderingLab(scene, camera, sun, shadows, baseUrl);
  lab.quality.setDprCap = (cap: number) => {
    dprCap = Math.min(cap, MAX_HARDWARE_SCALING_DPR);
    applyScaling();
  };
  lab.quality.setRenderScale = (s: number) => {
    renderScale = Math.min(1, Math.max(0.5, s));
    applyScaling();
  };

  const inst = new SceneInstrumentation(scene);
  inst.captureFrameTime = true;

  // Babylon observables: diagnostics only (DOM events are the counting source).
  engine.onContextLostObservable.add(() => tel.ctx.engineLost());
  engine.onContextRestoredObservable.add(() => tel.ctx.engineRestored());

  const counters: RenderCounters = { drawCalls: 0, activeMeshes: 0, activeIndices: 0, textures: 0, materials: 0 };
  let rendering = false;
  let hidden = false;

  const frame = () => {
    scene.render();
    perf.tick(performance.now());
    tel.ctx.frameRendered();
    counters.drawCalls = inst.drawCallsCounter.current;
    counters.activeMeshes = scene.getActiveMeshes().length;
    counters.activeIndices = scene.getActiveIndices();
    counters.textures = scene.textures.length;
    counters.materials = scene.materials.length;
    tel.checkFinite("camera", camera.alpha, camera.beta, camera.radius);
  };
  const start = () => {
    if (rendering) return;
    rendering = true;
    engine.runRenderLoop(frame);
    tel.lifecycle.renderLoopStarts++;
  };
  const stop = () => {
    if (!rendering) return;
    rendering = false;
    engine.stopRenderLoop(frame);
    tel.lifecycle.renderLoopStops++;
  };

  let lastPortrait = isPortrait();
  const onResize = () => {
    const p = isPortrait();
    tel.noteResize(p !== lastPortrait);
    lastPortrait = p;
    applyScaling();
    engine.resize();
  };

  const setBackground = (h: boolean, reason: string) => {
    tel.noteVisibilityChange();
    if (h === hidden) {
      tel.lifecycle.redundantVisibilityEvents++;
      return;
    }
    hidden = h;
    perf.setBackground(h);
    if (h) {
      tel.lifecycle.backgroundPauses++;
      stop();
    } else {
      tel.lifecycle.foregroundResumes++;
      onResize();
      start();
    }
    tel.log.record("info", `${h ? "background" : "foreground"} (${reason})`);
  };

  tel.listen(document, "document", "visibilitychange", () => setBackground(document.visibilityState === "hidden", "visibilitychange"), ac.signal);
  tel.listen(window, "window", "pagehide", () => {
    tel.lifecycle.pageHides++;
    setBackground(true, "pagehide");
  }, ac.signal);
  tel.listen(window, "window", "pageshow", (ev) => {
    tel.lifecycle.pageShows++;
    if ((ev as PageTransitionEvent).persisted) tel.lifecycle.pageShowsFromCache++;
    setBackground(document.visibilityState === "hidden", "pageshow");
  }, ac.signal);
  tel.listen(window, "window", "resize", onResize, ac.signal);
  const orientationTarget: EventTarget = (screen.orientation as EventTarget | undefined) ?? window;
  tel.listen(orientationTarget, screen.orientation ? "screen.orientation" : "window", screen.orientation ? "change" : "orientationchange", () => setTimeout(onResize, 250), ac.signal);

  // canvas.width/height = backing-store size set by Babylon; unlike the WebGL drawing buffer it
  // does not drop to 0 while the context is lost, so loss diagnostics record the real resolution.
  const renderSize = () => ({ w: canvas.width || engine.getRenderWidth(), h: canvas.height || engine.getRenderHeight() });
  tel.renderState = () => ({ renderWidth: renderSize().w, renderHeight: renderSize().h, activeRenderLoops: engine.activeRenderLoops.length });

  // Pause perf sampling for the whole lost interval (Babylon stops rendering while lost).
  tel.ctx.onLost(() => perf.contextLost());
  tel.ctx.onRestored(() => perf.contextRestored());

  const labT0 = performance.now();
  lab
    .build()
    .then(() => {
      scene.executeWhenReady(() => {
        perf.markLoaded();
        tel.log.record("info", `rendering lab ready in ${Math.round(performance.now() - labT0)} ms — warm-up started`);
      });
    })
    .catch((e: unknown) => tel.log.record("error", `rendering lab failed: ${String(e)}`));

  hidden = document.visibilityState === "hidden";
  perf.setBackground(hidden);
  if (!hidden) start();

  const handle: BootHandle = {
    engine,
    scene,
    lab,
    status: () => ({
      caps: summarizeCaps(engine),
      renderWidth: renderSize().w,
      renderHeight: renderSize().h,
      hardwareScaling: engine.getHardwareScalingLevel(),
      rendering,
      hidden,
      activeRenderLoops: engine.activeRenderLoops.length,
      counters: { ...counters },
    }),
    health: () => {
      const map = shadows.gen?.getShadowMap() ?? null;
      return {
        sceneReady: scene.isReady(),
        materialsReady: lab.ready && lab.allMaterialsReady(),
        shadowMapReady: shadows.ready() && (!shadows.gen || !!map),
        shadowCasters: map?.renderList?.length ?? 0,
        cameraAlpha: camera.alpha,
        cameraRadius: camera.radius,
        contextLost: tel.ctx.hasOpenEvent,
      };
    },
    simulateContextLoss: (source: string, restoreAfterMs = 1500): boolean => {
      // getContext returns the context Babylon already created on this canvas.
      const gl = canvas.getContext("webgl2");
      const ext = gl?.getExtension("WEBGL_lose_context");
      if (!ext || tel.ctx.hasOpenEvent) return false;
      // This code performs the loss itself, so the request stays valid until the resulting event
      // (bounded by the forced restore + 30 s) even if long frames delay the queued DOM event.
      tel.ctx.armTest(source, restoreAfterMs + 30_000);
      ext.loseContext();
      setTimeout(() => ext.restoreContext(), restoreAfterMs);
      return true;
    },
    setBackground,
    dispose: () => {
      stop();
      ac.abort();
      scene.dispose();
      engine.dispose();
      tel.lifecycle.engineDisposals++;
      active = null;
    },
  };
  active = handle;
  return handle;
}
