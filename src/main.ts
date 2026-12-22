import { checkWebGL2, type WebGL2Report } from "./rendering/webgl2Check.ts";
import { PerfSampler, type PerfSamplerSnapshot } from "./performance/perfSampler.ts";
import type { HistogramStats } from "./performance/frameHistogram.ts";
import { Telemetry, buildDiagnosticReport } from "./debug/telemetry.ts";
import { DebugOverlay, type HudRow, type HudSection } from "./debug/overlay.ts";
import { PROJECT, PERFORMANCE_BUDGET as B } from "./core/config.ts";
import { BUILD } from "./core/buildInfo.ts";
import type { BootHandle } from "./core/engineBoot.ts";
import { SegmentedStats } from "./lab/presetPerf.ts";
import { LabPanel } from "./lab/labPanel.ts";
import { HDRI_PRESETS, BASELINE, type HdriPresetId, type ZoneId } from "./lab/labPresets.ts";
import { DEFAULT_SHADOW, DISTANCES, BIAS_STEPS, NORMAL_BIAS_STEPS, LIGHT_SIZE_STEPS, clampShadow, shadowModeKey, type ShadowConfig } from "./lighting/shadowConfig.ts";
import type { SunPresetId } from "./lighting/sunMath.ts";
import { QUALITY_TIERS, parseTier } from "./lighting/qualityTiers.ts";
import { SelfTest, selfTestText, type SelfTestResult, type SelfTestMode } from "./lab/selfTest.ts";
import { FOREST_VIEWS } from "./world/emeraldViews.ts";
import { WindPlugin } from "./world/windMaterial.ts";
import { tourAt } from "./lab/showcaseLayout.ts";
import { mb } from "./rendering/gpuMemory.ts";
import { DynamicResolution, clampScale } from "./rendering/dynamicResolution.ts";
import { initPlayMode } from "./game/playMode.ts";
import { installZoomGuard } from "./game/zoomGuard.ts";

const zoomGuard = installZoomGuard();
(window as unknown as { __BTA_ZOOM__?: unknown }).__BTA_ZOOM__ = zoomGuard;

type BtaWindow = Window & {
  __BTA__?: {
    build: typeof BUILD;
    webgl2: WebGL2Report;
    ready: boolean;
    bootError?: string;
    assetsLoaded?: number;
    snapshot?: () => unknown;
    report?: () => string;
    lab?: Record<string, unknown>;
    play?: Record<string, unknown>;
    test?: {
      loseContext: (restoreAfterMs?: number) => boolean;
      background: (hidden: boolean) => void;
      bootAgain: () => boolean;
      health: () => unknown;
      resetPerf: () => void;
    };
  };
};
const w = window as BtaWindow;

const pageSignal = new AbortController().signal; // page-lifetime listeners (never aborted)
const tel = new Telemetry();
tel.attachWindow(window, pageSignal);
tel.pageState = () => ({
  visibilityState: document.visibilityState,
  hidden: document.visibilityState === "hidden",
  orientation: window.innerHeight > window.innerWidth ? "portrait" : "landscape",
  dpr: window.devicePixelRatio,
});

const report = checkWebGL2();
w.__BTA__ = { build: BUILD, webgl2: report, ready: false };
console.info(`[${PROJECT.nameEn}] ${BUILD.stage} ${BUILD.commit.slice(0, 7)} WebGL2 check`, report);

const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
// Primary context-loss counting source: DOM events on the render canvas.
tel.attachCanvas(canvas, pageSignal);

const yes = (b: boolean) => (b ? "支援" : "不支援");
const f1 = (v: number) => v.toFixed(1);
const f2 = (v: number) => v.toFixed(2);
const msOrDash = (v: number | null) => (v === null ? "—" : `${Math.round(v)} ms`);

const STATE_ZH: Record<PerfSamplerSnapshot["state"], string> = {
  loading: "載入中",
  warmup: "預熱中",
  sampling: "取樣中",
  background: "背景暫停",
  contextlost: "Context 遺失",
  recovery: "恢復預熱",
};

function perfRows(prefix: string, s: HistogramStats, current: string): HudRow[] {
  const enough = s.frames > 60;
  return [
    { k: `${prefix}.current`, label: "目前 FPS", value: current },
    { k: `${prefix}.avgFps`, label: "平均 FPS", value: f1(s.avgFps), warn: enough && s.avgFps < B.targetFpsMin },
    { k: `${prefix}.low1`, label: "1% Low", value: f1(s.onePercentLowFps), warn: enough && s.onePercentLowFps < B.onePercentLowFpsMin },
    { k: `${prefix}.avgMs`, label: "平均 Frame", value: `${f2(s.avgFrameMs)} ms` },
    { k: `${prefix}.p95`, label: "P95 Frame", value: `${f1(s.p95FrameMs)} ms` },
    { k: `${prefix}.p99`, label: "P99 Frame", value: `${f1(s.p99FrameMs)} ms` },
    { k: `${prefix}.max`, label: "最大 Frame", value: `${f1(s.maxFrameMs)} ms` },
    { k: `${prefix}.sec`, label: "取樣時間", value: `${f1(s.sampleSec)} s` },
    { k: `${prefix}.frames`, label: "取樣幀數", value: String(s.frames) },
  ];
}

