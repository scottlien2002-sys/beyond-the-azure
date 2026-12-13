/**
 * Stage 1.6 — in-game one-click self-test. Runs on the device itself (iPhone Safari included) and
 * collects the numbers the user would otherwise copy by hand: FPS / 1% Low per quality tier,
 * draw calls, GPU-memory estimate, switching stress (quality, shadows, materials, background,
 * resize events), Context Lost recovery, camera tour and resource growth. The result is shown on
 * screen, copyable as text / JSON and stored on this browser.
 *
 * Measurement notes (written into the report):
 *  - FPS comes from real frame intervals of the running render loop (engine onEndFrame).
 *  - "1% Low" = FPS at the 99th percentile frame time of the sample window.
 *  - GPU memory is the engine-side estimate (WebGL cannot report real usage).
 *  - A resize event does not rotate the device: real rotation stays a manual check.
 */
import type { QualityTier } from "../lighting/qualityTiers.ts";
import type { ShadowConfig } from "../lighting/shadowConfig.ts";

export interface FrameSample {
  label: string;
  seconds: number;
  frames: number;
  avgFps: number;
  onePercentLowFps: number;
  maxFrameMs: number;
  drawCalls: number;
  activeMeshes: number;
  /** visible triangles (engine counter, thin instances included); absent in Stage 1.6 reports */
  triangles?: number;
  gpuMB: number;
  renderSize: string;
  /** area-specific detail (e.g. visible trees / LOD distribution in the forest) */
  extra?: string;
}

export interface SelfTestStep {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  ms: number;
}

export interface SelfTestResult {
  version: string;
  mode: SelfTestMode;
  startedAt: string;
  durationSec: number;
  device: { userAgent: string; dpr: number; screen: string; gpu: string };
  samples: FrameSample[];
  steps: SelfTestStep[];
  totals: { jsErrors: number; rejections: number; nonFinite: number; naturalLost: number; testLost: number; testRecovered: number; unrecovered: number };
  lifecycle: { engineInits: number; sceneInits: number; renderLoops: number };
  memory: { startMB: number; endMB: number; peakMB: number; textureEntriesStart: number; textureEntriesEnd: number };
  verdict: { ok: boolean; failed: string[]; note: string };
  /** Stage 4.10-HF1: where the numbers were taken (this tool measures the Rendering Lab camera tours, not the game) */
  context?: SelfTestContext;
  /** every FPS segment met the budget — reported apart from the engineering verdict */
  performanceOk?: boolean;
  /** performance against the iPhone budget (avg ≥ 45 FPS, 1% Low ≥ 30) — only meaningful on the device */
  performance: { tier: string; avgFps: number; onePercentLowFps: number; ok: boolean }[];
}

export const FPS_BUDGET = { avgMin: 45, onePercentLowMin: 30 } as const;

export type SelfTestMode = "quick" | "full" | "long" | "forest" | "forestLong" | "world" | "worldLong";

export interface AreaPlan {
  /** zone the self-test starts from / returns to ("showcase" or a forest viewpoint) */
  homeZone: string;
  /** optional per-region FPS route (Stage 2 forest) */
  route?: { id: string; label: string }[];
  /** camera tour for this area (defaults to the showcase tour) */
  tourAt?: (t: number) => { alpha: number; beta: number; radius: number; target: [number, number, number] };
}

export interface SelfTestContext {
  sceneMode: string;
  mapId: string;
  characterLoaded: boolean;
  controllerActive: boolean;
  capeSimulationActive: boolean;
  qualityTier: string;
  build: string;
}

