/**
 * Stage 0 minimal engine boot test. NOT formal game content:
 * one PBR probe sphere + flat test plane + one sun light, only to verify
 * Babylon.js WebGL2 startup, PBR, tone mapping, shadows and deployment on iPhone.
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

export interface BootResult {
  engine: Engine;
  scene: Scene;
  webGLVersion: number;
}

export function bootEngine(canvas: HTMLCanvasElement, perf: PerfMonitor, errors: ErrorMonitor): BootResult {
  const engine = new Engine(canvas, true, {
    stencil: true,
    preserveDrawingBuffer: false,
    powerPreference: "high-performance",
    disableWebGL2Support: false,
    doNotHandleContextLost: false,
  }, false);
  if (engine.webGLVersion < 2) errors.record("error", `Expected WebGL2, got WebGL${engine.webGLVersion}`);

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

  engine.onContextLostObservable.add(() => errors.record("contextlost", "Babylon onContextLost"));
  engine.onContextRestoredObservable.add(() => errors.record("contextrestored", "Babylon onContextRestored"));

  engine.runRenderLoop(() => {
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
  });

  const onResize = () => {
    applyScaling();
    engine.resize();
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);

  return { engine, scene, webGLVersion: engine.webGLVersion };
}
