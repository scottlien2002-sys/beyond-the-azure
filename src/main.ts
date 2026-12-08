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
import { HDRI_PRESETS, type HdriPresetId, type ZoneId } from "./lab/labPresets.ts";
import { mb } from "./rendering/gpuMemory.ts";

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
    return `${st.preset}${st.iblEnabled ? "" : "/IBL關"}${st.backgroundEnabled ? "" : "/背景關"}${st.textureMode === "original" ? "/原始JPG" : ""}`;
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
      lab: boot ? { state: { ...boot.lab.state }, ready: boot.lab.ready, error: boot.lab.error, env: boot.lab.envInfo(), metrics: boot.lab.metrics(), textureHud: Object.fromEntries(ktx2Rows(boot.lab.metrics(), boot.lab.state.textureMode).map((r) => [r.k, r.value])) } : null,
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
      panel.render({ preset: p.label, ibl: ls.iblEnabled, background: ls.backgroundEnabled, rotationDeg: ls.rotationDeg, normalLevel: ls.normalLevel, zone: boot.lab.zoneLabel(), iblIntensity: p.useHdri ? p.iblIntensity : 0, backgroundLevel: p.useHdri ? p.backgroundLevel : 0, ready: boot.lab.ready, error: boot.lab.error, textureMode: ls.textureMode, switching: boot.lab.switching, textureFormat: texFormatSummary(boot) });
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
    ];
    for (const p of HDRI_PRESETS) {
      for (const [key, h] of Object.entries(per)) {
        if (!key.startsWith(p.id)) continue;
        rows.push({ k: `lab.perf.${key}`, label: `穩定 ${key}`, value: `${h.avgFps.toFixed(1)} FPS / 1%L ${h.onePercentLowFps.toFixed(1)} / ${h.sampleSec.toFixed(0)} s`, warn: h.frames > 60 && (h.avgFps < B.targetFpsMin || h.onePercentLowFps < B.onePercentLowFpsMin) });
      }
    }
    return { title: "Rendering Lab（Stage 1.1）", rows };
  };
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
      if (w.__BTA__) {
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
          ktxRecords: () => b.lab.metrics().textures2,
          ktx2Setup: () => b.lab.ktx2Setup,
          reloadWithCaps: (hide: ("astc" | "bptc" | "etc2" | "s3tc" | "etc1")[], forceRGBA = false) => b.lab.reloadWithCaps(hide, forceRGBA),
          ktx2FailureTest: () => b.lab.ktx2FailureTest(),
          sharingInfo: () => b.lab.sharingInfo(),
          caps: () => { const c = b.engine.getCaps(); return { astc: !!c.astc, bptc: !!c.bptc, etc2: !!c.etc2, s3tc: !!c.s3tc, etc1: !!c.etc1, pvrtc: !!c.pvrtc }; },
          readPixelsAt: (x: number, y: number, w: number, h: number) => b.engine.readPixels(x, y, w, h).then((d) => Array.from(d as Uint8Array)),
          perPreset: () => perPreset.snapshot(),
          camera: () => ({ alpha: b.scene.activeCamera ? (b.scene.activeCamera as unknown as { alpha: number }).alpha : null, radius: b.scene.activeCamera ? (b.scene.activeCamera as unknown as { radius: number }).radius : null }),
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