export interface SelfTestHost {
  version: string;
  /** Stage 4.10-HF1 */
  context?(): SelfTestContext;
  gpu(): string;
  zone(id: string): void;
  /** which area the run targets; forest modes use the Stage 2 map with a per-region route */
  areaPlan(mode: SelfTestMode): AreaPlan;
  areaReady(): boolean;
  extra?: () => string;
  busy(): boolean;
  setTier(t: QualityTier): Promise<unknown>;
  tier(): QualityTier;
  setShadow(p: Partial<ShadowConfig>): Promise<unknown>;
  shadowConfig(): ShadowConfig;
  setTextureMode(m: "ktx2" | "original"): Promise<unknown>;
  setBackground(hidden: boolean): void;
  resizeEvent(): void;
  loseContext(ms: number): boolean;
  totals(): SelfTestResult["totals"];
  lifecycle(): SelfTestResult["lifecycle"];
  gpuBytes(): number;
  textureEntries(): number;
  counters(): { drawCalls: number; activeMeshes: number; triangles: number };
  renderSize(): string;
  camera(p: { alpha: number; beta: number; radius: number; target: [number, number, number] }): void;
  tourAt(t: number): { alpha: number; beta: number; radius: number; target: [number, number, number] };
  onFrame(cb: (now: number) => void): () => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const SELF_TEST_PLAN = {
  quick: { settleSec: 1.5, sampleSec: 5, tourSec: 10, switches: 6, contextLoss: 3, longMin: 0 },
  full: { settleSec: 2.5, sampleSec: 12, tourSec: 30, switches: 20, contextLoss: 10, longMin: 0 },
  long: { settleSec: 2.5, sampleSec: 12, tourSec: 30, switches: 20, contextLoss: 10, longMin: 10 },
  /** Stage 2 forest route, ~5 min on device */
  forest: { settleSec: 2, sampleSec: 10, tourSec: 20, switches: 6, contextLoss: 3, longMin: 0 },
  /** Stage 2 forest route + 10 min long run over the route, ~15 min on device */
  forestLong: { settleSec: 2.5, sampleSec: 12, tourSec: 30, switches: 10, contextLoss: 5, longMin: 10 },
  /** Stage 3 full-world route (forest entrance → dense forest → road → stream → bridge → mill → castle view → high load), ~5 min */
  world: { settleSec: 2, sampleSec: 9, tourSec: 20, switches: 6, contextLoss: 3, longMin: 0 },
  /** Stage 3 full-world route + 10 min long run, ~15 min */
  worldLong: { settleSec: 2.5, sampleSec: 12, tourSec: 30, switches: 10, contextLoss: 5, longMin: 10 },
} as const;

export class SelfTest {
  running = false;
  progress = "";
  last: SelfTestResult | null = null;
  private cancelled = false;

  constructor(private readonly h: SelfTestHost) {}

  cancel(): void {
    this.cancelled = true;
  }

  private async until(cond: () => boolean, timeoutMs: number): Promise<boolean> {
    const t0 = performance.now();
    while (!cond()) {
      if (performance.now() - t0 > timeoutMs || this.cancelled) return false;
      await sleep(50);
    }
    return true;
  }

  private async settle(sec: number): Promise<void> {
    await this.until(() => !this.h.busy(), 60_000);
    await sleep(sec * 1000);
  }

  /** Frame-interval sampling of the live render loop. */
  async sample(label: string, sec: number, during?: (t: number) => void): Promise<FrameSample> {
    const dts: number[] = [];
    let prev: number | null = null;
    const t0 = performance.now();
    let draws = 0, meshes = 0, tris = 0, n = 0, peak = 0;
    const off = this.h.onFrame((now) => {
      if (prev !== null) dts.push(now - prev);
      prev = now;
      if (during) during(Math.min(1, (now - t0) / (sec * 1000)));
      const c = this.h.counters();
      draws = Math.max(draws, c.drawCalls);
      meshes = Math.max(meshes, c.activeMeshes);
      tris = Math.max(tris, c.triangles);
      n++;
    });
    await sleep(sec * 1000);
    off();
    peak = this.h.gpuBytes();
    const sorted = [...dts].sort((a, b) => a - b);
    const total = dts.reduce((a, b) => a + b, 0);
    const p99 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]! : 0;
    return {
      label,
      seconds: total / 1000,
      frames: dts.length,
      avgFps: total > 0 ? (dts.length * 1000) / total : 0,
      onePercentLowFps: p99 > 0 ? 1000 / p99 : 0,
      maxFrameMs: sorted.at(-1) ?? 0,
      drawCalls: draws,
      activeMeshes: meshes,
      triangles: tris,
      gpuMB: peak / 1048576,
      renderSize: this.h.renderSize(),
      ...(this.h.extra ? { extra: this.h.extra() } : {}),
    };
  }

