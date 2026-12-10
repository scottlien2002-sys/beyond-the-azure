/**
 * Stage 2 — Emerald Forest browser tests + real renders (grows with each Stage 2 step).
 * Evidence: 瀏覽器模擬測試 + 實際渲染證據（SwiftShader）. NOT iPhone, NOT art acceptance.
 * Usage: tsx scripts/e2e-forest.ts [outJson] [outDir]
 */
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Suite, startServer, openLab, lab, ev, settle, shot, regionStats, sheet, loseAndRestore, snap, sleep, MB, BASE } from "./lib/e2eKit.ts";
import { buildTerrain, TerrainQuery, MAP, MAIN_ROAD, resample } from "../src/world/emeraldTerrain.ts";
import { FOREST_VIEWS } from "../src/world/emeraldViews.ts";

const out = process.argv[2] ?? "reports/stage2-forest-e2e.json";
const outDir = process.argv[3] ?? "reports/stage2";
const shotDir = `${outDir}/screens`;
const TOTAL = 12;
const S = new Suite();
const server = startServer();
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), evidence: "瀏覽器模擬測試 + 實際渲染證據（SwiftShader，844×390，DPR 1）；非 iPhone、非美術驗收" };
let exit = 1;
/* eslint-disable @typescript-eslint/no-explicit-any */

