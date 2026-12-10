/**
 * Stage 1.5 — quality tiers + resource management: browser tests + renders.
 * Evidence: 瀏覽器模擬測試 + 實際渲染證據 (SwiftShader, DPR 2, 640×296 landscape viewport).
 * NOT iPhone: FPS here is a software rasteriser and only compares tiers relative to each other.
 * Usage: tsx scripts/e2e-quality.ts [outJson] [outDir]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { Suite, startServer, openLab, lab, ev, settle, shot, regionStats, sheet, loseAndRestore, hudValues, reportJson, snap, sleep, MB, BASE } from "./lib/e2eKit.ts";
import { QUALITY_TIERS, hardwareScaling } from "../src/lighting/qualityTiers.ts";
import { GROUND_ZONES } from "../src/lab/groundLayout.ts";

const out = process.argv[2] ?? "reports/stage1-5-quality-e2e.json";
const outDir = process.argv[3] ?? "reports/stage1-5";
const shotDir = `${outDir}/screens`;
const TOTAL = 15;
// SwiftShader renders PBR at ~1 FPS at iPhone-like 1688×780; a smaller viewport keeps the same
// tier logic (DPR 2 > low cap 1.5) testable within CI time. Resolution numbers scale accordingly.
const DPR = 2;
const W = 640, H = 296;
const S = new Suite();
const server = startServer();
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), evidence: "瀏覽器模擬測試 + 實際渲染證據（SwiftShader，DPR 2，640×296 橫向）；非 iPhone、非美術驗收；FPS 僅供各等級相對比較" };
let exit = 1;
/* eslint-disable @typescript-eslint/no-explicit-any */
const TIERS = ["low", "medium", "high"] as const;