  async run(mode: SelfTestMode = "full", onProgress?: (s: string) => void): Promise<SelfTestResult> {
    if (this.running) throw new Error("self-test already running");
    this.running = true;
    this.cancelled = false;
    const plan = SELF_TEST_PLAN[mode];
    const area = this.h.areaPlan(mode);
    const home = area.homeZone;
    const t0 = performance.now();
    const say = (s: string) => {
      this.progress = s;
      onProgress?.(s);
    };
    const steps: SelfTestStep[] = [];
    const samples: FrameSample[] = [];
    const step = async (id: string, label: string, fn: () => Promise<{ ok: boolean; detail: string }>) => {
      if (this.cancelled) return;
      say(`${label}…`);
      const s0 = performance.now();
      try {
        const r = await fn();
        steps.push({ id, label, ok: r.ok, detail: r.detail, ms: performance.now() - s0 });
      } catch (e) {
        steps.push({ id, label, ok: false, detail: `例外：${String(e)}`, ms: performance.now() - s0 });
      }
    };
    const totals0 = this.h.totals();
    let peak = 0;
    const startTier = this.h.tier();
    const startShadow = this.h.shadowConfig();
    let startMB = 0, texStart = 0;
    try {
      await step("prep", area.route ? "進入正式地圖並預熱" : "進入展示區並預熱", async () => {
        this.h.zone(home);
        const ok = await this.until(() => this.h.areaReady() && !this.h.busy(), 120_000);
        await this.settle(plan.settleSec);
        startMB = this.h.gpuBytes() / 1048576;
        texStart = this.h.textureEntries();
        return { ok, detail: `GPU（估算）${startMB.toFixed(1)} MB；貼圖 ${texStart}` };
      });

      // Stage 2: per-region route (dense / open forest, clearing, hills, road, rocks, far views)
      for (const v of area.route ?? []) {
        if (this.cancelled) break;
        await step(`route-${v.id}`, `區域 FPS：${v.label}`, async () => {
          this.h.zone(v.id);
          await this.until(() => this.h.areaReady() && !this.h.busy(), 60_000);
          await this.settle(plan.settleSec);
          const s = await this.sample(`route:${v.id}`, Math.max(4, plan.sampleSec * 0.6));
          samples.push(s);
          peak = Math.max(peak, s.gpuMB);
          return { ok: s.frames >= 5, detail: `${s.avgFps.toFixed(1)} FPS／1% Low ${s.onePercentLowFps.toFixed(1)}／${s.drawCalls} DC／${Math.round((s.triangles ?? 0) / 1000)}k 三角形${s.extra ? "／" + s.extra : ""}` };
        });
      }
      if (area.route) this.h.zone(home);
      for (const t of ["medium", "low", "high", "medium"] as QualityTier[]) {
        await step(`fps-${t}-${samples.length}`, `FPS 取樣（${t}）`, async () => {
          await this.h.setTier(t);
          await this.settle(plan.settleSec);
          const s = await this.sample(`tier:${t}`, plan.sampleSec);
          samples.push(s);
          peak = Math.max(peak, s.gpuMB);
          // engineering check: sampling worked; the FPS budget is judged separately (performance)
          return { ok: s.frames >= 5, detail: `${s.avgFps.toFixed(1)} FPS／1% Low ${s.onePercentLowFps.toFixed(1)}／最長 ${s.maxFrameMs.toFixed(0)} ms／${s.drawCalls} draw calls／${s.renderSize}／GPU ${s.gpuMB.toFixed(1)} MB` };
        });
      }

      await step("tour", area.route ? "鏡頭巡航（森林 360° 環繞＋推拉）" : "鏡頭巡航（旋轉＋推拉）", async () => {
        const s = await this.sample("tour:medium", plan.tourSec, (k) => this.h.camera((area.tourAt ?? this.h.tourAt)(k)));
        samples.push(s);
        this.h.zone(home);
        return { ok: s.frames >= 5, detail: `${s.avgFps.toFixed(1)} FPS／1% Low ${s.onePercentLowFps.toFixed(1)}／最長 ${s.maxFrameMs.toFixed(0)} ms` };
      });

      const cycle = async (id: string, label: string, n: number, fn: (i: number) => Promise<unknown> | void) => {
        await step(id, `${label} ×${n}`, async () => {
          const e0 = this.h.totals();
          const times: number[] = [];
          for (let i = 0; i < n && !this.cancelled; i++) {
            const s0 = performance.now();
            await fn(i);
            await this.until(() => !this.h.busy(), 60_000);
            times.push(performance.now() - s0);
            say(`${label} ${i + 1}/${n}`);
          }
          const e1 = this.h.totals();
          const errs = e1.jsErrors - e0.jsErrors + e1.rejections - e0.rejections + e1.nonFinite - e0.nonFinite;
          return { ok: errs === 0 && times.length === n, detail: `最長 ${Math.max(...times).toFixed(0)} ms／平均 ${(times.reduce((a, b) => a + b, 0) / Math.max(1, times.length)).toFixed(0)} ms；新增錯誤 ${errs}` };
        });
      };
      const tiers: QualityTier[] = ["low", "high", "medium"];
      await cycle("sw-quality", "畫質切換", plan.switches, (i) => this.h.setTier(tiers[i % 3]!));
      const shadows: Partial<ShadowConfig>[] = [{ technique: "csm", cascades: 2, csmFilter: "pcf" }, { technique: "pcss" }, { technique: "pcf" }];
      await cycle("sw-shadow", "陰影切換", plan.switches, (i) => this.h.setShadow(shadows[i % 3]!));
      await cycle("sw-material", "材質切換（KTX2↔原始 JPG）", plan.switches, (i) => this.h.setTextureMode(i % 2 ? "ktx2" : "original"));
      if (this.h.shadowConfig().technique !== startShadow.technique) await this.h.setShadow(startShadow);
      await cycle("sw-background", "背景／前景切換", plan.switches, async () => {
        this.h.setBackground(true);
        await sleep(150);
        this.h.setBackground(false);
        await sleep(150);
      });
      await cycle("sw-resize", "Resize 事件（模擬旋轉路徑）", plan.switches, async () => {
        this.h.resizeEvent();
        await sleep(120);
      });
      await step("ctx", `Context Lost 恢復 ×${plan.contextLoss}`, async () => {
        const r0 = this.h.totals().testRecovered;
        for (let i = 0; i < plan.contextLoss && !this.cancelled; i++) {
          const before = this.h.totals().testRecovered;
          if (!this.h.loseContext(600)) return { ok: false, detail: "無法觸發（WEBGL_lose_context 不可用）" };
          await this.until(() => this.h.totals().testRecovered > before, 20_000);
          await this.until(() => !this.h.busy() && this.h.areaReady(), 60_000);
          await sleep(300);
          say(`Context Lost ${i + 1}/${plan.contextLoss}`);
        }
        const rec = this.h.totals().testRecovered - r0;
        return { ok: rec === plan.contextLoss && this.h.totals().unrecovered === totals0.unrecovered, detail: `恢復 ${rec}/${plan.contextLoss}；未恢復 ${this.h.totals().unrecovered - totals0.unrecovered}` };
      });

      if (plan.longMin > 0) {
        await step("long", `長時間執行 ${plan.longMin} 分鐘（巡航）`, async () => {
          const segs: FrameSample[] = [];
          const end = performance.now() + plan.longMin * 60_000;
          let k = 0;
          while (performance.now() < end && !this.cancelled) {
            const r = area.route;
            if (r?.length) {
              this.h.zone(r[k % r.length]!.id);
              await this.until(() => this.h.areaReady() && !this.h.busy(), 30_000);
            }
            const s = await this.sample(`long:${segs.length}`, 30, r?.length ? undefined : (t) => this.h.camera(this.h.tourAt((k + t) / 4)));
            k++;
            segs.push(s);
            samples.push(s);
            peak = Math.max(peak, s.gpuMB);
            say(`長時間執行 ${Math.round((plan.longMin * 60_000 - (end - performance.now())) / 1000)} / ${plan.longMin * 60} 秒`);
          }
          const first = segs[0]!, lastS = segs.at(-1)!;
          return { ok: segs.length > 0 && lastS.gpuMB <= first.gpuMB + 1, detail: `首段 ${first.avgFps.toFixed(1)} FPS → 末段 ${lastS.avgFps.toFixed(1)} FPS；GPU ${first.gpuMB.toFixed(1)} → ${lastS.gpuMB.toFixed(1)} MB` };
        });
        this.h.zone(home);
      }

      await step("restore", "恢復初始設定並檢查資源", async () => {
        await this.h.setTier(startTier);
        await this.h.setTextureMode("ktx2");
        this.h.zone(home);
        await this.settle(plan.settleSec);
        const endMB = this.h.gpuBytes() / 1048576;
        const tex = this.h.textureEntries();
        return { ok: Math.abs(endMB - startMB) < 0.5 && tex === texStart, detail: `GPU ${startMB.toFixed(1)} → ${endMB.toFixed(1)} MB；貼圖 ${texStart} → ${tex}` };
      });
    } finally {
      this.running = false;
    }
    const tot = this.h.totals();
    const life = this.h.lifecycle();
    const endMB = this.h.gpuBytes() / 1048576;
    const failed = steps.filter((s) => !s.ok).map((s) => s.id);
    if (tot.jsErrors > totals0.jsErrors || tot.rejections > totals0.rejections || tot.nonFinite > totals0.nonFinite) failed.push("errors");
    if (tot.naturalLost > totals0.naturalLost) failed.push("naturalContextLost");
    if (life.engineInits !== 1 || life.sceneInits !== 1 || life.renderLoops !== 1) failed.push("lifecycle");
    if (this.cancelled) failed.push("cancelled");
    const perfRows = samples
      .filter((x) => x.label.startsWith("tier:") || x.label.startsWith("tour:") || x.label.startsWith("route:"))
      .map((x) => ({ tier: x.label, avgFps: x.avgFps, onePercentLowFps: x.onePercentLowFps, ok: x.avgFps >= FPS_BUDGET.avgMin && x.onePercentLowFps >= FPS_BUDGET.onePercentLowMin }));
    const performanceOk = perfRows.length > 0 && perfRows.every((p) => p.ok);
    const ctx = this.h.context?.();
    const result: SelfTestResult = {
      version: this.h.version,
      mode,
      startedAt: new Date(Date.now() - (performance.now() - t0)).toISOString(),
      durationSec: (performance.now() - t0) / 1000,
      device: { userAgent: navigator.userAgent, dpr: window.devicePixelRatio || 1, screen: `${screen.width}×${screen.height}`, gpu: this.h.gpu() },
      samples,
      steps,
      totals: tot,
      lifecycle: life,
      memory: { startMB, endMB, peakMB: Math.max(peak, endMB), textureEntriesStart: texStart, textureEntriesEnd: this.h.textureEntries() },
      verdict: { ok: failed.length === 0, failed, note: "工程自測（裝置上實測 FPS 與穩定性）；美術品質仍需人工目視驗收" },
      performance: perfRows,
      performanceOk,
      ...(ctx ? { context: ctx } : {}),
    };
    this.last = result;
    try {
      localStorage.setItem("bta.selftest.last", JSON.stringify(result));
    } catch {
      /* storage unavailable */
    }
    // engineering stability and performance are two results: an FPS shortfall is never reported as "all passed"
    say(`自測完成：工程穩定性 ${result.verdict.ok ? "PASS" : `${failed.length} 項未通過`}｜效能 ${performanceOk ? "達標" : "未達標"}`);
    return result;
  }
}