if (!report.pass) {
  const box = document.createElement("div");
  box.style.cssText = "color:#fff;font:16px -apple-system,sans-serif;padding:24px";
  box.textContent = `此裝置不支援本遊戲所需的 WebGL2 功能。缺少：${report.missingRequired.join(", ")}`;
  document.body.replaceChildren(box);
} else {
  const perf = new PerfSampler({ warmupMs: 10_000, recoveryWarmupMs: 10_000 });
  const perPreset = new SegmentedStats();
  perf.onStableSample = (dt) => perPreset.add(dt);
  let boot: BootHandle | null = null;
  const presetKey = () => {
    const st = boot?.lab.state;
    if (!st) return "";
    const sh = boot!.lab.shadows.config;
    const shKey = shadowModeKey(sh);
    const sunId = boot!.lab.sunLighting.state.presetId;
    // Stage 1.1 keys stay unchanged for the accepted default (PCF 1024 + baseline sun)
    return `${st.preset}${st.iblEnabled ? "" : "/IBL關"}${st.backgroundEnabled ? "" : "/背景關"}${st.textureMode === "original" ? "/原始JPG" : ""}${shKey === "pcf-1024" ? "" : `/影:${shKey}`}${sunId === "hdri" ? "" : `/日:${sunId}`}`;
  };
  let assetCount: number | null = null;

  // Static asset path check (GitHub Pages sub-path): load the manifest through BASE_URL.
  fetch(`${import.meta.env.BASE_URL}assets/manifest.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`manifest HTTP ${r.status}`);
      return r.json() as Promise<{ assets: unknown[] }>;
    })
    .then((m) => {
      assetCount = m.assets.length;
      if (w.__BTA__) w.__BTA__.assetsLoaded = assetCount;
    })
    .catch((e: unknown) => tel.log.record("error", `asset path check failed: ${String(e)}`));

  const buildReport = (): string => {
    const st = boot?.status();
    return buildDiagnosticReport({
      build: BUILD,
      generatedAtIso: new Date().toISOString(),
      uptimeSec: (performance.now() - tel.startedAt) / 1000,
      userAgent: navigator.userAgent,
      device: {
        dpr: devicePixelRatio,
        cssViewport: `${innerWidth}x${innerHeight}`,
        renderResolution: st ? `${st.renderWidth}x${st.renderHeight}` : null,
        hardwareScaling: st?.hardwareScaling ?? null,
        visibilityState: document.visibilityState,
        orientation: innerHeight > innerWidth ? "portrait" : "landscape",
        activeRenderLoops: st?.activeRenderLoops ?? null,
        renderCounters: st?.counters ?? null,
        assetsManifest: assetCount,
      },
      caps: st ? { ...st.caps } : null,
      perf: { ...perf.snapshot(), perLabSetting: perPreset.snapshot() },
      lab: boot ? { state: { ...boot.lab.state }, ready: boot.lab.ready, error: boot.lab.error, env: boot.lab.envInfo(), metrics: boot.lab.metrics(), textureHud: Object.fromEntries(ktx2Rows(boot.lab.metrics(), boot.lab.state.textureMode).map((r) => [r.k, r.value])), shadow: boot.lab.shadows.info(), sun: boot.lab.sunLighting.info(), shadowHud: Object.fromEntries(shadowRows(boot).map((r) => [r.k, r.value])), ground: boot.lab.ground.info(), groundHud: Object.fromEntries(groundRows(boot).map((r) => [r.k, r.value])), color: boot.lab.color.info(), colorHud: Object.fromEntries(colorRows(boot).map((r) => [r.k, r.value])), quality: boot.lab.quality.info(), areas: boot.lab.residency.info(), showcase: boot.lab.showcase.info(), forest: boot.lab.forest.info(), selfTest: lastSelfTest(), qualityHud: Object.fromEntries(qualityRows(boot).map((r) => [r.k, r.value])) } : null,
      telemetry: tel,
    });
  };

  const copyReport = async () => {
    const text = buildReport();
    try {
      await navigator.clipboard.writeText(text);
      overlay.toast("已複製完整診斷報告，可直接貼上回傳");
      return;
    } catch {
      /* fall through */
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;inset:10% 5%;width:90%;height:80%;z-index:20;font:11px monospace";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    if (ok) {
      ta.remove();
      overlay.toast("已複製完整診斷報告");
    } else {
      overlay.toast("無法自動複製：請長按文字框全選後複製，點兩下文字框關閉", 6000);
      ta.addEventListener("dblclick", () => ta.remove());
    }
  };

  const overlay = new DebugOverlay(document, `${PROJECT.nameZh} ${PROJECT.nameEn}`, [
    { id: "btnLoseContext", label: "測試 Context Lost", onClick: () => {
      if (!boot?.simulateContextLoss("HUD 按鈕")) overlay.toast("目前無法測試（上一個事件尚未恢復）");
    } },
    { id: "btnResetPerf", label: "重新開始效能取樣", onClick: () => {
      perf.resetSampling();
      perPreset.reset();
      overlay.toast("已重新開始效能取樣（錯誤與 Context Lost 累計不變）");
    } },
    { id: "btnCopyReport", label: "複製完整診斷報告", onClick: () => void copyReport() },
  ]);

  const panel = new LabPanel(document, {
    preset: (id: HdriPresetId) => boot?.lab.applyPreset(id),
    ibl: (on) => boot?.lab.setIbl(on),
    background: (on) => boot?.lab.setBackground(on),
    rotate: (d) => boot?.lab.rotate(d),
    normal: (l) => boot?.lab.setNormalLevel(l),
    zone: (z: ZoneId) => boot?.lab.setZone(z),
    resetCamera: () => boot?.lab.resetCamera(),
    shadowCmd: (cmd: string) => void runShadowCmd(cmd),
    textureMode: (mode) => {
      if (!boot || boot.lab.switching || boot.lab.state.textureMode === mode) return;
      overlay.toast(mode === "ktx2" ? "切換至 KTX2…" : "切換至原始 JPG（比較模式）…");
      boot.lab.setTextureMode(mode).then(
        (r) => overlay.toast(`已切換（${r.ms.toFixed(0)} ms，切換期間峰值 ${mb(r.peakBytes).toFixed(1)} MB）`),
        (e: unknown) => {
          tel.log.record("error", `貼圖模式切換失敗：${String(e)}`);
          overlay.toast(`切換失敗：${String(e)}`);
        },
      );
    },
  });

  const render = () => {
    perPreset.key = presetKey();
    const ps = perf.snapshot();
    const st = boot?.status();
    const t = tel.totals();
    const l = tel.lifecycle;
    const c = st?.counters;
    const tris = c ? Math.round(c.activeIndices / 3) : 0;
    const stableCurrent = ps.state === "sampling" ? f1(ps.currentFps) : `— (${STATE_ZH[ps.state]})`;
    const collapsed: HudSection = {
      title: "",
      rows: [
        { k: "version", label: "版本", value: `${BUILD.stage} · ${BUILD.commit.slice(0, 7)}` },
        { k: "babylon", label: "Babylon", value: st ? st.caps.babylonVersion : "載入中…" },
        { k: "webgl2", label: "WebGL2", value: st ? (st.caps.webGLVersion === 2 ? "正常" : `WebGL${st.caps.webGLVersion}`) : report.pass ? "支援" : "不支援" },
        { k: "perfState", label: "取樣狀態", value: ps.state === "warmup" ? `預熱中 剩 ${f1(ps.warmupRemainingMs / 1000)} s` : STATE_ZH[ps.state] },
        { k: "fpsNow", label: "FPS 目前", value: f1(ps.currentFps) },
        { k: "fpsAvg", label: "FPS 平均(穩定)", value: `${f1(ps.stable.avgFps)}  1%L ${f1(ps.stable.onePercentLowFps)}`, warn: ps.stable.frames > 60 && (ps.stable.avgFps < B.targetFpsMin || ps.stable.onePercentLowFps < B.onePercentLowFpsMin) },
        { k: "frame", label: "Frame", value: `${f2(ps.lastFrameMs)} ms (穩定 avg ${f2(ps.stable.avgFrameMs)}, max ${f1(ps.stable.maxFrameMs)})` },
        { k: "drawCalls", label: "Draw Calls", value: c ? String(c.drawCalls) : "—", warn: !!c && c.drawCalls > B.drawCallsMax },
        { k: "triangles", label: "三角形", value: c ? tris.toLocaleString() : "—", warn: tris > B.visibleTrianglesMax },
        { k: "ctxLost", label: "Context Lost", value: `自然 ${t.naturalLost} / 測試 ${t.testLost}`, warn: t.naturalLost > 0 },
        { k: "jsError", label: "JS Error", value: String(t.jsErrors), warn: t.jsErrors > 0 },
      ],
    };
    const expanded: HudSection[] = [
      { title: "效能：穩定前景（B）", rows: perfRows("stable", ps.stable, stableCurrent) },
      { title: "效能：完整工作階段（A）", rows: perfRows("session", ps.session, f1(ps.currentFps)) },
      {
        title: "效能：恢復預熱區間（獨立）",
        rows: [
          { k: "recovery.windows", label: "恢復次數", value: String(ps.recoveryWindows) },
          { k: "recovery.frames", label: "幀數", value: String(ps.recovery.frames) },
          { k: "recovery.avgFps", label: "平均 FPS", value: f1(ps.recovery.avgFps) },
          { k: "recovery.max", label: "最大 Frame", value: `${f1(ps.recovery.maxFrameMs)} ms` },
          { k: "perf.resets", label: "取樣重設", value: `${ps.resets} 次` },
        ],
      },
      {
        title: "Context Lost / 恢復",
        rows: [
          { k: "ctx.naturalLost", label: "自然遺失", value: String(t.naturalLost), warn: t.naturalLost > 0 },
          { k: "ctx.testLost", label: "測試遺失", value: String(t.testLost) },
          { k: "ctx.naturalRestored", label: "自然恢復", value: String(t.naturalRestored) },
          { k: "ctx.testRestored", label: "測試恢復", value: String(t.testRestored) },
          { k: "ctx.unrecovered", label: "未恢復事件", value: String(t.unrecovered), warn: t.unrecovered > 0 && !tel.ctx.hasOpenEvent },
          { k: "ctx.lastRecovery", label: "最近恢復耗時", value: msOrDash(t.lastRecoveryMs) },
          { k: "ctx.maxRecovery", label: "最長恢復耗時", value: msOrDash(t.maxRecoveryMs) },
          { k: "ctx.dupes", label: "重複回呼(已忽略)", value: `遺失 ${t.duplicateLostCallbacks} / 恢復 ${t.orphanRestoreCallbacks}` },
        ],
      },
      {
        title: "引擎生命週期",
        rows: [
          { k: "life.engineInits", label: "Engine 初始化", value: String(l.engineInits), warn: l.engineInits !== 1 },
          { k: "life.sceneInits", label: "Scene 初始化", value: String(l.sceneInits), warn: l.sceneInits !== 1 },
          { k: "life.renderLoops", label: "Render Loop 數量", value: st ? String(st.activeRenderLoops) : "—", warn: !!st && st.activeRenderLoops > 1 },
          { k: "life.loopStarts", label: "Loop 啟動/停止", value: `${l.renderLoopStarts} / ${l.renderLoopStops}` },
          { k: "life.background", label: "背景暫停/恢復", value: `${l.backgroundPauses} / ${l.foregroundResumes}` },
          { k: "life.page", label: "PageHide/Show", value: `${l.pageHides} / ${l.pageShows}` },
          { k: "life.rotations", label: "旋轉 / Resize", value: `${l.rotations} / ${l.resizes}` },
          { k: "life.dupBoot", label: "重複初始化嘗試", value: String(l.duplicateBootAttempts), warn: l.duplicateBootAttempts > 0 },
        ],
      },
      ...(boot ? [labSection(boot)] : []),
      {
        title: "錯誤（工作階段累計）",
        rows: [
          { k: "err.js", label: "JS Error", value: String(t.jsErrors), warn: t.jsErrors > 0 },
          { k: "err.rejection", label: "Promise Rejection", value: String(t.rejections), warn: t.rejections > 0 },
          { k: "err.nan", label: "NaN / Infinity", value: String(t.nonFinite), warn: t.nonFinite > 0 },
        ],
      },
    ];
    if (st) {
      expanded.push(
        {
          title: "裝置",
          rows: [
            { k: "dev.render", label: "渲染解析度", value: `${st.renderWidth}×${st.renderHeight} (scale ${st.hardwareScaling.toFixed(3)})` },
            { k: "dev.css", label: "CSS 視窗", value: `${innerWidth}×${innerHeight}` },
            { k: "dev.dpr", label: "DPR", value: String(devicePixelRatio) },
            { k: "dev.gpu", label: "GPU", value: st.caps.glRenderer || "瀏覽器未提供" },
            { k: "dev.vendor", label: "GPU 廠商", value: st.caps.glVendor || "瀏覽器未提供" },
            { k: "dev.gl", label: "GL", value: st.caps.glVersion },
          ],
        },
        {
          title: "貼圖 / 渲染目標",
          rows: [
            { k: "cap.astc", label: "ASTC", value: yes(st.caps.astc) },
            { k: "cap.etc2", label: "ETC2", value: yes(st.caps.etc2) },
            { k: "cap.s3tc", label: "S3TC/BPTC", value: `${yes(st.caps.s3tc)} / ${yes(st.caps.bptc)}` },
            { k: "cap.ktx2", label: "KTX2", value: `WASM ${yes(st.caps.webAssembly)} → ${st.caps.ktx2Target}` },
            { k: "cap.float", label: "Float RT", value: yes(st.caps.floatRender) },
            { k: "cap.half", label: "HalfFloat RT", value: yes(st.caps.halfFloatRender) },
            { k: "cap.maxTex", label: "MaxTexture", value: String(st.caps.maxTextureSize) },
            { k: "cap.msaa", label: "MSAA max", value: String(st.caps.maxMSAASamples) },
          ],
        },
      );
    }
    expanded.push(
      {
        title: "其他",
        rows: [
          { k: "assets", label: "資產路徑", value: assetCount === null ? "檢查中…" : `manifest OK (${assetCount})` },
          { k: "uptime", label: "執行時間", value: `${f1((performance.now() - tel.startedAt) / 1000)} s · ${ps.totalFrames} frames` },
          { k: "build", label: "Build", value: BUILD.builtAt },
        ],
      },
      {
        title: "最近事件",
        rows: tel.recentEntries(5).reverse().map((e, i) => ({ k: `recent.${i}`, label: new Date(e.timeMs).toLocaleTimeString(), value: `${e.kind}: ${e.message.slice(0, 60)}`, warn: e.kind === "error" || e.kind === "unhandledrejection" || e.kind === "nan" })),
      },
      { title: "", rows: [{ k: "note", label: "注意", value: "測試頁非正式美術；空場景 FPS ≠ 正式遊戲效能" }] },
    );
    overlay.render(collapsed, expanded);
    if (boot) {
      const ls = boot.lab.state;
      const p = HDRI_PRESETS.find((x) => x.id === ls.preset)!;
      panel.render({ preset: p.label, ibl: ls.iblEnabled, background: ls.backgroundEnabled, rotationDeg: ls.rotationDeg, normalLevel: ls.normalLevel, zone: boot.lab.zoneLabel(), iblIntensity: p.useHdri ? p.iblIntensity : 0, backgroundLevel: p.useHdri ? p.backgroundLevel : 0, ready: boot.lab.ready, error: boot.lab.error, textureMode: ls.textureMode, switching: boot.lab.switching, textureFormat: texFormatSummary(boot), ...shadowPanelStatus(boot) });
    }
  };

  const texFormatSummary = (b: BootHandle): string => {
    const recs = b.lab.metrics().textures2;
    if (!recs.length) return "—";
    const by: Record<string, number> = {};
    for (const r of recs) by[r.gpuFormat] = (by[r.gpuFormat] ?? 0) + 1;
    return Object.entries(by).map(([f, n]) => `${f}×${n}`).join("、");
  };

  const labSection = (b: BootHandle): HudSection => {
    const m = b.lab.metrics();
    const env = b.lab.envInfo();
    const loads = m.assetLoads.filter((l) => l.ms !== null).map((l) => l.ms as number);
    const envLoad = env ? Math.max(env.iblLoadMs ?? 0, env.bgLoadMs ?? 0) : 0;
    const per = perPreset.snapshot();
    const rows: HudRow[] = [
      { k: "lab.hdri", label: "HDRI", value: m.hdri ? `${m.hdri.name} (${m.hdri.polyhavenId}) CC0` : "—" },
      { k: "lab.hdriRes", label: "HDRI 解析度", value: env ? `原始 2k equirect → IBL ${env.iblSize}² / 背景 ${env.bgSize}² cube` : "—" },
      { k: "lab.hdriFile", label: "HDRI 檔案", value: m.hdri ? `IBL ${(m.hdri.iblFileBytes / 1024).toFixed(0)} KB / 背景 ${(m.hdri.bgFileBytes / 1024).toFixed(0)} KB` : "—" },
      { k: "lab.envGpu", label: "環境貼圖 GPU", value: env ? `${mb(env.iblGpuBytes + env.bgGpuBytes).toFixed(1)} MB（${env.iblTexelFormat}/${env.bgTexelFormat}，估算）` : "—" },
      { k: "lab.materials", label: "材質數", value: String(m.materials) },
      { k: "lab.textures", label: "貼圖數", value: String(m.textures) },
      { k: "lab.texGpu", label: "貼圖 GPU 估算", value: `${mb(m.textureGpuBytes).toFixed(1)} MB`, warn: mb(m.textureGpuBytes) > 64 },
      { k: "lab.shader", label: "Shader 編譯", value: `${m.shaderCompileMs.toFixed(0)} ms / ${m.shaderCompileCount} 次` },
      { k: "lab.load", label: "資產載入", value: `貼圖 ${loads.length} 張 最慢 ${loads.length ? Math.max(...loads).toFixed(0) : "—"} ms；環境 ${envLoad.toFixed(0)} ms` },
      { k: "lab.switch", label: "材質切換", value: m.lastSwitch ? `最近 ${m.lastSwitch.ms.toFixed(0)} ms（${m.lastSwitch.label}）／最長 ${m.maxSwitch!.ms.toFixed(0)} ms` : "—" },
      { k: "lab.cache", label: "貼圖快取", value: `${m.cache.entries} 項 / 引用 ${m.cache.refs} / 命中 ${m.cache.hits}` },
      ...ktx2Rows(m, b.lab.state.textureMode),
      ...shadowRows(b),
      ...forestRows(b),
      ...showcaseRows(b),
      ...qualityRows(b),
      ...colorRows(b),
      ...groundRows(b),
    ];
    for (const p of HDRI_PRESETS) {
      for (const [key, h] of Object.entries(per)) {
        if (!key.startsWith(p.id)) continue;
        rows.push({ k: `lab.perf.${key}`, label: `穩定 ${key}`, value: `${h.avgFps.toFixed(1)} FPS / 1%L ${h.onePercentLowFps.toFixed(1)} / ${h.sampleSec.toFixed(0)} s`, warn: h.frames > 60 && (h.avgFps < B.targetFpsMin || h.onePercentLowFps < B.onePercentLowFpsMin) });
      }
    }
    return { title: "Rendering Lab（Stage 1.1）", rows };
  };
  // ---------- Stage 2.6 forest free exploration: minimap tap-to-move + return to default ----------
  let miniHiddenForShots = false;
  const mini = document.createElement("div");
  mini.id = "forestMinimap";
  mini.style.cssText = "position:fixed;right:max(8px,env(safe-area-inset-right));bottom:max(8px,env(safe-area-inset-bottom));z-index:40;display:none;font:11px -apple-system,system-ui,sans-serif;color:#e8eef5";
  const miniBox = document.createElement("div");
  miniBox.style.cssText = `position:relative;width:132px;height:132px;border:1px solid #3a5068;border-radius:6px;overflow:hidden;background:#1a2a1a url(${import.meta.env.BASE_URL}assets/world/emerald-map.jpg) center/cover;touch-action:none`;
  const miniDot = document.createElement("div");
  miniDot.style.cssText = "position:absolute;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;background:#ffd24a;border:1px solid #000;pointer-events:none";
  const miniDir = document.createElement("div");
  miniDir.style.cssText = "position:absolute;width:2px;height:12px;margin:-12px 0 0 -1px;background:#ffd24a;transform-origin:50% 100%;pointer-events:none";
  miniBox.append(miniDir, miniDot);
  const miniHome = document.createElement("button");
  miniHome.textContent = "回到預設視角";
  miniHome.style.cssText = "display:block;width:134px;margin-top:4px;padding:5px 0;border-radius:6px;border:1px solid #4d6a88;background:rgba(22,39,58,.9);color:#e8eef5;font-size:11px";
  const miniHint = document.createElement("div");
  miniHint.textContent = "點地圖移動；單指旋轉、雙指縮放";
  miniHint.style.cssText = "margin-top:3px;width:134px;text-align:center;opacity:.8;text-shadow:0 1px 2px #000";
  mini.append(miniBox, miniHome, miniHint);
  document.body.appendChild(mini);
  miniBox.addEventListener("pointerup", (e) => {
    if (!boot) return;
    const r = miniBox.getBoundingClientRect();
    const u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
    if (boot.lab.forestGoto(-75 + u * 150, 75 - v * 150)) overlay.toast(`移動到 (${(-75 + u * 150).toFixed(0)}, ${(75 - v * 150).toFixed(0)})`);
  });
  miniHome.onclick = () => boot?.lab.setZone("fRoad" as never);
  setInterval(() => {
    const on = !!boot && boot.lab.activeArea === "forest" && !miniHiddenForShots;
    mini.style.display = on ? "block" : "none";
    if (!on || !boot) return;
    const cam = boot.scene.activeCamera as unknown as { target?: { x: number; z: number }; alpha: number } | null;
    if (!cam?.target) return;
    const u = (cam.target.x + 75) / 150, v = (75 - cam.target.z) / 150;
    for (const el of [miniDot, miniDir]) {
      el.style.left = `${Math.max(0, Math.min(1, u)) * 100}%`;
      el.style.top = `${Math.max(0, Math.min(1, v)) * 100}%`;
    }
    // ArcRotate looks from (cos α, sin α) towards the target → viewing direction = −(cos α, sin α) in (x, z)
    const dx = -Math.cos(cam.alpha), dz = -Math.sin(cam.alpha);
    miniDir.style.transform = `rotate(${Math.atan2(dx, dz) * (180 / Math.PI)}deg)`;
  }, 250);

  // ---------- Stage 1.6 one-click self-test ----------
  let selfTest: SelfTest | null = null;
  let stArea: "showcase" | "forest" = "showcase";
  const stPanel = document.createElement("div");
  stPanel.id = "selfTestPanel";
  stPanel.style.cssText = "position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:60;max-width:min(92vw,720px);max-height:86vh;overflow:auto;background:rgba(8,14,22,.92);color:#e8eef5;font:12px/1.45 -apple-system,system-ui,sans-serif;border:1px solid #3a5068;border-radius:8px;padding:8px 10px;display:none;-webkit-user-select:text;user-select:text";
  document.body.appendChild(stPanel);
  const stButton = (label: string, fn: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = "margin:6px 6px 0 0;padding:6px 10px;border-radius:6px;border:1px solid #4d6a88;background:#16273a;color:#e8eef5;font-size:12px";
    b.onclick = fn;
    return b;
  };
  const showSelfTest = (r: SelfTestResult | null, progress?: string) => {
    stPanel.replaceChildren();
    stPanel.style.display = "block";
    const head = document.createElement("div");
    head.style.fontWeight = "600";
    head.textContent = progress ? `自測進行中：${progress}（請勿切換 App）` : r ? `自測結果（${r.context?.sceneMode ?? "Rendering Lab"}，非正式遊戲量測）：工程穩定性 ${r.verdict.ok ? "PASS" : `未通過 ${r.verdict.failed.join(", ")}`}｜效能 ${r.performanceOk === undefined ? "—" : r.performanceOk ? "達標" : "未達標"}` : "尚無自測結果";
    stPanel.appendChild(head);
    if (progress) {
      stPanel.appendChild(stButton("取消", () => selfTest?.cancel()));
      return;
    }
    if (r) {
      const pre = document.createElement("pre");
      pre.style.cssText = "white-space:pre-wrap;margin:6px 0 0;font:11px/1.4 ui-monospace,Menlo,monospace";
      pre.textContent = selfTestText(r);
      stPanel.appendChild(pre);
      const copy = async (text: string, what: string) => {
        try {
          await navigator.clipboard.writeText(text);
          overlay.toast(`已複製${what}`);
        } catch {
          overlay.toast("無法自動複製：請長按文字選取");
        }
      };
      stPanel.appendChild(stButton("複製文字", () => void copy(selfTestText(r), "自測文字")));
      stPanel.appendChild(stButton("複製 JSON", () => void copy(JSON.stringify(r), "自測 JSON")));
      stPanel.appendChild(
        stButton("下載 JSON", () => {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: "application/json" }));
          a.download = `bta-selftest-${r.startedAt.replace(/[:.]/g, "-")}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        }),
      );
    }
    stPanel.appendChild(stButton("關閉", () => (stPanel.style.display = "none")));
  };
  const lastSelfTest = (): SelfTestResult | null => {
    if (selfTest?.last) return selfTest.last;
    try {
      const raw = localStorage.getItem("bta.selftest.last");
      return raw ? (JSON.parse(raw) as SelfTestResult) : null;
    } catch {
      return null;
    }
  };
  async function runSelfTest(mode: SelfTestMode): Promise<SelfTestResult | null> {
    if (!boot || !selfTest || selfTest.running) return null;
    if (boot.lab.character.playing) {
      // the self-test drives the Rendering Lab camera: it is not a game measurement and must not run over the game
      overlay.toast("工程自測是 Rendering Lab 的量測。正式遊戲效能請用 ⚙ →「效能量測」。");
      return null;
    }
    stArea = mode === "forest" || mode === "forestLong" || mode === "world" || mode === "worldLong" ? "forest" : "showcase";
    showSelfTest(null, "準備中");
    try {
      const r = await selfTest.run(mode, (p) => showSelfTest(null, p));
      showSelfTest(r);
      return r;
    } catch (e) {
      tel.log.record("error", `自測失敗：${String(e)}`);
      overlay.toast(`自測失敗：${String(e)}`);
      stPanel.style.display = "none";
      return null;
    }
  }

  // ---------- Stage 1.2 Shadow Lab ----------
  let shadowBusy = false;
  async function runShadowCmd(cmd: string): Promise<void> {
    if (!boot || shadowBusy) return;
    const lab = boot.lab;
    const sh = lab.shadows;
    const sun = lab.sunLighting;
    const [op, arg = ""] = cmd.split(":");
    const step = <T extends number>(list: readonly T[], cur: number, dir: number): T => {
      let best = 0;
      list.forEach((v, i) => {
        if (Math.abs(v - cur) < Math.abs(list[best]! - cur)) best = i;
      });
      return list[Math.max(0, Math.min(list.length - 1, best + dir))]!;
    };
    const shadowChange = async (p: Partial<ShadowConfig>, label: string) => {
      const sup = sh.support(p);
      if (!sup.ok) {
        overlay.toast(`不支援：${sup.reason}`);
        return;
      }
      shadowBusy = true;
      try {
        const r = await lab.setShadow(p);
        overlay.toast(`${label}：${r.rebuilt ? "重建" : "更新"} ${r.ms.toFixed(0)} ms（Shader ${r.compileMs.toFixed(0)} ms）`);
      } catch (e) {
        tel.log.record("error", `陰影設定失敗：${String(e)}`);
        overlay.toast(`陰影設定失敗：${String(e)}`);
      } finally {
        shadowBusy = false;
      }
    };
    const c = sh.config;
    switch (op) {
      case "zone":
        lab.setZone(arg as never);
        break;
      case "camera":
        lab.resetCamera();
        break;
      case "tech":
        await shadowChange({ technique: arg as ShadowConfig["technique"] }, `陰影 ${arg}`);
        break;
      case "csmf":
        await shadowChange({ technique: "csm", csmFilter: arg as ShadowConfig["csmFilter"] }, `CSM ${arg}`);
        break;
      case "casc":
        await shadowChange({ technique: "csm", cascades: Number(arg) }, `CSM ${arg} 層`);
        break;
      case "size":
        await shadowChange({ mapSize: Number(arg) }, `Shadow Map ${arg}`);
        break;
      case "dist":
        await shadowChange({ distance: step(DISTANCES, c.distance, Number(arg)) }, "陰影距離");
        break;
      case "bias":
        await shadowChange({ bias: step(BIAS_STEPS, c.bias, Number(arg)) }, "Bias");
        break;
      case "nbias":
        await shadowChange({ normalBias: step(NORMAL_BIAS_STEPS, c.normalBias, Number(arg)) }, "Normal Bias");
        break;
      case "red":
        await shadowChange({ redTarget: !c.redTarget }, c.redTarget ? "RGBA RT" : "R 通道 RT");
        break;
      case "grade":
        lab.color.setGrade(arg, true);
        overlay.toast(`色彩：${lab.color.grade.label}`);
        break;
      case "gradeAuto":
        lab.color.manual = false;
        lab.setZone(lab.state.zone as never);
        break;
      case "gvar":
        lab.ground.setVariation(!lab.ground.variationEnabled);
        break;
      case "fxaa":
        lab.color.setPost({ fxaa: !lab.color.post.fxaa });
        break;
      case "tier": {
        const t = parseTier(arg);
        if (!t || lab.quality.isBusy()) break;
        shadowBusy = true;
        try {
          const r = await lab.quality.apply(t);
          overlay.toast(`畫質：${QUALITY_TIERS[t].label} ${r.ms.toFixed(0)} ms`);
        } catch (e) {
          tel.log.record("error", `畫質切換失敗：${String(e)}`);
          overlay.toast(`畫質切換失敗：${String(e)}`);
        } finally {
          shadowBusy = false;
        }
        break;
      }
      case "selftest":
        if (arg === "show") showSelfTest(lastSelfTest());
        else void runSelfTest(arg as SelfTestMode);
        break;
      case "tierSave":
        overlay.toast(lab.quality.save() ? `已保存畫質：${QUALITY_TIERS[lab.quality.tier].label}` : "無法保存（瀏覽器儲存不可用）");
        break;
      case "quality":
        await shadowChange({ quality: arg as ShadowConfig["quality"] }, `品質 ${arg}`);
        break;
      case "lsize":
        await shadowChange({ lightSizeUV: step(LIGHT_SIZE_STEPS, c.lightSizeUV, Number(arg)) }, "PCSS 光源");
        break;
      case "sun":
        sun.setPreset(arg as SunPresetId);
        if (arg === "hdri") lab.rotate(BASELINE.defaultRotationDeg - lab.state.rotationDeg);
        break;
      case "az":
        sun.set({ mode: "manual", azimuthDeg: sun.state.azimuthDeg + Number(arg) });
        break;
      case "el":
        sun.set({ mode: "manual", elevationDeg: sun.state.elevationDeg + Number(arg) });
        break;
      case "int":
        sun.set({ intensity: Math.round((sun.state.intensity + Number(arg)) * 10) / 10 });
        break;
      case "kelvin":
        sun.set({ kelvin: sun.state.kelvin + Number(arg) });
        break;
      case "align":
        sun.set({ alignHdri: !sun.state.alignHdri });
        break;
      case "settings":
        if (arg === "save") overlay.toast(sun.save() && saveShadow(sh.config) ? "已保存（此瀏覽器）" : "無法保存（瀏覽器儲存不可用）");
        else if (arg === "restore") {
          const okSun = sun.restore();
          const cfg = loadShadow();
          if (cfg) await shadowChange(cfg, "恢復陰影設定");
          overlay.toast(okSun || cfg ? "已恢復保存的設定" : "沒有保存的設定");
        } else {
          shadowBusy = true;
          try {
            await lab.resetLighting();
            lab.resetCamera();
            clearShadow();
            overlay.toast("已恢復預設設定（基準太陽、PCF 1024、HDRI C）");
          } finally {
            shadowBusy = false;
          }
        }
        break;
    }
    render();
  }

  const SHADOW_KEY = "bta.shadow.v1";
  function saveShadow(c: ShadowConfig): boolean {
    try {
      localStorage.setItem(SHADOW_KEY, JSON.stringify(c));
      return true;
    } catch {
      return false;
    }
  }
  function loadShadow(): ShadowConfig | null {
    try {
      const raw = localStorage.getItem(SHADOW_KEY);
      if (!raw) return null;
      const o = JSON.parse(raw) as ShadowConfig;
      return typeof o === "object" && o && typeof o.technique === "string" ? clampShadow({ ...DEFAULT_SHADOW, ...o }) : null;
    } catch {
      return null;
    }
  }
  function clearShadow(): void {
    try {
      localStorage.removeItem(SHADOW_KEY);
    } catch {
      /* unavailable */
    }
  }

  function shadowPanelStatus(b: BootHandle): { extraRows: [string, string, string][]; on: string[]; disabled: Record<string, string> } {
    const sh = b.lab.shadows;
    const c = sh.config;
    const sun = b.lab.sunLighting;
    const on = [`shTech-${c.technique}`, `shSize-${c.mapSize}`, `shQ-${c.quality}`, `sunP-${sun.state.presetId}`, `labZone-${b.lab.state.zone}`];
    if (c.technique === "csm") on.push(`shCsmF-${c.csmFilter}`, `shCasc-${c.cascades}`);
    if (sun.state.alignHdri) on.push("sunAlign");
    if (c.redTarget) on.push("shRed");
    on.push(`cg-${b.lab.color.grade.id}`);
    if (b.lab.ground.variationEnabled) on.push("gVar");
    if (b.lab.color.post.fxaa) on.push("cgFxaa");
    if (!b.lab.color.manual) on.push("cgAuto");
    on.push(`qt-${b.lab.quality.tier}`);
    const disabled: Record<string, string> = {};
    const check = (id: string, p: Partial<ShadowConfig>) => {
      const s2 = sh.support(p);
      if (!s2.ok) disabled[id] = s2.reason;
    };
    for (const t of ["hard", "pcf", "pcss", "csm"] as const) check(`shTech-${t}`, { technique: t });
    for (const f of ["none", "pcf", "pcss"] as const) check(`shCsmF-${f}`, { technique: "csm", csmFilter: f });
    for (const z of [512, 1024, 2048, 4096]) check(`shSize-${z}`, { mapSize: z });
    check("shRed", { redTarget: true });
    if (c.technique !== "pcss" && !(c.technique === "csm" && c.csmFilter === "pcss")) {
      disabled["shLight-"] = "僅 PCSS 使用光源尺寸";
      disabled["shLight+"] = "僅 PCSS 使用光源尺寸";
    }
    if (c.technique === "off") for (const id of ["shDist-", "shDist+", "shBias-", "shBias+", "shNBias-", "shNBias+", "shQ-low", "shQ-medium", "shQ-high"]) disabled[id] = "陰影已關閉";
    if (c.technique === "hard" || (c.technique === "csm" && c.csmFilter === "none")) for (const q of ["low", "medium", "high"]) disabled[`shQ-${q}`] = "Hard（無濾波）不使用 Filter Quality";
    if (sun.state.mode === "hdri") disabled["sunAlign"] = "基準模式：太陽方向直接跟隨 HDRI";
    const i = sh.info();
    const si = sun.info();
    return {
      on,
      disabled,
      extraRows: [
        ["lab.shadow", "陰影", `${i.label} ${i.mapSize || "—"}${i.mapCount > 1 ? `×${i.mapCount}` : ""}，距離 ${c.distance} m，品質 ${c.quality}${sh.support().reason ? `（${sh.support().reason}）` : ""}`],
        ["lab.sun", "太陽", `${si.state.presetId === "custom" ? "自訂" : si.state.presetId}／方位 ${si.azimuthDeg.toFixed(0)}° 仰角 ${si.elevationDeg.toFixed(0)}°／${si.state.fixedColor ? "基準色" : `${si.state.kelvin} K`}／強度 ${si.intensity.toFixed(1)}`],
      ],
    };
  }

  function groundRows(b: BootHandle): HudRow[] {
    const g = b.lab.ground.info();
    return [
      { k: "gr.state", label: "地表材質區", value: b.lab.groundError ? `錯誤：${b.lab.groundError}` : b.lab.groundBuilding ? "載入中…" : g.built ? `已載入（${g.materials.length} 材質、${g.meshes} 網格、${g.masks} 遮罩，建立 ${g.lastBuildMs?.toFixed(0) ?? "—"} ms）` : `未載入（離開時釋放；建立 ${g.builds}／釋放 ${g.releases}）` },
      { k: "gr.assets", label: "地表資產", value: g.slots.length ? g.slots.map((x) => `${x.slot}:${x.polyhavenId} ${x.realSizeM.map((v) => v.toFixed(2)).join("×")}m${x.ktx2 ? "" : "（無KTX2）"}`).join("；") : "清單未載入" },
      { k: "gr.variation", label: "防重複層", value: g.variationEnabled ? "開（旋轉縮放第二層＋泥土斑塊）" : "關" },
    ];
  }

  function forestRows(b: BootHandle): HudRow[] {
    const f = b.lab.forest.info();
    const st = b.lab.residency.state("forest");
    const err = b.lab.areaErrors.forest;
    return [
      { k: "fo.state", label: "翡翠森林", value: err ? `錯誤：${err}` : st === "loading" ? "載入中…" : f.built ? `已載入（地形 ${f.chunks} 區塊＋${f.lodMeshes} LOD、${Math.round(f.terrainTriangles / 1000)}k 三角形、建立 ${f.lastBuildMs?.toFixed(0) ?? "—"} ms）` : `未載入（建立 ${f.builds}／釋放 ${f.releases}）` },
      { k: "fo.terrain", label: "地形資料", value: f.terrainHash ? `Seed 固定、hash ${f.terrainHash}；材質 ${f.layers.join("／")}` : "—" },
      { k: "fo.veg", label: "植被", value: f.vegetation ? `樹 ${f.vegetation.visibleTrees}/${f.vegetation.trees}（LOD ${f.vegetation.lod.join("/")}）、地被 ${f.vegetation.visibleGround}、${Math.round((f.vegetation.treeTriangles + f.vegetation.groundTriangles) / 1000)}k 三角形` : "—" },
      { k: "fo.rocks", label: "岩石", value: f.rocks ? `${f.rocks.visible}/${f.rocks.placements}（LOD ${f.rocks.lod.join("/")}）、${Math.round(f.rocks.triangles / 1000)}k 三角形` : f.rocksStatus, warn: !f.rocks && f.built },
    ];
  }

  function showcaseRows(b: BootHandle): HudRow[] {
    const i = b.lab.showcase.info();
    const st = b.lab.residency.state("showcase");
    const err = b.lab.areaErrors.showcase;
    const last = lastSelfTest();
    return [
      { k: "sc.state", label: "自然環境展示", value: err ? `錯誤：${err}` : st === "loading" ? "載入中…" : i.built ? `已載入（${i.meshes} 網格、${i.materials.length} 材質、${i.masks} 遮罩、草叢 ${i.tufts}，建立 ${i.lastBuildMs?.toFixed(0) ?? "—"} ms）` : `未載入（建立 ${i.builds}／釋放 ${i.releases}）` },
      { k: "sc.selftest", label: "上次自測", value: last ? `${last.verdict.ok ? "工程 PASS" : `未通過 ${last.verdict.failed.join(",")}`}（${last.mode}，${new Date(last.startedAt).toLocaleString()}）` : "—" },
    ];
  }

  function qualityRows(b: BootHandle): HudRow[] {
    const q = b.lab.quality.info();
    const res = b.lab.residency.info();
    return [
      { k: "q.tier", label: "畫質等級", value: `${q.label}${q.saved ? "（已保存）" : ""}` },
      { k: "q.res", label: "渲染解析度", value: `${q.renderWidth}×${q.renderHeight}（Hardware Scaling ${q.hardwareScaling.toFixed(3)}）` },
      { k: "q.shadow", label: "畫質陰影", value: q.shadowLabel },
      { k: "q.tex", label: "貼圖濾波", value: `KTX2＋JPG 後備；各向異性 ${q.anisotropy}×` },
      { k: "q.post", label: "抗鋸齒／後處理", value: `原生 MSAA${q.bloom ? `；HDR 管線 Bloom＋RT MSAA ${q.pipelineSamples}×` : "；無後處理管線"}` },
      { k: "q.fb", label: "畫面緩衝（估算）", value: `${(q.framebufferEstimateBytes / 1048576).toFixed(1)} MB（Estimated）` },
      { k: "q.switch", label: "畫質切換", value: q.lastSwitchMs === null ? "—" : `${q.lastSwitchMs.toFixed(0)} ms（共 ${q.switches} 次）` },
      { k: "q.areas", label: "區域駐留", value: res.map((r) => `${r.id}:${r.state} 載入${r.loads}/釋放${r.releases}/共用請求${r.sharedRequests}${r.lastPrewarmMs !== null ? `/預熱${r.lastPrewarmMs.toFixed(0)}ms` : ""}${r.error ? `/錯誤 ${r.error}` : ""}`).join("；") },
    ];
  }

  function colorRows(b: BootHandle): HudRow[] {
    const c = b.lab.color.info();
    return [
      { k: "cg.grade", label: "色彩方案", value: `${c.label}${c.manual ? "（手動）" : "（區域預設）"}` },
      { k: "cg.tone", label: "Tone Mapping", value: c.toneMappingApplied },
      { k: "cg.expo", label: "Exposure／Contrast", value: `${c.exposure.toFixed(2)} / ${c.contrast.toFixed(2)}` },
      { k: "cg.curves", label: "Color Curves／Vignette", value: `${c.curves ? "開（暖亮部／冷暗部）" : "關"} / ${c.vignette === null ? "關" : c.vignette}` },
      { k: "cg.bloom", label: "Bloom", value: c.bloom ? `門檻 ${c.bloom.threshold}、強度 ${c.bloom.weight}、kernel ${c.bloom.kernel}、scale ${c.bloom.scale}` : "關" },
      { k: "cg.post", label: "後處理管線", value: `${c.pipelineActive ? "使用中" : "未使用（材質內影像處理）"}；FXAA ${c.fxaa ? "開" : "關"}；建立 ${c.pipelineBuilds}／釋放 ${c.pipelineDisposals}` },
    ];
  }

  function shadowRows(b: BootHandle): HudRow[] {
    const sh = b.lab.shadows;
    const i = sh.info();
    const si = b.lab.sunLighting.info();
    const mem = b.lab.memory();
    const rtRows = mem.breakdown.filter((x) => x.category === "renderTarget");
    const shadowRt = rtRows.filter((x) => /shadow|Depth|RenderTarget/i.test(x.name));
    const rtBytes = shadowRt.reduce((t, x) => t + x.bytes, 0);
    const per = perPreset.snapshot();
    const perMode = Object.entries(per).filter(([k]) => k.includes("/影:") || /^mid$/.test(k));
    const f2 = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "Unavailable" : v.toFixed(d));
    return [
      { k: "sh.tech", label: "陰影技術", value: i.generator === "none" ? `關閉${i.support.ok ? "" : `（不支援：${i.support.reason}）`}` : i.label },
      { k: "sh.size", label: "Shadow Map 解析度", value: i.mapSize ? `${i.mapSize}²` : "—" },
      { k: "sh.cascades", label: "Cascade 數量", value: i.cascades === null ? "—（單張）" : String(i.cascades) },
      { k: "sh.splits", label: "Cascade 分割距離", value: i.splitsComputed ? `${i.splitsComputed.map((v) => v.toFixed(1)).join(" / ")} m（公式）${i.splitsBabylon ? `；Babylon ${i.splitsBabylon.map((v) => v.toFixed(1)).join(" / ")} m` : "；Babylon 內部值 Unavailable"}` : "—" },
      { k: "sh.maps", label: "Shadow Map 數量", value: String(i.mapCount) },
      { k: "sh.distance", label: "陰影有效距離", value: i.generator === "none" ? "—" : `${i.distance} m（${i.generator === "CascadedShadowGenerator" ? "shadowMaxZ" : "鏡頭焦點水平半徑內的投射物"}）` },
      { k: "sh.casters", label: "陰影投射物件", value: `${i.activeCasters} / 區域內 ${i.groupCasters}` },
      { k: "sh.draws", label: "陰影 Draw Calls", value: i.shadowDrawCalls === null ? "Unavailable" : `${i.shadowDrawCalls}（實測，含在總 Draw Calls 內）` },
      { k: "sh.rtFormat", label: "Shadow RT 格式", value: shadowRt.length ? shadowRt.map((x) => `${x.format} ${x.w}²${x.name.includes("Depth") ? "（深度）" : ""}`).join("、") : "—" },
      { k: "sh.rtMem", label: "Shadow RT 記憶體", value: `${(rtBytes / 1048576).toFixed(2)} MB（Estimated）` },
      { k: "sh.sunDir", label: "太陽方向", value: `方位 ${si.azimuthDeg.toFixed(1)}° 仰角 ${si.elevationDeg.toFixed(1)}°（${si.state.mode === "hdri" ? "跟隨 HDRI" : `手動${si.state.alignHdri ? "，HDRI 已對齊" : ""}`}）` },
      { k: "sh.sunInt", label: "太陽強度／色彩", value: `${si.intensity.toFixed(2)}／線性 ${si.colorLinear.map((v) => v.toFixed(3)).join(", ")}${si.state.fixedColor ? "（基準色）" : `（${si.state.kelvin} K）`}` },
      { k: "sh.bias", label: "Bias／Normal Bias", value: `${i.config.bias} / ${i.config.normalBias}${i.biasWorldEstimate !== null ? `（約 ${f2(i.biasWorldEstimate * 100, 1)} cm，Estimated）` : ""}` },
      { k: "sh.quality", label: "Filter Quality", value: i.config.technique === "hard" || (i.config.technique === "csm" && i.config.csmFilter === "none") ? "—（無濾波）" : `${i.config.quality}${i.config.technique === "pcss" || (i.config.technique === "csm" && i.config.csmFilter === "pcss") ? `；PCSS 光源 ${i.config.lightSizeUV}` : ""}` },
      { k: "sh.compile", label: "Shader 編譯（切換）", value: i.lastSwitchCompileMs === null ? "—" : `${i.lastSwitchCompileMs.toFixed(0)} ms` },
      { k: "sh.switch", label: "陰影模式切換時間", value: i.lastSwitchMs === null ? "—" : `${i.lastSwitchMs.toFixed(0)} ms（重建 ${i.rebuilds} 次／釋放 ${i.disposedGenerators} 個）` },
      { k: "sh.passTime", label: "陰影 Pass GPU 時間", value: "Unavailable（WebGL 無 GPU 計時器）" },
      { k: "sh.perMode", label: "各模式 FPS／Frame Time", value: perMode.length ? perMode.map(([k, h]) => `${k.replace(/^mid\/?/, "") || "pcf-1024"} ${h.avgFps.toFixed(1)} FPS ${(1000 / Math.max(h.avgFps, 1e-6)).toFixed(1)} ms`).join("；") : "取樣中" },
    ];
  }

  function ktx2Rows(m: ReturnType<BootHandle["lab"]["metrics"]>, mode: string): HudRow[] {
    const recs = m.textures2;
    const k = m.ktx2;
    const mem = m.memory;
    const fams = Object.entries(k.actualFamilies).map(([f, n]) => `${f}×${n}`).join("、") || "—";
    const ktxRecs = recs.filter((r) => r.container === "KTX2" && !r.usedFallback);
    const fmtStatus = (fam: string) => (ktxRecs.some((r) => r.gpuFamily === fam) ? "使用中" : "未使用");
    const dec = ktxRecs.map((r) => r.decodeEstimateMs).filter((x): x is number => x !== null);
    const net = recs.map((r) => r.networkMs).filter((x): x is number => x !== null);
    const loadMs = recs.map((r) => r.loadMs).filter((x): x is number => x !== null);
    const dlSrc = new Set(recs.map((r) => r.downloadSource));
    return [
      { k: "ktx.mode", label: "貼圖模式", value: mode === "ktx2" ? "KTX2（Basis UASTC）" : "原始 JPG（比較模式）" },
      { k: "ktx.decoder", label: "KTX2 解碼器", value: k.setup?.configured ? `自架 Babylon ${k.setup.babylonVersion}（${k.setup.keys.length} 個 URL）` : `未設定：${k.setup?.error ?? "—"}`, warn: !k.setup?.configured },
      { k: "ktx.actual", label: "實際 GPU 格式", value: fams },
      { k: "ktx.expected", label: "預期 UASTC 轉碼目標", value: `${k.expectedFamily}（依 GPU 能力推算，非實測）` },
      { k: "ktx.status", label: "ASTC／ETC2／BC7／後備", value: `ASTC ${fmtStatus("ASTC")}／ETC2 ${fmtStatus("ETC2")}／BC7 ${fmtStatus("BC7")}／RGBA 後備 ${ktxRecs.some((r) => !r.compressed) ? "使用中" : "未使用"}` },
      { k: "ktx.count", label: "壓縮／未壓縮貼圖", value: `${k.compressed} 壓縮 / ${k.uncompressed} 未壓縮（材質貼圖）` },
      { k: "ktx.download", label: "材質下載量", value: `${mb(mem.materialDownloadBytes).toFixed(2)} MB（${[...dlSrc].map((s) => (s === "resource-timing" ? "實測" : s === "manifest" ? "清單值" : "無法取得")).join("/")}）` },
      { k: "ktx.gpu", label: "GPU 記憶體（估算）", value: `總 ${mb(mem.totalBytes).toFixed(1)} MB＝材質 ${mb(mem.materialTextureBytes).toFixed(1)}＋環境 ${mb(mem.environmentBytes).toFixed(1)}＋標籤 ${mb(mem.labelBytes).toFixed(1)}＋其他 ${mb(mem.otherTextureBytes).toFixed(1)}＋RT ${mb(mem.renderTargetBytes).toFixed(1)}`, warn: mb(mem.totalBytes) > 64 },
      { k: "ktx.modes", label: "模式估算", value: `KTX2 ${mb(mem.modeEstimates.ktx2Bytes).toFixed(1)} MB／原始 ${mb(mem.modeEstimates.originalBytes).toFixed(1)} MB／切換峰值 ${mb(mem.modeEstimates.switchPeakBytes).toFixed(1)} MB（Estimated）` },
      { k: "ktx.cpu", label: "CPU 解碼暫存", value: `${mb(mem.cpuDecodeTempEstimateBytes).toFixed(1)} MB（Estimated）` },
      { k: "ktx.decode", label: "KTX2 解碼＋轉碼", value: dec.length ? `最長 ${Math.max(...dec).toFixed(0)} ms／合計 ${dec.reduce((a, b) => a + b, 0).toFixed(0)} ms（Estimated＝載入−網路）` : "Unavailable" },
      { k: "ktx.upload", label: "GPU 上傳時間", value: "Unavailable（WebGL 無法單獨量測）" },
      { k: "ktx.load", label: "材質載入時間", value: loadMs.length ? `最長 ${Math.max(...loadMs).toFixed(0)} ms；網路最長 ${net.length ? Math.max(...net).toFixed(0) : "—"} ms` : "—" },
      { k: "ktx.fail", label: "壓縮失敗／後備次數", value: `${m.cache.failures} / ${m.cache.fallbacks}`, warn: m.cache.failures > 0 },
      { k: "ktx.switch", label: "貼圖模式切換", value: k.lastModeSwitch ? `→${k.lastModeSwitch.mode} ${k.lastModeSwitch.ms.toFixed(0)} ms／峰值 ${mb(k.lastModeSwitch.peakBytes).toFixed(1)} MB` : "—" },
    ];
  }

  overlay.onToggle = render;
  render();
  setInterval(render, 500);

  // Babylon.js is loaded only after the compatibility check passes.
  import("./core/engineBoot.ts")
    .then(({ bootEngine }) => {
      boot = bootEngine(canvas, perf, tel, import.meta.env.BASE_URL);
      const b = boot;
      selfTest = new SelfTest({
        version: `${BUILD.stage} ${BUILD.commit}`,
        context: () => {
          const ch = b.lab.character, forest = b.lab.activeArea === "forest";
          return { sceneMode: ch.playing ? "Game" : "Rendering Lab", mapId: forest ? "emerald-forest" : `rendering-lab:${b.lab.activeArea}`, characterLoaded: ch.loaded, controllerActive: ch.playing, capeSimulationActive: ch.loaded && forest && ch.info().cape.physics, qualityTier: b.lab.quality.tier, build: `${BUILD.stage} ${BUILD.commit.slice(0, 7)}` };
        },
        gpu: () => { const st = b.status(); return `${st.caps.glRenderer ?? "?"}（WebGL${st.caps.webGLVersion}）`; },
        zone: (id) => b.lab.setZone(id as never),
        areaPlan: (mode) => {
          const world = mode === "world" || mode === "worldLong";
          if (mode !== "forest" && mode !== "forestLong" && !world) return { homeZone: "showcase" };
          stArea = "forest";
          // Stage 3 world route: forest entrance, dense forest, stone road, stream, bridge, mill, castle / great-fall view,
          // and the high-load composite (water + bridge + mill + vegetation in one frame)
          const ids = world
            ? ["fRoad", "fDense", "fOpen", "wStream", "wWater", "wBridge", "wBridgeDeck", "wMill", "wWheel", "wCastle", "wFall", "fOverview"]
            : ["fRoad", "fDense", "fOpen", "fClearing", "fHills", "fRocks", "fStream", "fTrail", "fOverview"];
          return {
            homeZone: "fRoad",
            route: ids.map((id) => ({ id, label: FOREST_VIEWS.find((v) => v.id === id)?.label ?? id })),
            // 360° orbit around the map centre, pulling in and out over the forest
            tourAt: (t) => ({ alpha: t * Math.PI * 2, beta: 1.05 + 0.25 * Math.sin(t * Math.PI * 2), radius: 70 - 35 * Math.sin(t * Math.PI), target: [0, b.lab.forest.query?.heightAt(0, -5) ?? 0, -5] }),
          };
        },
        areaReady: () => (stArea === "forest" ? b.lab.residency.state("forest") === "resident" && b.lab.activeArea === "forest" && b.lab.forest.texturesReady() : b.lab.residency.state("showcase") === "resident" && b.lab.activeArea === "showcase"),
        extra: () => {
          if (b.lab.activeArea !== "forest") return "";
          const fi = b.lab.forest.info();
          const v = fi.vegetation, w = fi.water, st = fi.structures;
          return `${texFormatSummary(b)}${v ? `／樹 ${v.visibleTrees}（LOD ${v.lod.join("/")}）／地被 ${v.visibleGround}` : ""}${w ? `／水 ${Math.round(w.triangles / 1000)}k 三角形・粒子 ${w.particlesAlive}` : ""}${st ? `／建築粒子 ${st.particles.alive}` : ""}`;
        },
        busy: () => b.lab.busy() || b.lab.quality.isBusy() || b.lab.shadows.info().ready === false,
        setTier: (t) => b.lab.quality.apply(t),
        tier: () => b.lab.quality.tier,
        setShadow: (p) => b.lab.setShadow(p),
        shadowConfig: () => ({ ...b.lab.shadows.config }),
        setTextureMode: (m) => (b.lab.state.textureMode === m ? Promise.resolve() : b.lab.setTextureMode(m)),
        setBackground: (h) => b.setBackground(h, "self-test"),
        resizeEvent: () => window.dispatchEvent(new Event("resize")),
        loseContext: (ms) => b.simulateContextLoss("self-test", ms),
        totals: () => { const t = tel.totals(); return { jsErrors: t.jsErrors, rejections: t.rejections, nonFinite: t.nonFinite, naturalLost: t.naturalLost, testLost: t.testLost, testRecovered: t.testRecovered, unrecovered: t.unrecovered }; },
        lifecycle: () => ({ engineInits: tel.lifecycle.engineInits, sceneInits: tel.lifecycle.sceneInits, renderLoops: b.status().activeRenderLoops }),
        gpuBytes: () => b.lab.memory().totalBytes,
        textureEntries: () => b.lab.metrics().cache.entries,
        counters: () => { const c = b.status().counters; return { drawCalls: c.drawCalls, activeMeshes: c.activeMeshes, triangles: Math.round(c.activeIndices / 3) }; },
        renderSize: () => { const st = b.status(); return `${st.renderWidth}×${st.renderHeight}`; },
        camera: (p) => {
          const c = b.scene.activeCamera as unknown as { setTarget(v: unknown): void; alpha: number; beta: number; radius: number };
          c.setTarget(new (b.lab.constructor as unknown as { V: new (x: number, y: number, z: number) => unknown }).V(...p.target));
          c.alpha = p.alpha;
          c.beta = p.beta;
          c.radius = p.radius;
        },
        tourAt,
        onFrame: (cb) => {
          const o = b.engine.onEndFrameObservable.add(() => cb(performance.now()));
          return () => b.engine.onEndFrameObservable.remove(o);
        },
      });
      // ---------- Stage 4: play mode HUD + Character Lab ----------
      // ---- Stage 4-R1.2 render scale: applies to the game only (the Rendering Lab keeps the tier's resolution)
      const dyn = new DynamicResolution();
      const RS_KEY = "bta.renderScale";
      let rsMode: "dynamic" | "fixed" = "dynamic", rsFixed = 1;
      try {
        const v = localStorage.getItem(RS_KEY);
        if (v && v !== "dynamic" && Number.isFinite(Number(v))) { rsMode = "fixed"; rsFixed = clampScale(Number(v)); }
      } catch { /* private mode: defaults */ }
      const applyRS = () => b.lab.quality.useRenderScale(!b.lab.character.playing ? 1 : rsMode === "dynamic" ? dyn.scale : rsFixed);
      const setRS = (m: "dynamic" | number, persist: boolean) => {
        if (m === "dynamic") { rsMode = "dynamic"; dyn.reset(dyn.scale); }
        else { rsMode = "fixed"; rsFixed = clampScale(m); }
        if (persist) { try { localStorage.setItem(RS_KEY, m === "dynamic" ? "dynamic" : String(rsFixed)); } catch { /* ignore */ } }
        applyRS();
      };
      const rsInfo = () => {
        const st = b.status();
        return { mode: rsMode, scale: b.lab.quality.renderScale, adjustments: dyn.adjustments, ups: dyn.ups, downs: dyn.downs, size: `${st.renderWidth}×${st.renderHeight}`, megapixels: (st.renderWidth * st.renderHeight) / 1e6, smoothedFps: Math.round(dyn.fps * 10) / 10 };
      };
      const play = initPlayMode(document, {
        character: b.lab.character,
        enterForest: () => { if (b.lab.activeArea !== "forest") b.lab.setZone("fRoad" as never); },
        renderScale: () => rsInfo(),
        setRenderScale: (m) => setRS(m, true),
        abVariants: () => {
          const tech = b.lab.shadows.config.technique;
          const scale = (s: number): { id: string; label: string; apply(): void; restore(): void } => ({ id: s === 1 ? "base" : `scale${Math.round(s * 100)}`, label: s === 1 ? "基準（解析度 100%）" : `解析度 ${Math.round(s * 100)}%`, apply: () => setRS(s, false), restore: () => setRS(1, false) });
          return [
            scale(1), scale(0.9), scale(0.85), scale(0.8), scale(0.75),
            { id: "noShadow", label: "關閉陰影", apply: async () => { await b.lab.shadows.apply({ technique: "off" }); }, restore: async () => { await b.lab.shadows.apply({ technique: tech }); } },
            { id: "noGround", label: "關閉草與地被", apply: () => b.lab.abGroundCover(false), restore: () => b.lab.abGroundCover(true) },
            { id: "noTrees", label: "隱藏樹木", apply: () => { b.lab.abMeshes("forest:tree:", false); }, restore: () => { b.lab.abMeshes("forest:tree:", true); b.lab.forest.vegetation?.invalidate(); } },
            { id: "noWater", label: "隱藏水面", apply: () => { b.lab.abWater(false); }, restore: () => { b.lab.abWater(true); } },
            { id: "noCape", label: "關閉披風模擬", apply: () => b.lab.character.setCapePhysics(false), restore: () => b.lab.character.setCapePhysics(true) },
          ];
        },
        world: () => b.lab.worldState(),
        retryCharacter: () => b.lab.retryCharacter(),
        diagnostics: () => {
          const st = b.status(), t = tel.totals();
          return {
            build: `${BUILD.stage} ${BUILD.commit.slice(0, 7)}`,
            url: location.href,
            baseUrl: import.meta.env.BASE_URL,
            userAgent: navigator.userAgent,
            viewport: `${innerWidth}x${innerHeight} @${devicePixelRatio}`,
            renderSize: `${st.renderWidth}x${st.renderHeight}`,
            qualityTier: b.lab.quality.tier,
            zone: b.lab.state.zone,
            activeArea: b.lab.activeArea,
            areas: b.lab.residency.info().map((r) => ({ id: r.id, state: r.state, loads: r.loads, error: r.error, lastLoadMs: r.lastLoadMs === null ? null : Math.round(r.lastLoadMs) })),
            areaErrors: b.lab.areaErrors,
            totals: { contextLost: t.naturalLost, jsErrors: t.jsErrors, rejections: t.rejections, nonFinite: t.nonFinite },
            recentErrors: tel.log.entries.filter((e) => e.kind !== "info").slice(-8).map((e) => `${e.kind}: ${e.message}`),
            online: navigator.onLine,
            time: new Date().toISOString(),
          };
        },
        lookAt: (x, y, z, r) => {
          const c = b.scene.activeCamera as unknown as { setTarget(v: unknown): void; alpha: number; beta: number; radius: number; target: { clone(): { set(x: number, y: number, z: number): void } } };
          const t = c.target.clone();
          t.set(x, y, z);
          c.setTarget(t);
          c.radius = r;
          c.beta = 1.35;
        },
        toast: (m) => overlay.toast(m),
        baseUrl: import.meta.env.BASE_URL,
        counters: () => { const c = b.status().counters; return { drawCalls: c.drawCalls, triangles: Math.round(c.activeIndices / 3), activeMeshes: c.activeMeshes }; },
        health: () => {
          const t = tel.totals(), st = b.status();
          const tex = b.lab.memoryAudit().lines.filter((l) => /Textures|environment/.test(l.category)).reduce((a, l) => a + l.bytes, 0);
          return { textureMB: tex / 1048576, contextLost: t.naturalLost, jsErrors: t.jsErrors + t.rejections, nonFinite: t.nonFinite, engines: tel.lifecycle.engineInits, scenes: tel.lifecycle.sceneInits, loops: st.activeRenderLoops, tier: b.lab.quality.tier, build: `${BUILD.stage} ${BUILD.commit.slice(0, 7)}`, renderSize: `${st.renderWidth}×${st.renderHeight}`, mapId: b.lab.activeArea === "forest" ? "emerald-forest" : `rendering-lab:${b.lab.activeArea}` };
        },
      });
      b.lab.character.assetVersion = BUILD.commit.slice(0, 12);
      b.scene.onBeforeRenderObservable.add(() => {
        if (b.lab.character.playing && rsMode === "dynamic") dyn.update(b.engine.getDeltaTime());
        applyRS();
      });
      // ?play=1 → the game, ?charlab=1 → Character Lab. Both go through the entry state machine, which waits for the
      // lab to finish booting (before HF1 the request was issued here, too early, and was then lost).
      const qs = new URLSearchParams(location.search);
      const flag = (k: string) => { const v = qs.get(k); return v !== null && v !== "0" && v.toLowerCase() !== "false"; };
      // Stage 5: ?peace=1 keeps the enemies unaware of the player (movement / animation test suites, sightseeing)
      if (flag("peace")) b.lab.battle.passive = true;
      if (flag("play")) play.enter();
      else if (flag("charlab")) play.openCharLab(true);
      if (w.__BTA__) {
        w.__BTA__.play = {
          enter: () => play.enter(),
          exit: () => play.exit(),
          playing: () => play.playing(),
          charLab: (on: boolean) => play.openCharLab(on),
          stick: (x: number, y: number) => play.stick(x, y),
          hud: () => play.hudState(),
          info: () => b.lab.character.info(),
          run: (on: boolean) => play.setRun(on),
          perfTest: (seconds: number) => play.perfTest(seconds),
          abTest: (seconds: number) => play.abTest(seconds),
          renderScale: () => rsInfo(),
          setRenderScale: (m: "dynamic" | number) => setRS(m, true),
          dynRes: () => ({ scale: dyn.scale, adjustments: dyn.adjustments, ups: dyn.ups, downs: dyn.downs, fps: dyn.fps }),
          jump: () => b.lab.character.pressJump(),
          attack: () => b.lab.character.pressAttack(),
          dummy: (on: boolean) => b.lab.character.setDummy(on),
          cameraFade: () => ({ ...b.lab.cameraFade, ids: b.lab.character.fadeIds() }),
          setCameraFade: (on: boolean) => { b.lab.character.fadeEnabled = on; },
          timeScale: (v: number) => { b.lab.character.debugTimeScale = Math.max(0.0005, Math.min(1, v)); },
          // Stage 4-R2 Character Lab jump tools (test hooks)
          jumpStyle: (st?: "r1" | "r2") => { if (st) b.lab.character.setJumpStyle(st); return b.lab.character.jumpStyle(); },
          labJumpKind: (k: "auto" | "idle" | "walk" | "run") => { b.lab.character.labJumpKind = k; if (k !== "auto") b.lab.character.animOverride = k; },
          pause: (on: boolean) => { b.lab.character.paused = on; },
          step: () => { b.lab.character.stepFrame(); },
          jumpMarkers: (on: boolean) => { b.lab.character.setDebug("jumpMarkers", on); },
          // pictures of the legs only: knee-high ground cover hidden while a frame is taken (restored right after)
          groundCover: (on: boolean) => b.lab.abGroundCover(on),
          jumpMarkerCount: () => b.scene.meshes.filter((m) => m.name.startsWith("char:dbg:jump:") && m.isEnabled()).length,
          softNear: (r: number) => { const c = b.lab.character.info().pos; return b.lab.forest.worldQuery().soft?.(c[0]!, c[2]!, r) ?? []; },
          softAt: (x: number, z: number, r: number) => b.lab.forest.worldQuery().soft?.(x, z, r) ?? [],
          entry: () => play.entryState(),
          input: (x: number, y: number, run: boolean) => { const i = b.lab.character.input; i.x = x; i.y = y; play.setRun(run); },
          fov: (deg: number) => { b.lab.character.playFovDeg = deg; },
          orbitFrom: (rel: number, beta: number, radius: number) => {
            const c = b.scene.activeCamera as unknown as { beta: number; radius: number; inertialBetaOffset: number; inertialRadiusOffset: number };
            c.inertialBetaOffset = c.inertialRadiusOffset = 0;
            c.beta = beta; c.radius = radius;
            return b.lab.character.labView(rel);
          },
          forestDetail: (lodScale: number, groundRadiusScale: number) => b.lab.forest.setDetail({ lodScale, groundRadiusScale }),
          weapon: () => b.lab.character.toggleWeapon(),
          teleport: (x: number, z: number, yawDeg: number) => b.lab.character.teleport(x, z, yawDeg),
          respawn: () => b.lab.character.respawn(),
          /** test support: is a straight lane free of colliders and water? (yaw 0 = +Z; samples every 0.25 m) */
          laneClear: (x: number, z: number, yawDeg: number, len: number, half = 0.75) => {
            const w = b.lab.forest.worldQuery(), a = (yawDeg * Math.PI) / 180, dx = Math.sin(a), dz = Math.cos(a);
            for (let d = 0; d <= len; d += 0.25) {
              const px = x + dx * d, pz = z + dz * d;
              if ((w.waterDepth?.(px, pz) ?? 0) > 0) return false;
              if ((w.circles?.(px, pz, half) ?? []).length) return false;
              for (const bx of w.boxes?.() ?? []) {
                const c = Math.cos(bx.yaw), sn = Math.sin(bx.yaw), rx = px - bx.c[0], rz = pz - bx.c[2];
                const lx = rx * c - rz * sn, lz = rx * sn + rz * c;
                if (Math.abs(lx) < bx.h[0] + half && Math.abs(lz) < bx.h[2] + half) return false;
              }
            }
            return true;
          },
          battle: () => b.lab.battle.info(),
          dodge: () => b.lab.character.pressDodge(),
          skill: (id: "moon" | "dash" | "nova" | "judge") => b.lab.character.pressSkill(id),
          energy: (n: number) => { b.lab.character.skills.energy = n; },
          skillReset: () => b.lab.character.skills.reset(),
          battlePassive: (on: boolean) => { b.lab.battle.passive = on; },
          battleReset: () => b.lab.battle.resetProgress(),
          battleSave: () => b.lab.battle.save(),
          sight: () => b.lab.forest.vegetation?.sightInfo ?? null,
          sightClear: (on: boolean) => { b.lab.battle.sightClear = on; },
          brushAt: (x: number, z: number, r: number) => b.lab.forest.vegetation?.brush(x, z, r) ?? 0,
          battleSpawn: (x: number, z: number, kind: "thornWolf" | "treant" | "thornKing" = "thornWolf") => b.lab.battle.addEnemy(kind, x, z)?.id ?? null,
          battleSet: (o: { hp?: number; enemyHp?: number }) => { const sim = b.lab.battle.sim; if (!sim) return; if (o.hp !== undefined) sim.player.hp = o.hp; if (o.enemyHp !== undefined) for (const e of sim.enemies) if (e.phase !== "Dead") e.hp = Math.min(e.hp, o.enemyHp); },
          cam: (dy: number, dp: number) => b.lab.character.rotateCamera(dy, dp),
          camState: () => ({ ...(b.lab.character.follow?.s ?? {}) }),
          joint: (n: string) => b.lab.character.jointWorld(n),
          node: (n: string) => b.lab.character.nodeWorld(n),
          socket: (n: string) => b.lab.character.socketWorld(n),
          sword: () => b.lab.character.swordWorld(),
          lod: (m: "auto" | 0 | 1 | 2) => b.lab.character.setLod(m),
          debug: (k: string, on: boolean) => b.lab.character.setDebug(k as never, on),
          anim: (o: string, speed = 1) => { b.lab.character.animOverride = o as never; b.lab.character.animSpeed = speed; },
          capePhysics: (on: boolean) => b.lab.character.setCapePhysics(on),
          wind: (s: number) => b.lab.character.setWindScale(s),
          footIK: (on: boolean) => b.lab.character.setFootIK(on),
          tier: (t: "low" | "medium" | "high") => b.lab.character.setTier(t),
          stage: (on: boolean) => { b.lab.character.labStage = on; },
          turntable: (v: number) => b.lab.character.setTurntable(v),
          orbit: (alpha: number, beta: number, radius: number) => {
            const c = b.scene.activeCamera as unknown as { alpha: number; beta: number; radius: number; inertialAlphaOffset: number; inertialBetaOffset: number; inertialRadiusOffset: number };
            c.inertialAlphaOffset = c.inertialBetaOffset = c.inertialRadiusOffset = 0;
            c.alpha = alpha; c.beta = beta; c.radius = radius;
          },
          ground: (x: number, z: number) => { const q = b.lab.forest.worldQuery(); return { h: q.height(x, z), deck: q.deck(x, z), water: q.waterDepth(x, z), circles: q.circles(x, z, 2).length }; },
        };
        w.__BTA__.ready = true;
        w.__BTA__.report = buildReport;
        w.__BTA__.snapshot = () => ({ perf: perf.snapshot(), status: b.status(), totals: tel.totals(), lifecycle: { ...tel.lifecycle }, listeners: { ...tel.listeners }, events: tel.lossEvents(), log: tel.recentEntries(50) });
        w.__BTA__.lab = {
          state: () => ({ ...b.lab.state }),
          ready: () => b.lab.ready,
          error: () => b.lab.error,
          preset: (id: HdriPresetId) => b.lab.applyPreset(id),
          ibl: (on: boolean) => b.lab.setIbl(on),
          background: (on: boolean) => b.lab.setBackground(on),
          rotate: (d: number) => b.lab.rotate(d),
          normal: (l: number) => b.lab.setNormalLevel(l),
          zone: (z: ZoneId) => b.lab.setZone(z),
          resetCamera: () => b.lab.resetCamera(),
          describe: (n: string) => b.lab.describe(n),
          materialNames: () => b.lab.factory.names(),
          envInfo: () => b.lab.envInfo(),
          metrics: () => b.lab.metrics(),
          textureMode: () => b.lab.state.textureMode,
          switching: () => b.lab.switching,
          setTextureMode: (mode: "ktx2" | "original") => b.lab.setTextureMode(mode),
          memory: () => b.lab.memory(),
          memoryAudit: () => b.lab.memoryAudit(),
          ktxRecords: () => b.lab.metrics().textures2,
          ktx2Setup: () => b.lab.ktx2Setup,
          reloadWithCaps: (hide: ("astc" | "bptc" | "etc2" | "s3tc" | "etc1")[], forceRGBA = false) => b.lab.reloadWithCaps(hide, forceRGBA),
          ktx2FailureTest: () => b.lab.ktx2FailureTest(),
          sharingInfo: () => b.lab.sharingInfo(),
          shadowInfo: () => b.lab.shadows.info(),
          lights: () => b.scene.lights.map((l) => ({ name: l.name, cls: l.getClassName(), enabled: l.isEnabled() })),
          casterNames: () => (b.lab.shadows.gen?.getShadowMap()?.renderList ?? []).map((m) => m.name),
          receivers: () => b.scene.meshes.filter((m) => m.isEnabled()).map((m) => ({ name: m.name, receive: m.receiveShadows })),
          camState: () => { const c = b.scene.activeCamera as unknown as { alpha: number; beta: number; radius: number; target: { x: number; y: number; z: number } }; return { alpha: c.alpha, beta: c.beta, radius: c.radius, target: [c.target.x, c.target.y, c.target.z] }; },
          shadowCaps: () => b.lab.shadows.caps(),
          shadowSupport: (p: Partial<ShadowConfig>) => b.lab.shadows.support(p),
          setShadow: (p: Partial<ShadowConfig>) => b.lab.setShadow(p),
          sunInfo: () => b.lab.sunLighting.info(),
          sunPreset: (id: SunPresetId) => b.lab.sunLighting.setPreset(id),
          setSun: (p: Record<string, unknown>) => b.lab.sunLighting.set(p),
          resetLighting: () => b.lab.resetLighting(),
          shadowProbes: () => b.lab.shadowProbes(),
          shadowCmd: (cmd: string) => runShadowCmd(cmd),
          shadowHud: () => Object.fromEntries(shadowRows(b).map((r) => [r.k, r.value])),
          colorInfo: () => b.lab.color.info(),
          busy: () => b.lab.busy(),
          groundInfo: () => ({ ...b.lab.ground.info(), building: b.lab.groundBuilding, error: b.lab.groundError, ready: b.lab.ground.built && b.lab.ground.texturesReady() }),
          groundVariation: (on: boolean) => b.lab.ground.setVariation(on),
          groundHud: () => Object.fromEntries(groundRows(b).map((r) => [r.k, r.value])),
          ipState: () => { const ip = b.scene.imageProcessingConfiguration; return { toneMappingEnabled: ip.toneMappingEnabled, toneMappingType: ip.toneMappingType, exposure: ip.exposure, contrast: ip.contrast, curves: ip.colorCurvesEnabled, vignette: ip.vignetteEnabled, postProcesses: b.scene.postProcesses.length + (b.scene.activeCamera?._postProcesses?.filter(Boolean).length ?? 0) }; },
          setGrade: (id: string, manual = true) => b.lab.color.setGrade(id, manual),
          setPost: (p: { fxaa?: boolean; bloomAllowed?: boolean; samples?: number }) => b.lab.color.setPost(p),
          colorHud: () => Object.fromEntries(colorRows(b).map((r) => [r.k, r.value])),
          qualityInfo: () => b.lab.quality.info(),
          forestInfo: () => ({ ...b.lab.forest.info(), texturesReady: b.lab.forest.built && b.lab.forest.texturesReady(), state: b.lab.residency.state("forest"), active: b.lab.activeArea === "forest", error: b.lab.areaErrors.forest ?? null }),
          // per terrain chunk: the LOD mesh rendered this frame, or "culled"
          forestLods: () => {
            const active = new Set(b.scene.getActiveMeshes().data.slice(0, b.scene.getActiveMeshes().length));
            return b.lab.forest.meshes.map((m) => {
              const levels = m.getLODLevels().map((l) => l.mesh).filter((x): x is NonNullable<typeof x> => !!x);
              const shown = [m, ...levels].find((x) => active.has(x));
              return shown ? (active.has(m) ? (m.getLOD(b.scene.activeCamera!) ?? m).name : shown.name) : "culled";
            });
          },
          forestVegDebug: () =>
            (b.lab.forest.vegetation?.meshes ?? []).filter((m) => m.thinInstanceCount > 0).map((m) => {
              const st = (m as unknown as { _thinInstanceDataStorage: { instancesCount: number; matrixData: Float32Array | null; matrixBufferSize: number } })._thinInstanceDataStorage;
              return { name: m.name, count: m.thinInstanceCount, stored: st.instancesCount, data: st.matrixData?.length ?? 0, bufSize: st.matrixBufferSize, first: st.matrixData ? [st.matrixData[12], st.matrixData[13], st.matrixData[14]] : null, visible: m.isVisible, enabled: m.isEnabled() };
            }),
          forestHeight: (x: number, z: number) => b.lab.forest.query?.heightAt(x, z) ?? null,
          showcaseInfo: () => ({ ...b.lab.showcase.info(), state: b.lab.residency.state("showcase"), active: b.lab.activeArea === "showcase", error: b.lab.areaErrors.showcase ?? null, ready: b.lab.showcase.built && b.lab.showcase.texturesReady() }),
          selfTest: (mode: SelfTestMode) => runSelfTest(mode),
          selfTestLast: () => lastSelfTest(),
          selfTestProgress: () => selfTest?.progress ?? "",
          setTier: (t: "low" | "medium" | "high") => b.lab.quality.apply(t),
          residency: () => b.lab.residency.info(),
          qualityHud: () => Object.fromEntries(qualityRows(b).map((r) => [r.k, r.value])),
          caps: () => { const c = b.engine.getCaps(); return { astc: !!c.astc, bptc: !!c.bptc, etc2: !!c.etc2, s3tc: !!c.s3tc, etc1: !!c.etc1, pvrtc: !!c.pvrtc }; },
          readPixelsAt: (x: number, y: number, w: number, h: number) => b.engine.readPixels(x, y, w, h).then((d) => Array.from(d as Uint8Array)),
          perPreset: () => perPreset.snapshot(),
          camera: () => ({ alpha: b.scene.activeCamera ? (b.scene.activeCamera as unknown as { alpha: number }).alpha : null, radius: b.scene.activeCamera ? (b.scene.activeCamera as unknown as { radius: number }).radius : null }),
          activeMeshNames: () => b.scene.getActiveMeshes().data.slice(0, b.scene.getActiveMeshes().length).map((m) => m.name),
          forestGoto: (x: number, z: number) => b.lab.forestGoto(x, z),
          /** visible triangles by mesh family (active meshes × thin instances) — Stage 2-R1 budget work */
          activeTriBreakdown: () => {
            const out: Record<string, number> = {};
            const act = b.scene.getActiveMeshes();
            for (let k = 0; k < act.length; k++) {
              const m = act.data[k];
              if (!m) continue;
              const parts = m.name.split(":");
              const fam = parts[0] === "forest" ? `${parts[1]}${parts[1] === "tree" ? ":" + (parts[4] ?? "") : ""}` : parts[0]!;
              const inst = (m as unknown as { thinInstanceCount?: number }).thinInstanceCount || 1;
              out[fam] = (out[fam] ?? 0) + Math.round((m.getTotalIndices() * inst) / 3);
            }
            return out;
          },
          textureRecords: () => b.lab.cache.records().map((r) => ({ url: r.requestUrl.split("/").pop(), shared: r.sharedGpu, bytes: r.gpuBytes, loaded: r.loaded })),
          waterAt: (x: number, z: number) => b.lab.forest.water?.query.waterAt(x, z) ?? null,
          bridgeDeckAt: (x: number, z: number) => b.lab.forest.structures?.deckHeightAt(x, z) ?? null,
          windFreeze: (t: number | null) => {
            WindPlugin.frozen = t;
            return WindPlugin.frozen;
          },
          /** art screenshots: absolute ArcRotate pose (target y relative to the terrain when rel=true) */
          cameraSet: (x: number, y: number, z: number, alpha: number, beta: number, radius: number, rel = true) => {
            const c = b.scene.activeCamera as unknown as { setTarget(v: unknown): void; alpha: number; beta: number; radius: number; inertialAlphaOffset: number; inertialBetaOffset: number; inertialRadiusOffset: number };
            const gy = rel ? (b.lab.forest.query?.heightAt(x, z) ?? 0) : 0;
            c.inertialAlphaOffset = c.inertialBetaOffset = c.inertialRadiusOffset = 0;
            c.setTarget(new (b.lab.constructor as unknown as { V: new (x: number, y: number, z: number) => unknown }).V(x, gy + y, z));
            c.alpha = alpha;
            c.beta = beta;
            c.radius = radius;
            return gy + y;
          },
          minimapVisible: () => mini.style.display !== "none",
          /** art screenshots without the exploration overlay */
          hideMinimap: (h: boolean) => {
            miniHiddenForShots = h;
            mini.style.display = h ? "none" : mini.style.display;
            return h;
          },
          cameraInStructure: () => {
            const p = b.scene.activeCamera!.globalPosition;
            return b.lab.forest.structures?.blocks(p.x, p.y, p.z, 0) ?? false;
          },
          cameraClearance: () => {
            const c = b.scene.activeCamera!;
            const p = c.globalPosition;
            const q = b.lab.forest.query;
            return q ? p.y - q.heightAt(Math.max(-74.9, Math.min(74.9, p.x)), Math.max(-74.9, Math.min(74.9, p.z))) : null;
          },
          rotateCamera: (dAlpha: number) => {
            const c = b.scene.activeCamera as unknown as { alpha: number };
            c.alpha += dAlpha;
            return c.alpha;
          },
          sceneCounts: () => ({ materials: b.scene.materials.length, textures: b.scene.textures.length, meshes: b.scene.meshes.length, engineTextures: b.engine.getLoadedTexturesCache().length }),
          envState: () => ({ envTexture: b.scene.environmentTexture?.name ?? null, envIntensity: b.scene.environmentIntensity, iblRotationY: b.lab.env?.ibl.rotationY ?? null, bgRotationY: b.lab.env?.background.rotationY ?? null, bgLevel: b.lab.env?.background.level ?? null, sunDir: b.scene.lights.find((l) => l.name === "sun") ? (() => { const d = (b.scene.lights.find((l) => l.name === "sun") as unknown as { direction: { x: number; y: number; z: number } }).direction; return [d.x, d.y, d.z]; })() : null }),
          gltfCompat: () => b.lab.gltfCompat(),
          sun: (on: boolean) => b.lab.setSunEnabled(on),
          lookAt: (x: number, y: number, z: number, radius: number, alpha: number, beta: number) => {
            const c = b.scene.activeCamera as unknown as { setTarget(v: unknown): void; alpha: number; beta: number; radius: number };
            c.setTarget(new (b.lab.constructor as unknown as { V: new (x: number, y: number, z: number) => unknown }).V(x, y, z));
            c.alpha = alpha;
            c.beta = beta;
            c.radius = radius;
          },
          /** screen-space centre (0..1) and approx radius of a mesh's bounding sphere */
          project: (meshName: string) => b.lab.project(meshName),
          projectPoint: (x: number, y: number, z: number) => b.lab.projectPoint(x, y, z),
        };
        w.__BTA__.test = {
          loseContext: (ms?: number) => b.simulateContextLoss("automation", ms),
          background: (h) => b.setBackground(h, "test-hook"),
          bootAgain: () => bootEngine(canvas, perf, tel) === b,
          health: () => b.health(),
          resetPerf: () => perf.resetSampling(),
        };
      }
      render();
    })
    .catch((e: unknown) => {
      if (w.__BTA__) w.__BTA__.bootError = String(e);
      tel.log.record("error", `engine boot failed: ${String(e)}`);
    });
}