try {
  mkdirSync(shotDir, { recursive: true });
  const { browser, page, consoleErrors, pageErrors } = await openLab(BASE, { dpr: DPR, viewport: { width: W, height: H } });
  const zone = async (z: string) => {
    await lab(page, `zone('${z}')`);
    for (let i = 0; i < 900; i++) {
      const g = await lab(page, "groundInfo()");
      if (g.error) throw new Error(g.error);
      if (!GROUND_ZONES.some((x) => x.id === z) || (g.ready && !g.building)) break;
      await sleep(100);
    }
    await settle(page);
  };
  const tier = async (t: string) => {
    await ev(page, `window.__BTA__.lab.setTier('${t}')`);
    await settle(page);
  };
  const q = () => lab(page, "qualityInfo()");
  const counts = async () => ({ mem: await lab(page, "memory()"), scene: await lab(page, "sceneCounts()"), cache: (await lab(page, "metrics()")).cache, color: await lab(page, "colorInfo()"), shadow: await lab(page, "shadowInfo()") });
  const fpsFor = async (sec: number) => {
    const f0 = (await snap(page)).perf.totalFrames, t0 = Date.now();
    await sleep(sec * 1000);
    const s = await snap(page);
    return { fps: ((s.perf.totalFrames - f0) * 1000) / (Date.now() - t0), drawCalls: s.status.counters.drawCalls, activeMeshes: s.status.counters.activeMeshes };
  };
  await ev(page, "window.__BTA__.lab.sunPreset('afternoon')");

  // ---------- Q01 default ----------
  await S.guard("Q01", "預設中畫質＝既有已驗收配置（DPR 上限 2、PCF 1024、各向異性 4、無後處理管線）", async () => {
    const i = await q();
    const c = await lab(page, "colorInfo()");
    const sh = await lab(page, "shadowInfo()");
    const ok = i.tier === "medium" && Math.abs(i.hardwareScaling - 0.5) < 1e-6 && Math.abs(i.renderWidth - W * 2) <= 1 && sh.config.technique === "pcf" && sh.config.mapSize === 1024 && i.appliedAnisotropy.join() === "4" && !c.pipelineActive;
    S.check("Q01", "預設中畫質＝既有已驗收配置（DPR 上限 2、PCF 1024、各向異性 4、無後處理管線）", ok, `${i.tier} scaling ${i.hardwareScaling} ${i.renderWidth}×${i.renderHeight} ${sh.label} aniso ${i.appliedAnisotropy} pipeline ${c.pipelineActive}`);
  });

  // ---------- Q02–Q04 each tier applies all its parts ----------
  const perTier: Record<string, any> = {};
  await zone("gField");
  const base = await counts();
  for (const [id, t] of TIERS.map((x, i) => [`Q0${i + 2}`, x] as const)) {
    await S.guard(id, `${QUALITY_TIERS[t].label}：解析度、陰影、貼圖濾波、後處理全部生效`, async () => {
      await tier(t);
      const i = await q();
      const c = await lab(page, "colorInfo()");
      const sh = await lab(page, "shadowInfo()");
      const p = QUALITY_TIERS[t];
      const expScale = hardwareScaling(DPR, t);
      const shadowOk = sh.config.technique === p.shadow.technique && sh.config.mapSize === p.shadow.mapSize && sh.config.distance === p.shadow.distance && (p.shadow.technique !== "csm" || (sh.config.cascades === p.shadow.cascades && sh.mapCount === p.shadow.cascades));
      // bloom only exists when the active grade has bloom; the pipeline must also carry the tier's MSAA samples
      const postOk = p.bloom ? (c.bloom === null || (c.pipelineActive && c.samples === p.aa.pipelineSamples)) : !c.pipelineActive;
      const ok = Math.abs(i.hardwareScaling - expScale) < 1e-6 && Math.abs(i.renderWidth - W / expScale) <= 1 && i.appliedAnisotropy.join() === String(p.anisotropy) && shadowOk && postOk;
      perTier[t] = { scaling: i.hardwareScaling, render: `${i.renderWidth}×${i.renderHeight}`, shadow: sh.label, maps: sh.mapCount, aniso: i.appliedAnisotropy, pipeline: c.pipelineActive, samples: c.samples, bloom: c.bloom, fbMB: MB(i.framebufferEstimateBytes), switchMs: i.lastSwitchMs };
      await sleep(1500);
      const perf = await fpsFor(10);
      Object.assign(perTier[t], perf);
      perTier[t].png = await shot(page, `${shotDir}/tier_${t}_gField.png`);
      S.check(id, `${QUALITY_TIERS[t].label}：解析度、陰影、貼圖濾波、後處理全部生效`, ok, `${i.renderWidth}×${i.renderHeight}（scaling ${i.hardwareScaling.toFixed(3)}）／${sh.label} ×${sh.mapCount} ${sh.config.distance} m／aniso ${i.appliedAnisotropy}／管線 ${c.pipelineActive ? `開 samples ${c.samples} bloom ${c.bloom ? "開" : "關"}` : "關"}／切換 ${i.lastSwitchMs?.toFixed(0)} ms／SwiftShader ${perTier[t].fps.toFixed(2)} FPS（非 iPhone）、${perTier[t].drawCalls} draw calls`, "render-evidence");
    });
  }

  // ---------- Q05 render differences between tiers ----------
  await S.guard("Q05", "三等級實際渲染：有可見差異但構圖與色調一致（無破圖、無全黑／全白）", async () => {
    const lo = perTier.low?.png, me = perTier.medium?.png, hi = perTier.high?.png;
    if (!lo || !me || !hi) throw new Error(`missing tier render: ${TIERS.filter((t) => !perTier[t]?.png).join(",")}`);
    const sLo = await regionStats(page, lo, [0, 0, 1, 1], me);
    const sHi = await regionStats(page, hi, [0, 0, 1, 1], me);
    const sMe = await regionStats(page, me, [0, 0, 1, 1]);
    writeFileSync(`${shotDir}/cmp_tiers_gField.png`, await sheet(page, TIERS.map((t) => ({ png: perTier[t].png, caption: `${QUALITY_TIERS[t].label} ${perTier[t].render}` })), "Stage 1.5 畫質等級（gField，同一鏡頭，SwiftShader）", 3));
    const ok = sMe.mean > 30 && sMe.mean < 220 && sLo.diff! > 0.05 && sHi.diff! > 0.05 && sLo.diff! < 25 && sHi.diff! < 25;
    S.check("Q05", "三等級實際渲染：有可見差異但構圖與色調一致（無破圖、無全黑／全白）", ok, `中 mean ${sMe.mean.toFixed(1)} hf ${sMe.hf.toFixed(2)}；低 vs 中 mean|Δ| ${sLo.diff!.toFixed(2)} hf ${sLo.hf.toFixed(2)}；高 vs 中 mean|Δ| ${sHi.diff!.toFixed(2)} hf ${sHi.hf.toFixed(2)}`, "render-evidence");
  });
  for (const t of TIERS) if (perTier[t]) delete perTier[t].png;
  result.perTier = perTier;

  // ---------- Q06 tier switch ×20 ----------
  await S.guard("Q06", "畫質切換 20 次：無錯誤、無資源增長（RT／管線／Shadow Generator 成對釋放）", async () => {
    await tier("medium");
    const a = await counts();
    const ms: number[] = [];
    for (let k = 0; k < 20; k++) {
      await tier(TIERS[k % 3]!);
      ms.push((await q()).lastSwitchMs);
    }
    await tier("medium");
    const b = await counts();
    const pipeBalanced = b.color.pipelineBuilds - b.color.pipelineDisposals === 0;
    const ok = b.mem.totalBytes === a.mem.totalBytes && b.scene.textures === a.scene.textures && b.scene.materials === a.scene.materials && pipeBalanced && b.shadow.config.technique === "pcf" && b.cache.entries === a.cache.entries;
    S.check("Q06", "畫質切換 20 次：無錯誤、無資源增長（RT／管線／Shadow Generator 成對釋放）", ok, `GPU ${MB(a.mem.totalBytes).toFixed(2)}→${MB(b.mem.totalBytes).toFixed(2)} MB；scene tex ${a.scene.textures}→${b.scene.textures}；mat ${a.scene.materials}→${b.scene.materials}；管線 建立 ${b.color.pipelineBuilds}／釋放 ${b.color.pipelineDisposals}；切換最長 ${Math.max(...ms).toFixed(0)} ms 平均 ${(ms.reduce((x, y) => x + y, 0) / ms.length).toFixed(0)} ms`);
  });

  // ---------- Q07 tier resolution survives resize / rotation ----------
  await S.guard("Q07", "旋轉／Resize 後仍保持該等級的解析度上限", async () => {
    await tier("low");
    await page.setViewportSize({ width: H, height: W });
    await settle(page);
    await page.setViewportSize({ width: W, height: H });
    await settle(page);
    const i = await q();
    const ok = Math.abs(i.hardwareScaling - hardwareScaling(DPR, "low")) < 1e-6 && Math.abs(i.renderWidth - W * 1.5) <= 1;
    await tier("medium");
    S.check("Q07", "旋轉／Resize 後仍保持該等級的解析度上限", ok, `低畫質 直→橫 後 ${i.renderWidth}×${i.renderHeight} scaling ${i.hardwareScaling.toFixed(3)}`);
  });

  // ---------- Q08 duplicate-load protection ----------
  await S.guard("Q08", "重複載入保護：連點 3 次進入地表區只建立 1 次、網格數不翻倍", async () => {
    await zone("overview");
    const r0 = (await lab(page, "residency()")).find((x: any) => x.id === "ground");
    await ev(page, "(() => { const l = window.__BTA__.lab; l.zone('gSamples'); l.zone('gBlend'); l.zone('gSamples'); })()");
    await zone("gSamples");
    const r1 = (await lab(page, "residency()")).find((x: any) => x.id === "ground");
    const g = await lab(page, "groundInfo()");
    const names: string[] = await ev(page, "window.__BTA__.lab.receivers().map((m) => m.name).filter((n) => n.startsWith('ground:'))");
    const dup = names.length - new Set(names).size;
    const ok = r1.loads - r0.loads === 1 && r1.sharedRequests - r0.sharedRequests >= 1 && dup === 0 && g.builds - r0.loads === 1;
    S.check("Q08", "重複載入保護：連點 3 次進入地表區只建立 1 次、網格數不翻倍", ok, `載入 ${r0.loads}→${r1.loads}；共用請求 +${r1.sharedRequests - r0.sharedRequests}；地表網格 ${names.length}（重複名稱 ${dup}）；GroundLab 建立 ${g.builds}`);
  });

  // ---------- Q09 shader prewarm ----------
  await S.guard("Q09", "Shader 預熱：區域顯示後的前 60 幀沒有新的 Shader 編譯", async () => {
    await zone("overview");
    await ev(page, "window.__BTA__.lab.zone('gRock')");
    for (let i = 0; i < 900; i++) {
      const r = (await lab(page, "residency()")).find((x: any) => x.id === "ground");
      if (r.state === "resident") break;
      await sleep(50);
    }
    const c0 = (await lab(page, "metrics()")).shaderCompileCount;
    await settle(page);
    const f0 = (await snap(page)).perf.totalFrames;
    for (let i = 0; i < 2400 && (await snap(page)).perf.totalFrames < f0 + 60; i++) await sleep(50);
    const c1 = (await lab(page, "metrics()")).shaderCompileCount;
    const r = (await lab(page, "residency()")).find((x: any) => x.id === "ground");
    S.check("Q09", "Shader 預熱：區域顯示後的前 60 幀沒有新的 Shader 編譯", c1 - c0 === 0 && r.prewarmTimeouts === 0, `預熱 ${r.lastPrewarmMs?.toFixed(0)} ms；顯示後新編譯 ${c1 - c0} 次；預熱逾時 ${r.prewarmTimeouts}`);
  });

  // ---------- Q10 enter/leave cycles ----------
  await S.guard("Q10", "區域駐留：進出地表區 10 次後 GPU 貼圖、材質、網格回到基準", async () => {
    await zone("overview");
    const a = await counts();
    for (let k = 0; k < 10; k++) {
      await zone(GROUND_ZONES[k % GROUND_ZONES.length]!.id);
      await zone(k % 2 ? "overview" : "sEdge");
    }
    await zone("overview");
    const b = await counts();
    const r = (await lab(page, "residency()")).find((x: any) => x.id === "ground");
    const ok = b.mem.materialTextureBytes === a.mem.materialTextureBytes && b.scene.meshes === a.scene.meshes && b.scene.materials === a.scene.materials && b.scene.textures === a.scene.textures && b.cache.entries === a.cache.entries && r.state === "unloaded" && r.loads === r.releases;
    S.check("Q10", "區域駐留：進出地表區 10 次後 GPU 貼圖、材質、網格回到基準", ok, `貼圖 ${MB(a.mem.materialTextureBytes).toFixed(1)}→${MB(b.mem.materialTextureBytes).toFixed(1)} MB；網格 ${a.scene.meshes}→${b.scene.meshes}；材質 ${a.scene.materials}→${b.scene.materials}；scene tex ${a.scene.textures}→${b.scene.textures}；快取 ${a.cache.entries}→${b.cache.entries}；載入 ${r.loads}／釋放 ${r.releases}`);
  });

  // ---------- Q11 release while loading ----------
  await S.guard("Q11", "載入中離開：載入完成後立即釋放，不殘留網格或貼圖", async () => {
    const a = await counts();
    await ev(page, "(() => { const l = window.__BTA__.lab; l.zone('gPath'); l.zone('overview'); })()");
    for (let i = 0; i < 900; i++) {
      const r = (await lab(page, "residency()")).find((x: any) => x.id === "ground");
      if (r.state !== "loading") break;
      await sleep(100);
    }
    await settle(page);
    const b = await counts();
    const r = (await lab(page, "residency()")).find((x: any) => x.id === "ground");
    const ok = r.state === "unloaded" && b.scene.meshes === a.scene.meshes && b.cache.entries === a.cache.entries && b.mem.materialTextureBytes === a.mem.materialTextureBytes;
    S.check("Q11", "載入中離開：載入完成後立即釋放，不殘留網格或貼圖", ok, `狀態 ${r.state}；網格 ${a.scene.meshes}→${b.scene.meshes}；快取 ${a.cache.entries}→${b.cache.entries}`);
  });

  // ---------- Q12 context lost at high tier ----------
  await S.guard("Q12", "高畫質（HDR 管線＋CSM）Context Lost 恢復 3 次：畫面一致", async () => {
    await zone("gField");
    await tier("high");
    const a = await shot(page);
    const d: number[] = [];
    for (let k = 0; k < 3; k++) {
      await loseAndRestore(page);
      for (let i = 0; i < 300; i++) {
        const recs: any[] = await lab(page, "ktxRecords()");
        if (recs.every((r) => r.loaded)) break;
        await sleep(100);
      }
      await settle(page);
      d.push((await regionStats(page, await shot(page), [0, 0, 1, 1], a)).diff!);
    }
    const i = await q();
    await tier("medium");
    S.check("Q12", "高畫質（HDR 管線＋CSM）Context Lost 恢復 3 次：畫面一致", d.every((x) => x < 1.5) && i.tier === "high" && (await snap(page)).totals.naturalLost === 0, `mean|Δ| ${d.map((x) => x.toFixed(3)).join("/")}`, "render-evidence");
  });

  // ---------- Q13 HUD ----------
  await S.guard("Q13", "HUD 與診斷報告一致（畫質欄位）", async () => {
    const hud = await hudValues(page, "q.");
    const j = await reportJson(page);
    const rep = j.lab?.qualityHud ?? {};
    const keys = ["q.tier", "q.res", "q.shadow", "q.tex", "q.post", "q.fb", "q.areas"];
    const bad = keys.filter((k) => hud[k] === undefined || hud[k] !== rep[k]);
    S.check("Q13", "HUD 與診斷報告一致（畫質欄位）", bad.length === 0 && j.lab?.quality?.tier === "medium" && Array.isArray(j.lab?.areas), bad.length ? bad.map((k) => `${k}: "${hud[k]}" vs "${rep[k]}"`).join(" | ") : `${keys.length} 欄位一致`);
  });

  // ---------- Q14 saved tier restored after reload ----------
  await S.guard("Q14", "保存畫質後重新整理：自動恢復；單一 Engine／Scene／Render Loop", async () => {
    await ev(page, "window.__BTA__.lab.shadowCmd('tier:low')");
    await ev(page, "window.__BTA__.lab.shadowCmd('tierSave:')");
    await page.evaluate(() => sessionStorage.setItem("bta.e2e.keepStorage", "1"));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => (window as any).__BTA__?.ready === true, null, { timeout: 60000 });
    for (let i = 0; i < 900 && !(await lab(page, "ready()")); i++) await sleep(100);
    for (let i = 0; i < 300 && (await q()).tier !== "low"; i++) await sleep(100);
    await settle(page);
    const i = await q();
    const life = (await snap(page)).lifecycle;
    await page.evaluate(() => {
      sessionStorage.removeItem("bta.e2e.keepStorage");
      localStorage.clear();
    });
    await tier("medium");
    S.check("Q14", "保存畫質後重新整理：自動恢復；單一 Engine／Scene／Render Loop", i.tier === "low" && Math.abs(i.hardwareScaling - hardwareScaling(DPR, "low")) < 1e-6 && life.engineInits === 1 && life.sceneInits === 1 && life.renderLoopStarts === 1, `恢復 ${i.tier} scaling ${i.hardwareScaling.toFixed(3)}；engine ${life.engineInits} scene ${life.sceneInits} loop ${life.renderLoopStarts}`);
  });

  // ---------- Q15 errors ----------
  await S.guard("Q15", "無 JS Error、Promise Rejection、NaN、Infinity", async () => {
    const t = (await snap(page)).totals;
    S.check("Q15", "無 JS Error、Promise Rejection、NaN、Infinity", pageErrors.length === 0 && consoleErrors.length === 0 && t.jsErrors === 0 && t.rejections === 0 && t.nonFinite === 0, `page ${pageErrors.length} console ${consoleErrors.length} js ${t.jsErrors} rej ${t.rejections} nan ${t.nonFinite}${consoleErrors.length ? "：" + consoleErrors.slice(0, 3).join(" | ") : ""}`);
  });

  result.base = BASE;
  await browser.close();
  exit = S.checks.length === TOTAL && S.checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  console.error("FATAL", e);
  result.fatal = String(e);
} finally {
  result.checks = S.checks;
  result.passed = S.checks.filter((c) => c.pass).length;
  result.total = TOTAL;
  result.serverLog = server.log();
  writeFileSync(out, JSON.stringify(result, null, 2));
  server.proc.kill();
  console.log(`\n${result.passed}/${TOTAL} quality checks passed → ${out}`);
  process.exit(exit);
}
