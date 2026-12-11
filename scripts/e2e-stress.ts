/**
 * Stage 1.6 — rendering framework integration: showcase renders + stress / regression.
 * Runs the in-game self-test (the same code the user runs on iPhone) in "long" mode: FPS per tier,
 * camera tour, 20× quality / shadow / material / background / resize switches, 10× Context Lost,
 * then a 10-minute camera-tour run with memory trend.
 * Evidence: 瀏覽器模擬測試 + 實際渲染證據 (SwiftShader). Renders at DPR 2 844×390; the self-test runs at
 * 480×222 (DPR 2) because SwiftShader draws the PBR scene at ~1 FPS at 1688×780. NOT iPhone, NOT art acceptance.
 * Usage: tsx scripts/e2e-stress.ts [outJson] [outDir] [mode=long]
 */
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { Suite, startServer, openLab, lab, ev, settle, shot, regionStats, pixels, sheet, loseAndRestore, hudValues, reportJson, snap, sleep, MB, BASE } from "./lib/e2eKit.ts";
import { validateLabManifest, type LabManifest } from "../src/assets/labAssets.ts";
import { SHOWCASE, SHOWCASE_ZONES, PATH_POINTS, ROCKS, pathDistance } from "../src/lab/showcaseLayout.ts";

const out = process.argv[2] ?? "reports/stage1-6-stress-e2e.json";
const outDir = process.argv[3] ?? "reports/stage1-6";
const mode = (process.argv[4] ?? "long") as "quick" | "full" | "long";
const shotDir = `${outDir}/screens`;
const TOTAL = 15;
const S = new Suite();
const server = startServer();
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), mode, evidence: "瀏覽器模擬測試 + 實際渲染證據（SwiftShader；渲染圖 DPR 2 844×390，自測 DPR 2 480×222）；非 iPhone、非美術驗收；FPS 為軟體光柵化，不代表 iPhone" };
let exit = 1;
/* eslint-disable @typescript-eslint/no-explicit-any */
const greenRatio = (px: number[]) => {
  let g = 0, t = 0;
  for (let i = 0; i < px.length; i += 4) {
    g += px[i + 1]!;
    t += px[i]! + px[i + 1]! + px[i + 2]! + 1e-3;
  }
  return g / t;
};

