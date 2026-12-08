/**
 * Stage 0-R2 minimal engine boot test. NOT formal game content and NOT representative of
 * future game performance: one PBR probe sphere + test plane + one shadowed sun.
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
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MAX_HARDWARE_SCALING_DPR } from "./config.ts";
import type { PerfSampler } from "../performance/perfSampler.ts";
import type { Telemetry } from "../debug/telemetry.ts";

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

export function bootEngine(canvas: HTMLCanvasElement, perf: PerfSampler, tel: Telemetry): BootHandle {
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

  const applyScaling = () => engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, MAX_HARDWARE_SCALING_DPR));
  applyScaling();

  const scene = new Scene(engine);
  tel.lifecycle.sceneInits++;
  scene.onDisposeObservable.add(() => tel.lifecycle.sceneDisposals++);
  scene.clearColor = new Color4(0.55, 0.7, 0.85, 1);
  const ip = scene.imageProcessingConfiguration;
  ip.toneMappingEnabled = true;
  ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  ip.exposure = 1.0;

  const camera = new ArcRotateCamera("bootCam", -Math.PI / 3, Math.PI / 2.6, 6, new Vector3(0, 1, 0), scene);
  camera.lowerRadiusLimit = 2;
  camera.upperRadiusLimit = 20;
  camera.attachControl(canvas, true);

  const sky = new HemisphericLight("skyFill", new Vector3(0, 1, 0), scene);
  sky.intensity = 0.35;
  sky.groundColor = new Color3(0.25, 0.22, 0.18);

  const sun = new DirectionalLight("sun", new Vector3(-0.5, -1, -0.35).normalize(), scene);
  sun.position = new Vector3(10, 20, 7);
  sun.intensity = 3.0;

  const ground = MeshBuilder.CreateGround("testPlane", { width: 12, height: 12 }, scene);
  const groundMat = new PBRMaterial("testPlaneMat", scene);
  groundMat.albedoColor = new Color3(0.32, 0.36, 0.3);
  groundMat.metallic = 0;
  groundMat.roughness = 0.9;
  ground.material = groundMat;
  ground.receiveShadows = true;

  const probe = MeshBuilder.CreateSphere("pbrProbe", { diameter: 1.6, segments: 48 }, scene);
  probe.position.y = 1;
  const probeMat = new PBRMaterial("pbrProbeMat", scene);
  probeMat.albedoColor = new Color3(0.8, 0.62, 0.36);
  probeMat.metallic = 0.6;
  probeMat.roughness = 0.35;
  probe.material = probeMat;

  const shadows = new ShadowGenerator(1024, sun);
  shadows.usePercentageCloserFiltering = true;
  shadows.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
  shadows.addShadowCaster(probe);

  const inst = new SceneInstrumentation(scene);
  inst.captureFrameTime = true;

  // Babylon observables: diagnostics only (DOM events are the counting source).
  engine.onContextLostObservable.add(() => tel.ctx.engineLost());
  engine.onContextRestoredObservable.add(() => tel.ctx.engineRestored());

  const counters: RenderCounters = { drawCalls: 0, activeMeshes: 0, activeIndices: 0, textures: 0, materials: 0 };
  let rendering = false;
  let hidden = false;

  const frame = () => {
    probe.rotation.y += engine.getDeltaTime() * 0.0004;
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

  scene.executeWhenReady(() => {
    perf.markLoaded();
    tel.log.record("info", "scene ready — warm-up started");
  });

  hidden = document.visibilityState === "hidden";
  perf.setBackground(hidden);
  if (!hidden) start();

  const handle: BootHandle = {
    engine,
    scene,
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
      const map = shadows.getShadowMap();
      return {
        sceneReady: scene.isReady(),
        materialsReady: !!probeMat.isReady(probe) && !!groundMat.isReady(ground),
        shadowMapReady: !!map && map.isReady(),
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
      tel.ctx.armTest(source);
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
