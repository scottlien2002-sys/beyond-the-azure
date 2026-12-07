import { checkWebGL2, type WebGL2Report } from "./rendering/webgl2Check.ts";
import { PerfMonitor } from "./performance/perfMonitor.ts";
import { ErrorMonitor } from "./debug/errorMonitor.ts";
import { DebugOverlay, type HudSection } from "./debug/overlay.ts";
import { PROJECT, PERFORMANCE_BUDGET as B } from "./core/config.ts";
import { BUILD } from "./core/buildInfo.ts";
import type { BootHandle } from "./core/engineBoot.ts";

type BtaWindow = Window & {
  __BTA__?: {
    build: typeof BUILD;
    webgl2: WebGL2Report;
    ready: boolean;
    bootError?: string;
    assetsLoaded?: number;
    snapshot?: () => unknown;
    test?: { loseContext: () => boolean; background: (hidden: boolean) => void };
  };
};
const w = window as BtaWindow;

const errors = new ErrorMonitor();
errors.attachWindow(window);

const report = checkWebGL2();
w.__BTA__ = { build: BUILD, webgl2: report, ready: false };
console.info(`[${PROJECT.nameEn}] ${BUILD.stage} ${BUILD.commit.slice(0, 7)} WebGL2 check`, report);

const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
errors.attachCanvas(canvas);

const yes = (b: boolean) => (b ? "支援" : "不支援");

if (!report.pass) {
  const box = document.createElement("div");
  box.style.cssText = "color:#fff;font:16px -apple-system,sans-serif;padding:24px";
  box.textContent = `此裝置不支援本遊戲所需的 WebGL2 功能。缺少：${report.missingRequired.join(", ")}`;
  document.body.replaceChildren(box);
} else {
  const perf = new PerfMonitor();
  let boot: BootHandle | null = null;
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
    .catch((e: unknown) => errors.record("error", `asset path check failed: ${String(e)}`));

  const overlay = new DebugOverlay(document, `${PROJECT.nameZh} ${PROJECT.nameEn}`, [
    { label: "測試 Context Lost", onClick: () => boot?.simulateContextLoss() },
  ]);

  const render = () => {
    const s = perf.snapshot(performance.now());
    const st = boot?.status();
    const c = s.counters;
    const jsErrors = errors.count("error") + errors.count("unhandledrejection");
    const tris = c ? Math.round(c.activeIndices / 3) : 0;
    const collapsed: HudSection = {
      title: "",
      rows: [
        ["版本", `${BUILD.stage} · ${BUILD.commit.slice(0, 7)}`],
        ["Babylon", st ? st.caps.babylonVersion : "載入中…"],
        ["WebGL2", st ? `${st.caps.webGLVersion === 2 ? "正常" : `WebGL${st.caps.webGLVersion}`}` : report.pass ? "支援" : "不支援"],
        ["FPS 目前", s.currentFps.toFixed(1), s.frames > 60 && s.currentFps < B.targetFpsMin],
        ["FPS 平均", `${s.avgFps.toFixed(1)}  1%L ${s.onePercentLowFps.toFixed(1)}`, s.frames > 60 && s.onePercentLowFps < B.onePercentLowFpsMin],
        ["Frame", `${s.lastFrameMs.toFixed(2)} ms (avg ${s.avgFrameMs.toFixed(2)}, max ${s.maxFrameMs.toFixed(1)})`],
        ["Draw Calls", c ? String(c.drawCalls) : "—", !!c && c.drawCalls > B.drawCallsMax],
        ["三角形", c ? tris.toLocaleString() : "—", tris > B.visibleTrianglesMax],
        ["Context Lost", String(errors.count("contextlost")), errors.count("contextlost") > 0],
        ["JS Error", String(jsErrors), jsErrors > 0],
      ],
    };
    const expanded: HudSection[] = [];
    if (st) {
      expanded.push(
        {
          title: "裝置",
          rows: [
            ["渲染解析度", `${st.renderWidth}×${st.renderHeight} (scale ${st.hardwareScaling.toFixed(3)})`],
            ["CSS 視窗", `${innerWidth}×${innerHeight}`],
            ["DPR", String(devicePixelRatio)],
            ["GPU", st.caps.glRenderer || "瀏覽器未提供"],
            ["GPU 廠商", st.caps.glVendor || "瀏覽器未提供"],
            ["GL", st.caps.glVersion],
          ],
        },
        {
          title: "貼圖 / 渲染目標",
          rows: [
            ["ASTC", yes(st.caps.astc)],
            ["ETC2", yes(st.caps.etc2)],
            ["S3TC/BPTC", `${yes(st.caps.s3tc)} / ${yes(st.caps.bptc)}`],
            ["KTX2", `WASM ${yes(st.caps.webAssembly)} → ${st.caps.ktx2Target}`],
            ["Float RT", yes(st.caps.floatRender)],
            ["HalfFloat RT", yes(st.caps.halfFloatRender)],
            ["MaxTexture", String(st.caps.maxTextureSize)],
            ["MSAA max", String(st.caps.maxMSAASamples)],
          ],
        },
        {
          title: "生命週期 / 錯誤",
          rows: [
            ["背景暫停", `${st.lifecycle.backgroundPauses} / 恢復 ${st.lifecycle.resumes}`],
            ["Resize", String(st.lifecycle.resizes)],
            ["Ctx 恢復", `${st.lifecycle.contextRestored} / 遺失 ${st.lifecycle.contextLost}`],
            ["NaN", String(errors.count("nan")), errors.count("nan") > 0],
            ["資產路徑", assetCount === null ? "檢查中…" : `manifest OK (${assetCount})`],
            ["執行時間", `${s.elapsedSec.toFixed(0)} s · ${perf.totalFrames} frames`],
            ["Build", BUILD.builtAt],
            ...errors.entries.slice(-3).map((e): [string, string, boolean] => ["!", `${e.kind}: ${e.message.slice(0, 48)}`, true]),
          ],
        },
        { title: "", rows: [["注意", "測試頁非正式美術；空場景 FPS ≠ 正式遊戲效能"]] },
      );
    }
    overlay.render(collapsed, expanded);
  };
  overlay.onToggle = render;
  render();
  setInterval(render, 500);

  // Babylon.js is loaded only after the compatibility check passes.
  import("./core/engineBoot.ts")
    .then(({ bootEngine }) => {
      boot = bootEngine(canvas, perf, errors);
      const b = boot;
      if (w.__BTA__) {
        w.__BTA__.ready = true;
        w.__BTA__.snapshot = () => ({ perf: perf.snapshot(performance.now()), totalFrames: perf.totalFrames, status: b.status(), errors: errors.entries });
        w.__BTA__.test = { loseContext: () => b.simulateContextLoss(), background: (h) => b.setBackground(h) };
      }
    })
    .catch((e: unknown) => {
      if (w.__BTA__) w.__BTA__.bootError = String(e);
      errors.record("error", `engine boot failed: ${String(e)}`);
    });
}
