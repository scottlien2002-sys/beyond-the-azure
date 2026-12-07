/**
 * Stage 0-R1 minimal engine boot test. NOT formal game content and NOT representative
 * of future game performance: one PBR probe sphere + test plane + one shadowed sun.
 * Verifies Babylon.js WebGL2 startup, capabilities, lifecycle (background / rotation /
 * context loss) and deployment on iPhone Safari.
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
import type { PerfMonitor } from "../performance/perfMonitor.ts";
import type { ErrorMonitor } from "../debug/errorMonitor.ts";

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

export interface LifecycleCounters {
  backgroundPauses: number;
  resumes: number;
  resizes: number;
  contextLost: number;
  contextRestored: number;
}

export interface EngineStatus {
  caps: EngineCapsSummary;
  renderWidth: number;
  renderHeight: number;
  hardwareScaling: number;
  rendering: boolean;
  lifecycle: LifecycleCounters;
}

export interface BootHandle {
  engine: Engine;
  scene: Scene;
  status(): EngineStatus;
  /** Test hook: force a WebGL context loss and restore it after `restoreAfterMs`. */
  simulateContextLoss(restoreAfterMs?: number): boolean;
  /** Test hook: same code path as document visibilitychange. */
  setBackground(hidden: boolean): void;
}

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

export function bootEngine(canvas: HTMLCanvasElement, perf: PerfMonitor, errors: ErrorMonitor): BootHandle {
  const engine = new Engine(
    canvas,
    true,
    { stencil: true, preserveDrawingBuffer: false, powerPreference: "high-performance", disableWebGL2Support: false, doNotHandleContextLost: false },
    false,
  );
  if (engine.webGLVersion < 2) errors.record("error", `Expected WebGL2, got WebGL${engine.webGLVersion}`);

  const lifecycle: LifecycleCounters = { backgroundPauses: 0, resumes: 0, resizes: 0, contextLost: 0, contextRestored: 0 };
  const applyScaling = () => engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, MAX_HARDWARE_SCALING_DPR));
  applyScaling();

  const scene = new Scene(engine);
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

  engine.onContextLostObservable.add(() => {
    lifecycle.contextLost++;
    errors.record("contextlost", "Babylon onContextLost");
    perf.pause();
  });
  engine.onContextRestoredObservable.add(() => {
    lifecycle.contextRestored++;
    errors.record("contextrestored", "Babylon onContextRestored");
  });

  let rendering = false;
  const frame = () => {
    probe.rotation.y += engine.getDeltaTime() * 0.0004;
    scene.render();
    perf.tick(performance.now());
    perf.counters = {
      drawCalls: inst.drawCallsCounter.current,
      activeMeshes: scene.getActiveMeshes().length,
      activeIndices: scene.getActiveIndices(),
      textures: scene.textures.length,
      materials: scene.materials.length,
    };
    errors.assertFinite("camera", camera.alpha, camera.beta, camera.radius);
  };
  const start = () => {
    if (rendering) return;
    rendering = true;
    engine.runRenderLoop(frame);
  };
  const stop = () => {
    if (!rendering) return;
    rendering = false;
    engine.stopRenderLoop(frame);
  };
  start();

  const setBackground = (hidden: boolean) => {
    if (hidden) {
      lifecycle.backgroundPauses++;
      stop();
      perf.pause();
    } else {
      lifecycle.resumes++;
      perf.pause(); // drop the gap
      onResize();
      start();
    }
  };
  document.addEventListener("visibilitychange", () => setBackground(document.visibilityState === "hidden"));

  const onResize = () => {
    lifecycle.resizes++;
    applyScaling();
    engine.resize();
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", () => setTimeout(onResize, 250));

  const simulateContextLoss = (restoreAfterMs = 1500): boolean => {
    // getContext returns the context Babylon already created on this canvas.
    const gl = canvas.getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_lose_context");
    if (!ext) return false;
    ext.loseContext();
    setTimeout(() => ext.restoreContext(), restoreAfterMs);
    return true;
  };

  return {
    engine,
    scene,
    setBackground,
    simulateContextLoss,
    status: () => ({
      caps: summarizeCaps(engine),
      renderWidth: engine.getRenderWidth(),
      renderHeight: engine.getRenderHeight(),
      hardwareScaling: engine.getHardwareScalingLevel(),
      rendering,
      lifecycle: { ...lifecycle },
    }),
  };
}