/** Plain-text summary for copy / share (Traditional Chinese). */
export function selfTestText(r: SelfTestResult): string {
  const L: string[] = [];
  L.push(`蒼穹之境 自測報告 ${r.version}（${r.mode}，${r.durationSec.toFixed(0)} 秒）`);
  L.push(`裝置：${r.device.userAgent}`);
  L.push(`DPR ${r.device.dpr}／螢幕 ${r.device.screen}／GPU ${r.device.gpu}`);
  const sim = /swiftshader|llvmpipe|headless/i.test(`${r.device.gpu} ${r.device.userAgent}`);
  const iphone = /iPhone/.test(r.device.userAgent);
  L.push(`資料來源：${sim ? "CI／瀏覽器模擬（SwiftShader，不代表 iPhone 效能）" : iphone ? "iPhone 實機" : "其他實體裝置（非 iPhone）"}`);
  if (r.context) {
    const c = r.context, yn = (b: boolean) => (b ? "是" : "否");
    L.push(`Scene Mode：${c.sceneMode}｜Map ID：${c.mapId}｜Build Version：${c.build}｜Quality Tier：${c.qualityTier}`);
    L.push(`Character Loaded：${yn(c.characterLoaded)}｜Character Controller Active：${yn(c.controllerActive)}｜Cape Simulation Active：${yn(c.capeSimulationActive)}`);
    if (c.sceneMode !== "Game") L.push("注意：這是 Rendering Lab 的鏡頭巡覽量測，不是正式遊戲（第三人稱探索）的效能。正式遊戲請進入遊戲後用 ⚙ →「效能量測」。");
  }
  L.push(`工程結果：${r.verdict.ok ? "PASS" : `未通過：${r.verdict.failed.join(", ")}`}`);
  if (r.performanceOk !== undefined) L.push(`效能達標：${r.performanceOk ? "是" : "否（有區段未達 FPS 預算，見下）"}`);
  L.push(`效能（預算 平均 ≥ ${FPS_BUDGET.avgMin} FPS、1% Low ≥ ${FPS_BUDGET.onePercentLowMin}）：${(r.performance ?? []).map((p) => `${p.tier} ${p.ok ? "達標" : "未達標"}`).join("／") || "—"}`);
  L.push("— FPS（裝置實測）—");
  for (const s of r.samples.filter((x) => !x.label.startsWith("long:"))) L.push(`${s.label}: ${s.avgFps.toFixed(1)} FPS／1% Low ${s.onePercentLowFps.toFixed(1)}／最長 ${s.maxFrameMs.toFixed(0)} ms／${s.drawCalls} DC／${s.triangles !== undefined ? Math.round(s.triangles / 1000) + "k" : "—"} tris／${s.renderSize}／GPU ${s.gpuMB.toFixed(1)} MB${s.extra ? "／" + s.extra : ""}`);
  const long = r.samples.filter((x) => x.label.startsWith("long:"));
  if (long.length) L.push(`長時間：${long.map((s) => s.avgFps.toFixed(0)).join(" ")} FPS（每 30 秒）`);
  L.push("— 步驟 —");
  for (const s of r.steps) L.push(`${s.ok ? "✓" : "✗"} ${s.label}：${s.detail}`);
  L.push(`錯誤 JS ${r.totals.jsErrors}／Rejection ${r.totals.rejections}／NaN ${r.totals.nonFinite}／自然 Context Lost ${r.totals.naturalLost}`);
  L.push(`Engine ${r.lifecycle.engineInits}／Scene ${r.lifecycle.sceneInits}／Render Loop ${r.lifecycle.renderLoops}`);
  L.push(`GPU（估算）${r.memory.startMB.toFixed(1)} → ${r.memory.endMB.toFixed(1)} MB（峰值 ${r.memory.peakMB.toFixed(1)}）`);
  L.push(r.verdict.note);
  return L.join("\n");
}