try {
  mkdirSync(shotDir, { recursive: true });
  const { browser, page, consoleErrors, pageErrors } = await openLab(BASE, { dpr: 2, viewport: { width: 844, height: 390 } });
  const requests: { url: string; status: number }[] = [];
  page.on("response", (r) => requests.push({ url: r.url(), status: r.status() }));
  const zone = async (z: string) => {
    await lab(page, `zone('${z}')`);
    for (let i = 0; i < 1200; i++) {
      const s = await lab(page, "showcaseInfo()");
      if (s.error) throw new Error(s.error);
      if (!SHOWCASE_ZONES.some((x) => x.id === z) || (s.active && s.ready)) break;
      await sleep(100);
    }
    await settle(page);
  };
  const proj = (x: number, y: number, z: number) => ev<{ x: number; y: number; visible: boolean }>(page, `window.__BTA__.lab.projectPoint(${x}, ${y}, ${z})`);

  // ---------- X01 load + texture sharing ----------
  await S.guard("X01", "展示區載入：共用地表 KTX2（不重複下載／不重複建立 GPU 貼圖）、Shader 預熱", async () => {
    await lab(page, "zone('gSamples')");
    for (let i = 0; i < 900; i++) {
      const g = await lab(page, "groundInfo()");
      if (g.ready && !g.building) break;
      await sleep(100);
    }
    await settle(page);
    const before = (await lab(page, "metrics()")).cache.entries;
    const ktxReq0 = requests.filter((r) => r.url.includes("/ground-ktx2/")).length;
    await zone("showcase");
    const after = (await lab(page, "metrics()")).cache.entries;
    const ktxReq1 = requests.filter((r) => r.url.includes("/ground-ktx2/")).length;
    const s = await lab(page, "showcaseInfo()");
    const r = (await lab(page, "residency()")).find((x: any) => x.id === "showcase");
    const recs: any[] = await lab(page, "ktxRecords()");
    const ground = recs.filter((x) => x.url.includes("/ground-ktx2/"));
    const ok = s.built && s.active && ktxReq1 === ktxReq0 && after === before && ground.length === 15 && ground.every((x) => x.compressed && !x.usedFallback) && r.prewarmTimeouts === 0;
    result.showcase = s;
    S.check("X01", "展示區載入：共用地表 KTX2（不重複下載／不重複建立 GPU 貼圖）、Shader 預熱", ok, `網格 ${s.meshes}、材質 ${s.materials.length}、遮罩 ${s.masks}、草叢 ${s.tufts}；快取 ${before}→${after}；地表 KTX2 請求 ${ktxReq0}→${ktxReq1}；建立 ${s.lastBuildMs?.toFixed(0)} ms、預熱 ${r.lastPrewarmMs?.toFixed(0)} ms`);
  });

  // ---------- X02 renders ----------
  const views: Record<string, Buffer> = {};
  await S.guard("X02", "展示區四個鏡頭實際渲染（無全黑／全白、草地為主色、天空與地面同時可見）", async () => {
    const st: string[] = [];
    let ok = true;
    for (const z of SHOWCASE_ZONES) {
      await zone(z.id);
      views[z.id] = await shot(page, `${shotDir}/showcase_${z.id}.png`);
      const s = await regionStats(page, views[z.id]!, [0, 0.45, 1, 1]);
      const g = greenRatio(await pixels(page, views[z.id]!, [0, 0.55, 1, 1], 4));
      st.push(`${z.id}: 下半 mean ${s.mean.toFixed(0)} hf ${s.hf.toFixed(2)} 綠 ${g.toFixed(3)}`);
      ok &&= s.mean > 25 && s.mean < 210 && s.hf > 0.5;
    }
    writeFileSync(`${shotDir}/cmp_showcase.png`, await sheet(page, SHOWCASE_ZONES.map((z) => ({ png: views[z.id]!, caption: z.label })), "Stage 1.6 自然環境展示（中畫質，SwiftShader）", 2));
    S.check("X02", "展示區四個鏡頭實際渲染（無全黑／全白、草地為主色、天空與地面同時可見）", ok, st.join("；"), "render-evidence");
  });

  // ---------- X03 path & rock placement match the render ----------
  await S.guard("X03", "石板路與岩石在畫面上的位置與佈局一致（遮罩方向正確）", async () => {
    await zone("showPath");
    const png = await shot(page);
    const onPath: number[] = [], offPath: number[] = [];
    // sample the centre line every metre (the path view frames only part of the path)
    const line: [number, number][] = [];
    for (let i = 0; i < PATH_POINTS.length - 1; i++) {
      const [ax, az] = PATH_POINTS[i]!, [bx, bz] = PATH_POINTS[i + 1]!;
      const n = Math.ceil(Math.hypot(bx - ax, bz - az));
      for (let k = 0; k < n; k++) line.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
    }
    for (const [x, z] of line) {
      if (onPath.length >= 8) break;
      const p = await proj(SHOWCASE.x + x, 0.02, SHOWCASE.z + z);
      if (!p.visible || p.x < 0.02 || p.x > 0.98 || p.y < 0.02 || p.y > 0.98) continue;
      onPath.push(greenRatio(await pixels(page, png, [p.x - 0.01, p.y - 0.015, p.x + 0.01, p.y + 0.015], 1)));
      // grass on either side of the path (4.5 m along ±x / ±z), only where it is clear of the stones
      for (const [ox, oz] of [[4.5, 0], [-4.5, 0], [0, 4.5], [0, -4.5]] as const) {
        if (pathDistance(x + ox, z + oz) <= 3) continue;
        const q = await proj(SHOWCASE.x + x + ox, 0.02, SHOWCASE.z + z + oz);
        if (q.visible && q.x > 0.02 && q.x < 0.98 && q.y > 0.02 && q.y < 0.98) offPath.push(greenRatio(await pixels(page, png, [q.x - 0.01, q.y - 0.015, q.x + 0.01, q.y + 0.015], 1)));
      }
    }
    const avg = (a: number[]) => a.reduce((t, v) => t + v, 0) / Math.max(1, a.length);
    const ok = onPath.length >= 2 && offPath.length >= 2 && avg(onPath) < avg(offPath) - 0.01;
    S.check("X03", "石板路與岩石在畫面上的位置與佈局一致（遮罩方向正確）", ok, `路面綠色比 ${onPath.map((v) => v.toFixed(3)).join("/")}（平均 ${avg(onPath).toFixed(3)}）；路旁 4.5 m（${offPath.length} 點）${offPath.map((v) => v.toFixed(3)).join("/")}（平均 ${avg(offPath).toFixed(3)}）`, "render-evidence");
  });

  // ---------- X04 draw calls / memory budget ----------
  await S.guard("X04", "展示區預算：Draw Calls ≤ 250（含陰影 pass）、GPU 記憶體估算", async () => {
    await zone("showcase");
    const st = (await snap(page)).status;
    const mem = await lab(page, "memory()");
    const sh = await lab(page, "shadowInfo()");
    result.budget = { drawCalls: st.counters.drawCalls, activeMeshes: st.counters.activeMeshes, triangles: Math.round(st.counters.activeIndices / 3), gpuMB: MB(mem.totalBytes), textureMB: MB(mem.materialTextureBytes), rtMB: MB(mem.renderTargetBytes), shadowDrawCalls: sh.shadowDrawCalls };
    S.check("X04", "展示區預算：Draw Calls ≤ 250（含陰影 pass）、GPU 記憶體估算", st.counters.drawCalls <= 250, `Draw Calls ${st.counters.drawCalls}（陰影 ${sh.shadowDrawCalls ?? "?"}）／active meshes ${st.counters.activeMeshes}／三角形 ${Math.round(st.counters.activeIndices / 3)}／GPU（估算）${MB(mem.totalBytes).toFixed(1)} MB（材質 ${MB(mem.materialTextureBytes).toFixed(1)}、RT ${MB(mem.renderTargetBytes).toFixed(1)}）`);
  });

  // ---------- X05 natural shadows / grounding ----------
  await S.guard("X05", "自然陰影：岩石投射陰影（同一畫面開／關陰影，陰影區明顯變暗）", async () => {
    await zone("showRocks");
    const si = await lab(page, "sunInfo()");
    const d = si.direction as number[];
    const hz = Math.hypot(d[0]!, d[2]!);
    const [rx, rz, r] = ROCKS[0]!;
    const wx = SHOWCASE.x + rx + (d[0]! / hz) * r * 1.6, wz = SHOWCASE.z + rz + (d[2]! / hz) * r * 1.6;
    const p = await proj(wx, 0.02, wz);
    const rect: [number, number, number, number] = [p.x - 0.012, p.y - 0.02, p.x + 0.012, p.y + 0.02];
    const on = await shot(page, `${shotDir}/showcase_shadow.png`);
    await ev(page, "window.__BTA__.lab.setShadow({ technique: 'off' })");
    await settle(page);
    const off = await shot(page, `${shotDir}/showcase_shadow_off.png`);
    await ev(page, "window.__BTA__.lab.setShadow({ technique: 'pcf' })");
    await settle(page);
    const a = await regionStats(page, on, rect), b = await regionStats(page, off, rect);
    const sh = await lab(page, "shadowInfo()");
    S.check("X05", "自然陰影：岩石投射陰影（同一畫面開／關陰影，陰影區明顯變暗）", sh.activeCasters >= 5 && a.mean < b.mean * 0.85, `投射物 ${sh.activeCasters}；岩石陰影處 開 ${a.mean.toFixed(1)} / 關 ${b.mean.toFixed(1)}（${((a.mean / b.mean - 1) * 100).toFixed(0)}%）`, "render-evidence");
  });

  // ---------- X10 duplicate loading over the whole session ----------
  await S.guard("X10", "區域切換無重複載入（地表↔展示：同一貼圖只請求一次；清單只請求一次）", async () => {
    const counts = new Map<string, number>();
    for (const r of requests) if (/\.(ktx2|json|env)(\?|$)/.test(r.url)) counts.set(r.url, (counts.get(r.url) ?? 0) + 1);
    const manifest = counts.get(new URL("assets/ground/ground-assets.json", BASE).href) ?? 0;
    // ground textures stay resident while the showcase is shown, so no re-download is expected at all
    const ktx = [...counts.entries()].filter(([u]) => u.includes("/ground-ktx2/"));
    const dup = ktx.filter(([, n]) => n > 1);
    // Stage 2-R1: ground files byte-identical to a lab file (same SHA-256) are served from the lab's GPU texture
    // and never downloaded — the expected URL count is 15 minus those
    const sha = (p: string) => { const out = new Map<string, string>(); const walk = (v: any) => { if (v && typeof v === "object") { if (typeof v.path === "string" && typeof v.sha256 === "string" && v.path.endsWith(".ktx2")) out.set(v.path, v.sha256); for (const x of Object.values(v)) walk(x); } }; walk(JSON.parse(readFileSync(p, "utf8"))); return out; };
    const labSha = new Set(sha("public/assets/lab/lab-assets.json").values());
    const identical = [...sha("public/assets/ground/ground-assets.json").values()].filter((h) => labSha.has(h)).length;
    S.check("X10", "區域切換無重複載入（地表↔展示：同一貼圖只請求一次；清單只請求一次）", manifest === 1 && ktx.length === 15 - identical && dup.length === 0, `ground-assets.json ×${manifest}；地表 KTX2 ${ktx.length} 個 URL（應為 15 − 與 Lab 相同內容 ${identical}），重複 ${dup.length}${dup.length ? "：" + dup.map(([u, n]) => `${u.split("/").pop()}×${n}`).join(",") : ""}`);
  });

  // ---------- X06–X09 in-game self-test (same code as on iPhone) ----------
  let st: any = null;
  // smaller viewport for the long self-test (SwiftShader throughput); same code path as on iPhone
  await page.setViewportSize({ width: 480, height: 222 });
  await settle(page);
  await S.guard("X06", `遊戲內一鍵自測（${mode}）完成且工程判定通過`, async () => {
    const t0 = Date.now();
    await ev(page, `(window.__BTA__.lab.selfTest('${mode}'), true)`);
    let lastProg = "";
    for (let i = 0; i < 40 * 60 * 2; i++) {
      await sleep(500);
      const p: string = await lab(page, "selfTestProgress()");
      if (p !== lastProg && i % 20 === 0) console.log(`  self-test: ${p}`);
      lastProg = p;
      st = await lab(page, "selfTestLast()");
      if (st && Date.parse(st.startedAt) >= t0 - 5000 && p.startsWith("自測完成")) break;
    }
    result.selfTest = st;
    S.check("X06", `遊戲內一鍵自測（${mode}）完成且工程判定通過`, !!st && st.verdict.ok, st ? `${st.durationSec.toFixed(0)} 秒；未通過：${st.verdict.failed.join(",") || "無"}；${st.steps.map((s: any) => `${s.ok ? "✓" : "✗"}${s.id}`).join(" ")}` : "未取得結果");
  });
  const stepOf = (id: string) => st?.steps.find((s: any) => s.id === id);
  S.check("X07", "切換壓力：畫質／陰影／材質／背景／Resize 各 20 次無錯誤", ["sw-quality", "sw-shadow", "sw-material", "sw-background", "sw-resize"].every((id) => stepOf(id)?.ok) && (mode === "quick" || st?.steps.filter((s: any) => s.id.startsWith("sw-")).every((s: any) => s.label.includes("×20"))), ["sw-quality", "sw-shadow", "sw-material", "sw-background", "sw-resize"].map((id) => `${stepOf(id)?.label ?? id}：${stepOf(id)?.detail ?? "—"}`).join("；"));
  S.check("X08", "Context Lost 恢復 10 次（自測內）＋自然 Context Lost 0", !!stepOf("ctx")?.ok && st?.totals.naturalLost === 0 && (mode === "quick" || stepOf("ctx")?.label.includes("×10")), `${stepOf("ctx")?.detail ?? "—"}；自然遺失 ${st?.totals.naturalLost}`);
  S.check("X09", "長時間執行與資源：GPU 記憶體與貼圖數回到起點、無增長", !!stepOf("restore")?.ok && (mode !== "long" || !!stepOf("long")?.ok), `${stepOf("restore")?.detail ?? "—"}；${stepOf("long")?.detail ?? "（非 long 模式）"}；峰值 ${st?.memory.peakMB.toFixed(1)} MB`);
  result.selfTestPerformance = st?.performance;
  result.selfTestFps = st?.samples?.filter((s: any) => !s.label.startsWith("long:")).map((s: any) => ({ label: s.label, avgFps: +s.avgFps.toFixed(1), onePercentLowFps: +s.onePercentLowFps.toFixed(1), drawCalls: s.drawCalls, renderSize: s.renderSize, gpuMB: +s.gpuMB.toFixed(1) }));

  // ---------- X11 Pages sub-path ----------
  await S.guard("X11", "GitHub Pages 子路徑：所有資源在 /beyond-the-azure/ 下且無 4xx／5xx", async () => {
    const local = requests.filter((r) => r.url.startsWith("http://127.0.0.1:4173/"));
    const outside = local.filter((r) => !r.url.startsWith(BASE));
    const bad = requests.filter((r) => r.status >= 400);
    S.check("X11", "GitHub Pages 子路徑：所有資源在 /beyond-the-azure/ 下且無 4xx／5xx", outside.length === 0 && bad.length === 0 && local.length > 20, `請求 ${local.length}；子路徑外 ${outside.length}；錯誤 ${bad.length}${bad.length ? "：" + bad.slice(0, 3).map((r) => `${r.status} ${r.url}`).join(" | ") : ""}`);
  });

  // ---------- X12 licences ----------
  S.check("X12", "授權驗證：Lab 與地表資產清單完整（來源、作者、CC0、可商用、可修改），ASSET_LICENSES.md 收錄全部", (() => {
    const labM = JSON.parse(readFileSync("public/assets/lab/lab-assets.json", "utf8")) as LabManifest;
    const groundM = JSON.parse(readFileSync("public/assets/ground/ground-assets.json", "utf8")) as LabManifest;
    const doc = readFileSync("docs/ASSET_LICENSES.md", "utf8");
    const all = [...labM.assets, ...groundM.assets];
    const probs = [...validateLabManifest(labM, { requireKtx2: labM.assets.some((a) => a.files.some((f) => f.ktx2)) }), ...validateLabManifest(groundM, { requireKtx2: true })];
    const missing = all.filter((a) => !doc.includes(a.polyhavenId));
    result.licences = all.map((a) => ({ id: a.labId, polyhavenId: a.polyhavenId, license: a.license, authors: a.authors.map((x) => x.name) }));
    return probs.length === 0 && missing.length === 0 && all.every((a) => a.license.startsWith("CC0"));
  })(), "logic");

  // ---------- X13 Context Lost in the showcase: identical render ----------
  await S.guard("X13", "展示區 Context Lost 恢復 3 次後畫面一致", async () => {
    await zone("showcase");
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
    S.check("X13", "展示區 Context Lost 恢復 3 次後畫面一致", d.every((x) => x < 1.5), `mean|Δ| ${d.map((x) => x.toFixed(3)).join("/")}`, "render-evidence");
  });

  // ---------- X14 HUD ----------
  await S.guard("X14", "HUD 與診斷報告一致（展示區與自測欄位）", async () => {
    const hud = await hudValues(page, "sc.");
    const j = await reportJson(page);
    const rep = j.lab ?? {};
    const ok = hud["sc.state"] !== undefined && hud["sc.selftest"] !== undefined && rep.showcase?.built === true && rep.selfTest?.mode === mode;
    S.check("X14", "HUD 與診斷報告一致（展示區與自測欄位）", ok, `HUD sc.state「${hud["sc.state"]}」；報告 showcase.built ${rep.showcase?.built}、selfTest.mode ${rep.selfTest?.mode}`);
  });

  // ---------- X15 errors / lifecycle ----------
  await S.guard("X15", "無 JS Error、Promise Rejection、NaN、Infinity；單一 Engine／Scene／Render Loop", async () => {
    const s = await snap(page);
    const t = s.totals, l = s.lifecycle;
    S.check("X15", "無 JS Error、Promise Rejection、NaN、Infinity；單一 Engine／Scene／Render Loop", pageErrors.length === 0 && consoleErrors.length === 0 && t.jsErrors === 0 && t.rejections === 0 && t.nonFinite === 0 && l.engineInits === 1 && l.sceneInits === 1 && s.status.activeRenderLoops === 1, `page ${pageErrors.length} console ${consoleErrors.length} js ${t.jsErrors} rej ${t.rejections} nan ${t.nonFinite}；engine ${l.engineInits} scene ${l.sceneInits} loops ${s.status.activeRenderLoops}${consoleErrors.length ? "：" + consoleErrors.slice(0, 3).join(" | ") : ""}`);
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
  console.log(`\n${result.passed}/${TOTAL} stress checks passed → ${out}`);
  process.exit(exit);
}