try {
  mkdirSync(shotDir, { recursive: true });
  // F01 is pure data (no browser)
  S.check("F01", "世界資料：烘焙檔與固定 Seed 重算一致（hash、尺寸、SHA-256）", (() => {
    const meta = JSON.parse(readFileSync("public/assets/world/emerald-world.json", "utf8"));
    const h = readFileSync(`public/${meta.files.heights.path}`), p = readFileSync(`public/${meta.files.splat.path}`);
    const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
    const T = buildTerrain();
    const same = Buffer.compare(h, Buffer.from(T.heights.buffer, T.heights.byteOffset, T.heights.byteLength)) === 0;
    result.world = { hash: meta.terrainHash, heightsBytes: h.length, splatBytes: p.length };
    return meta.seed === MAP.seed && meta.terrainHash === T.hash && same && sha(h) === meta.files.heights.sha256 && sha(p) === meta.files.splat.sha256 && h.length === MAP.res * MAP.res * 4;
  })(), "logic");

  const { browser, page, consoleErrors, pageErrors } = await openLab(BASE, { dpr: 1, viewport: { width: 844, height: 390 } });
  const zone = async (z: string) => {
    await lab(page, `zone('${z}')`);
    for (let i = 0; i < 1800; i++) {
      const f = await lab(page, "forestInfo()");
      if (f.error) throw new Error(f.error);
      if (f.active && f.built) break;
      await sleep(100);
    }
    await settle(page);
  };

  await S.guard("F02", "進入正式地圖：地形 16 區塊＋16 LOD、4 層 KTX2 材質、無錯誤", async () => {
    await zone("fOverview");
    const f = await lab(page, "forestInfo()");
    const recs: any[] = await lab(page, "ktxRecords()");
    const ground = recs.filter((r) => r.url.includes("/ground-ktx2/"));
    result.forest = f;
    S.check("F02", "進入正式地圖：地形 16 區塊＋16 LOD、4 層 KTX2 材質、無錯誤", f.chunks === 16 && f.lodMeshes === 16 && f.layers.length === 4 && ground.length >= 8 && ground.every((r) => r.loaded && r.compressed), `區塊 ${f.chunks}+LOD ${f.lodMeshes}；三角形（LOD0 合計）${f.terrainTriangles}；材質 ${f.layers.join("/")}；地表 KTX2 ${ground.length}；建立 ${f.lastBuildMs?.toFixed(0)} ms`);
  });

  await S.guard("F03", "執行期高度查詢與烘焙地形一致（道路中心 50 點）", async () => {
    const q = new TerrainQuery(buildTerrain());
    const pts = resample(MAIN_ROAD, 3).filter(([x, z]) => Math.abs(x) < 74 && Math.abs(z) < 74).slice(0, 50);
    let maxD = 0;
    for (const [x, z] of pts) maxD = Math.max(maxD, Math.abs((await lab(page, `forestHeight(${x}, ${z})`)) - q.heightAt(x, z)));
    S.check("F03", "執行期高度查詢與烘焙地形一致（道路中心 50 點）", maxD < 0.001, `最大差 ${maxD.toFixed(5)} m`);
  });

  const shots: { png: Buffer; caption: string }[] = [];
  await S.guard("F04", "固定觀察點實際渲染（10 個，無全黑／全白、地面有材質細節）", async () => {
    const st: string[] = [];
    let ok = true;
    for (const v of FOREST_VIEWS) {
      await zone(v.id);
      const png = await shot(page, `${shotDir}/forest_${v.id}.png`);
      const s = await regionStats(page, png, [0, 0.5, 1, 1]);
      st.push(`${v.id} mean ${s.mean.toFixed(0)} hf ${s.hf.toFixed(1)}`);
      ok &&= s.mean > 20 && s.mean < 220 && s.hf > 0.4;
      shots.push({ png, caption: v.label });
    }
    writeFileSync(`${shotDir}/cmp_forest_views.png`, await sheet(page, shots, "Stage 2 翡翠森林 觀察點（開發中，SwiftShader）", 2));
    S.check("F04", "固定觀察點實際渲染（10 個，無全黑／全白、地面有材質細節）", ok, st.join("；"), "render-evidence");
  });

  await S.guard("F05", "LOD 與剔除：遠處區塊使用 LOD1、背對區塊被剔除", async () => {
    await zone("fOverview");
    const a = (await snap(page)).status.counters;
    await zone("fRoad");
    const lods: string[] = await lab(page, "forestLods()");
    const near = lods.filter((n) => !n.includes(":lod1") && n !== "culled").length, far = lods.filter((n) => n.includes(":lod1")).length;
    // look back towards the south-west corner: the north-east chunks leave the frustum
    await lab(page, `rotateCamera(${Math.PI})`);
    await settle(page);
    const back: string[] = await lab(page, "forestLods()");
    const culled = back.filter((n) => n === "culled").length;
    const b = (await snap(page)).status.counters;
    S.check("F05", "LOD 與剔除：遠處區塊使用 LOD1、背對區塊被剔除", near >= 1 && far >= 1 && culled >= 4, `全景 DC ${a.drawCalls}／三角形 ${Math.round(a.activeIndices / 3)}；REF 視點 LOD0 ${near}、LOD1 ${far}；回頭 剔除 ${culled}／16、DC ${b.drawCalls}、三角形 ${Math.round(b.activeIndices / 3)}`);
    result.budget = { overview: a, back: b };
  });

  await S.guard("F06", "預算：Draw Calls ≤ 250、可見三角形 ≤ 300k、GPU 估算", async () => {
    await zone("fOverview");
    const c = (await snap(page)).status.counters;
    const mem = await lab(page, "memory()");
    S.check("F06", "預算：Draw Calls ≤ 250、可見三角形 ≤ 300k、GPU 估算", c.drawCalls <= 250 && c.activeIndices / 3 <= 300000, `DC ${c.drawCalls}；三角形 ${Math.round(c.activeIndices / 3)}；GPU（估算）${MB(mem.totalBytes).toFixed(1)} MB（材質 ${MB(mem.materialTextureBytes).toFixed(1)}）`);
  });

  await S.guard("F07", "區域駐留：進出正式地圖 5 次後網格、材質、貼圖回到基準", async () => {
    await lab(page, "zone('overview')");
    await settle(page);
    const a = { scene: await lab(page, "sceneCounts()"), cache: (await lab(page, "metrics()")).cache.entries };
    for (let k = 0; k < 5; k++) {
      await zone(k % 2 ? "fSpawn" : "fRoad");
      await lab(page, "zone('overview')");
      await settle(page);
    }
    const b = { scene: await lab(page, "sceneCounts()"), cache: (await lab(page, "metrics()")).cache.entries };
    S.check("F07", "區域駐留：進出正式地圖 5 次後網格、材質、貼圖回到基準", a.scene.meshes === b.scene.meshes && a.scene.materials === b.scene.materials && a.scene.textures === b.scene.textures && a.cache === b.cache, `網格 ${a.scene.meshes}→${b.scene.meshes}；材質 ${a.scene.materials}→${b.scene.materials}；貼圖 ${a.scene.textures}→${b.scene.textures}；快取 ${a.cache}→${b.cache}`);
  });

  await S.guard("F08", "Context Lost 恢復 3 次後畫面一致", async () => {
    await zone("fRoad");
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
    S.check("F08", "Context Lost 恢復 3 次後畫面一致", d.every((x) => x < 1.5), `mean|Δ| ${d.map((x) => x.toFixed(3)).join("/")}`, "render-evidence");
  });

  await S.guard("F09", "360° 觀察：石板路視點 8 個方向皆可渲染（無空白、無 NaN）", async () => {
    await zone("fRoad");
    const st: string[] = [];
    let ok = true;
    for (let k = 0; k < 8; k++) {
      await lab(page, `rotateCamera(${Math.PI / 4})`);
      await settle(page);
      const png = await shot(page, `${shotDir}/forest_fRoad_dir${k}.png`);
      const s = await regionStats(page, png, [0, 0, 1, 1]);
      st.push(s.mean.toFixed(0));
      ok &&= s.mean > 20 && s.mean < 230 && s.hf > 0.3;
    }
    S.check("F09", "360° 觀察：石板路視點 8 個方向皆可渲染（無空白、無 NaN）", ok && (await snap(page)).totals.nonFinite === 0, `8 方向平均亮度 ${st.join("/")}`, "render-evidence");
  });

  await S.guard("F11", "植被：樹木與地被載入、依距離分 LOD、視錐外剔除", async () => {
    await zone("fRoad");
    await sleep(800);
    const f = await lab(page, "forestInfo()");
    const v = f.vegetation;
    result.vegetation = v;
    result.vegDebug = await lab(page, "forestVegDebug()");
    S.check("F11", "植被：樹木與地被載入、依距離分 LOD、視錐外剔除", !!v && v.trees > 250 && v.lod[0] > 0 && v.lod[1] + v.lod[2] > 0 && v.culled > 0 && v.visibleGround > 0, v ? `樹 ${v.trees}（可見 ${v.visibleTrees}：LOD0 ${v.lod[0]}／LOD1 ${v.lod[1]}／LOD2 ${v.lod[2]}，剔除 ${v.culled}）；地被 ${v.ground}（可見 ${v.visibleGround}）；樹三角形 ${v.treeTriangles}、地被 ${v.groundTriangles}；更新 ${v.lastUpdateMs.toFixed(1)} ms` : "無植被資料");
  });

  await S.guard("F12", "正式地圖預算（密林、道路、全景）：Draw Calls ≤ 250、三角形 ≤ 300k", async () => {
    const st: string[] = [];
    let ok = true;
    for (const z of ["fDense", "fRoad", "fOverview", "fClearing"]) {
      await zone(z);
      await sleep(600);
      await settle(page);
      const c = (await snap(page)).status.counters;
      const tri = Math.round(c.activeIndices / 3);
      st.push(`${z} DC ${c.drawCalls}／三角形 ${tri}`);
      ok &&= c.drawCalls <= 250 && tri <= 300000;
    }
    S.check("F12", "正式地圖預算（密林、道路、全景）：Draw Calls ≤ 250、三角形 ≤ 300k", ok, st.join("；"));
  });

  await S.guard("F10", "無 JS Error、Promise Rejection、NaN；單一 Engine／Scene／Render Loop", async () => {
    const s = await snap(page);
    const t = s.totals, l = s.lifecycle;
    S.check("F10", "無 JS Error、Promise Rejection、NaN；單一 Engine／Scene／Render Loop", pageErrors.length === 0 && consoleErrors.length === 0 && t.jsErrors === 0 && t.rejections === 0 && t.nonFinite === 0 && l.engineInits === 1 && l.sceneInits === 1 && s.status.activeRenderLoops === 1, `page ${pageErrors.length} console ${consoleErrors.length} js ${t.jsErrors} rej ${t.rejections} nan ${t.nonFinite}${consoleErrors.length ? "：" + consoleErrors.slice(0, 3).join(" | ") : ""}`);
  });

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
  console.log(`\n${result.passed}/${TOTAL} forest checks passed → ${out}`);
  process.exit(exit);
}
