/**
 * Stage 2 — Emerald Forest browser tests + real renders (grows with each Stage 2 step).
 * Evidence: 瀏覽器模擬測試 + 實際渲染證據（SwiftShader）. NOT iPhone, NOT art acceptance.
 * Usage: tsx scripts/e2e-forest.ts [outJson] [outDir]
 */
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Suite, startServer, openLab, lab, ev, settle, shot, regionStats, sheet, loseAndRestore, snap, sleep, MB, BASE } from "./lib/e2eKit.ts";
import { buildTerrain, TerrainQuery, MAP, MAIN_ROAD, resample } from "../src/world/emeraldTerrain.ts";
import { FOREST_VIEWS, alphaForBearing } from "../src/world/emeraldViews.ts";
import { unpackPlants, clearance } from "../src/world/emeraldScatter.ts";

const out = process.argv[2] ?? "reports/stage2-forest-e2e.json";
const outDir = process.argv[3] ?? "reports/stage2";
const shotDir = `${outDir}/screens`;
// F15 (in-game forest self-test) takes 1–2 h under SwiftShader: opt-in (FOREST_SELFTEST=1)
const RUN_SELFTEST = process.env.FOREST_SELFTEST === "1";
const TOTAL = RUN_SELFTEST ? 21 : 20;
const S = new Suite();
const server = startServer();
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), evidence: "瀏覽器模擬測試 + 實際渲染證據（SwiftShader，640×296，DPR 1；植被真正實例化後 SwiftShader 每幀數秒，故降低解析度）；非 iPhone、非美術驗收" };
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

  const { browser, page, consoleErrors, pageErrors } = await openLab(BASE, { dpr: 1, viewport: { width: 640, height: 296 } });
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
    const audit = await lab(page, "memoryAudit()");
    result.memoryAudit = audit;
    S.check("F06", "預算：Draw Calls ≤ 250、可見三角形 ≤ 300k、GPU 估算", c.drawCalls <= 250 && c.activeIndices / 3 <= 300000, `DC ${c.drawCalls}；三角形 ${Math.round(c.activeIndices / 3)}；GPU（估算）${MB(mem.totalBytes).toFixed(1)} MB（材質 ${MB(mem.materialTextureBytes).toFixed(1)}）；分類：${audit.lines.map((l: any) => `${l.category} ${MB(l.bytes).toFixed(1)}${l.status === "Unavailable" ? "(N/A)" : ""}`).join("、")}；重複計算 ${audit.duplicates.length}`);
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
    await lab(page, "windFreeze(12.5)"); // wind animation would differ between the two captures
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
    await lab(page, "windFreeze(null)");
    S.check("F08", "Context Lost 恢復 3 次後畫面一致", d.every((x) => x < 1.5), `mean|Δ| ${d.map((x) => x.toFixed(3)).join("/")}`, "render-evidence");
  });

  await S.guard("F09", "360° 觀察：石板路視點 8 個方向皆可渲染（無空白、無 NaN）", async () => {
    await page.setViewportSize({ width: 400, height: 185 });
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
    await page.setViewportSize({ width: 640, height: 296 });
    S.check("F09", "360° 觀察：石板路視點 8 個方向皆可渲染（無空白、無 NaN）", ok && (await snap(page)).totals.nonFinite === 0, `8 方向平均亮度 ${st.join("/")}`, "render-evidence");
  });

  await S.guard("F11", "植被：樹木與地被載入、依距離分 LOD、視錐外剔除", async () => {
    await zone("fRoad");
    await sleep(800);
    const f = await lab(page, "forestInfo()");
    const v = f.vegetation;
    result.vegetation = v;
    const dbg: any[] = await lab(page, "forestVegDebug()");
    result.vegDebug = dbg;
    // regression guard: every drawn mesh must really own its thin-instance matrices (Babylon 9 side-effect module)
    const inert = dbg.filter((d) => d.stored !== d.count || d.data < d.count * 16);
    S.check("F11", "植被：樹木與地被載入、依距離分 LOD、視錐外剔除", inert.length === 0 && !!v && v.trees > 250 && v.lod[0] > 0 && v.lod[1] + v.lod[2] > 0 && v.culled > 0 && v.visibleGround > 0, v ? `樹 ${v.trees}（可見 ${v.visibleTrees}：LOD0 ${v.lod[0]}／LOD1 ${v.lod[1]}／LOD2 ${v.lod[2]}，剔除 ${v.culled}）；地被 ${v.ground}（可見 ${v.visibleGround}）；樹三角形 ${v.treeTriangles}、地被 ${v.groundTriangles}；更新 ${v.lastUpdateMs.toFixed(1)} ms；thin instance 未生效網格 ${inert.length}/${dbg.length}` : "無植被資料");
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
      const fv = await lab(page, "forestInfo()");
      const v = fv.vegetation, r = fv.rocks;
      const bd: Record<string, number> = await lab(page, "activeTriBreakdown()");
      ((result.triBreakdown ??= {}) as Record<string, unknown>)[z] = { total: tri, ...bd, ground: v?.groundByKind };
      const top = Object.entries(bd).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([k, n]) => `${k} ${Math.round(n / 1000)}k`).join("、");
      st.push(`${z} DC ${c.drawCalls}／三角形 ${tri}（${top}；岩石 ${r?.triangles ?? "—"}、地被 ${v?.groundTriangles ?? "—"}）`);
      ok &&= c.drawCalls <= 250 && tri <= 300000;
    }
    S.check("F12", "正式地圖預算（密林、道路、全景）：Draw Calls ≤ 250、三角形 ≤ 300k", ok, st.join("；"));
  });

  await S.guard("F16", "岩石與樹樁：掃描資產載入、3 級 LOD、剔除、接地（不浮空）", async () => {
    await zone("fRocks");
    await sleep(800);
    const f = await lab(page, "forestInfo()");
    const r = f.rocks;
    result.rocks = { info: r, status: f.rocksStatus };
    const png = await shot(page, `${shotDir}/forest_rocks_close.png`);
    const st = await regionStats(page, png, [0, 0.4, 1, 1]);
    S.check("F16", "岩石與樹樁：掃描資產載入、3 級 LOD、剔除、接地（不浮空）", !!r && r.placements >= 100 && r.pieces >= 4 && r.visible > 0 && r.lod[0] > 0 && r.culled > 0 && st.mean > 15, r ? `擺放 ${r.placements}；掃描件 ${r.pieces}；可見 ${r.visible}（LOD ${r.lod.join("/")}），剔除 ${r.culled}；三角形 ${r.triangles}；蕨類 ${r.ferns ?? 0}（可見 ${r.visibleFerns ?? 0}）；接地由單元測試 V-06 驗證` : `未建立：${f.rocksStatus}`, "render-evidence");
  });

  await S.guard("F17", "美術特寫與畫質對照（草地、蕨類／灌木、樹皮、天空雲層、遠山雪頂、低／中／高）", async () => {
    const plants = unpackPlants(new Float32Array(readFileSync("public/assets/world/emerald-plants.bin").buffer.slice(0)));
    const pick = (kind: string, minC: number) => plants.filter((p) => p.kind === kind && clearance(p.x, p.z) > minC).sort((a, b) => Math.hypot(a.x - 40, a.z + 35) - Math.hypot(b.x - 40, b.z + 35))[0];
    const tree = pick("tallBroadleaf", 4) ?? pick("midBroadleaf", 3);
    const shrub = pick("shrub", 2) ?? pick("fern", 2);
    const art: { png: Buffer; caption: string }[] = [];
    await lab(page, "hideMinimap(true)");
    const take = async (name: string, caption: string, pose: [number, number, number, number, number, number]) => {
      await zone("fOpen");
      await lab(page, `cameraSet(${pose.join(", ")})`);
      await sleep(500);
      await settle(page);
      const png = await shot(page, `${shotDir}/art_${name}.png`);
      const st = await regionStats(page, png, [0, 0, 1, 1]);
      art.push({ png, caption: `${caption}（亮度 ${st.mean.toFixed(0)}）` });
      return st;
    };
    const st: number[] = [];
    st.push((await take("grass", "草地特寫", [-24, 0.5, 16, alphaForBearing(200), 1.2, 2.5])).mean);
    if (shrub) st.push((await take("shrub", "灌木／蕨類特寫", [shrub.x, 0.5, shrub.z, alphaForBearing(30), 1.25, 3])).mean);
    if (tree) st.push((await take("bark", "樹幹與樹皮特寫", [tree.x, 1.6, tree.z, alphaForBearing(60), 1.5, 3.2])).mean);
    if (tree) st.push((await take("canopy", "樹冠仰視（光斑）", [tree.x, 2, tree.z, alphaForBearing(60), 2.2, 6])).mean);
    st.push((await take("sky", "天空與雲層", [-30, 25, 24, alphaForBearing(150), 1.85, 30])).mean);
    // above the canopy on the north rise, looking north-east at the snow-capped massif
    st.push((await take("mountains", "遠山與雪頂（東北，樹冠上方）", [30, 30, 45, alphaForBearing(45), 1.5, 12])).mean);
    st.push((await take("mountainsW", "遠景山脈（西南，樹冠上方）", [-30, 30, -30, alphaForBearing(225), 1.5, 12])).mean);
    await lab(page, "hideMinimap(false)");
    writeFileSync(`${shotDir}/cmp_forest_art.png`, await sheet(page, art, "Stage 2 美術特寫（SwiftShader 實際渲染，非 iPhone）", 3));
    const tiers: { png: Buffer; caption: string }[] = [];
    for (const t of ["low", "medium", "high"]) {
      await lab(page, `setTier('${t}')`);
      await zone("fRoad");
      await sleep(600);
      await settle(page);
      const c = (await snap(page)).status.counters;
      const f = await lab(page, "forestInfo()");
      tiers.push({ png: await shot(page, `${shotDir}/tier_${t}_fRoad.png`), caption: `${t}：DC ${c.drawCalls}／${Math.round(c.activeIndices / 3000)}k tris／樹 LOD ${f.vegetation?.lod.join("/")}／地被 ${f.vegetation?.visibleGround}` });
    }
    await lab(page, "setTier('medium')");
    writeFileSync(`${shotDir}/cmp_forest_tiers.png`, await sheet(page, tiers, "Stage 2 低／中／高畫質（石板路視點，SwiftShader）", 3));
    S.check("F17", "美術特寫與畫質對照（草地、蕨類／灌木、樹皮、天空雲層、遠山雪頂、低／中／高）", st.length === 7 && st.every((m) => m > 15 && m < 240) && tiers.length === 3, `特寫 ${st.length}：亮度 ${st.map((m) => m.toFixed(0)).join("/")}；畫質：${tiers.map((t) => t.caption).join("；")}`, "render-evidence");
  });

  await S.guard("F18", "資源共用：展示區與森林共用同一份岩石 GPU 貼圖；離開展示區（釋放）後森林仍完整可用", async () => {
    const isRock = (u: string) => /rock_face_03_(albedo|normal)/.test(u);
    await lab(page, "zone('showcase')");
    for (let i = 0; i < 1200; i++) {
      if ((await lab(page, "showcaseInfo()")).ready) break;
      await sleep(100);
    }
    await sleep(1500);
    await zone("fRocks");
    await settle(page);
    const both: any[] = (await lab(page, "textureRecords()")).filter((r: any) => isRock(r.url));
    const shared = both.filter((r) => r.shared).length;
    const gpuCopies = both.filter((r) => r.bytes > 0).length;
    // leave the showcase for a lab zone → its area is released; the forest keeps its alias (+1 ref)
    await lab(page, "zone('overview')");
    await sleep(1500);
    const after: any[] = (await lab(page, "textureRecords()")).filter((r: any) => isRock(r.url));
    await zone("fRocks");
    await settle(page);
    const png = await shot(page);
    const st = await regionStats(page, png, [0, 0.45, 1, 1]);
    const ready = await lab(page, "forestInfo().texturesReady");
    const jsErr = (await snap(page)).totals.jsErrors;
    result.textureSharing = { both, after };
    S.check("F18", "資源共用：展示區與森林共用同一份岩石 GPU 貼圖；離開展示區（釋放）後森林仍完整可用", both.length >= 4 && shared >= 2 && gpuCopies === 2 && after.length >= 2 && after.every((r) => r.loaded) && ready && st.mean > 15 && jsErr === 0, `同時駐留：rock_face_03 記錄 ${both.length}（共用 ${shared}、GPU 實體 ${gpuCopies}）；釋放展示區後：${after.length} 筆皆已載入 ${after.every((r) => r.loaded)}；森林貼圖就緒 ${ready}；畫面亮度 ${st.mean.toFixed(0)}；JS 錯誤 ${jsErr}`);
  });

  await S.guard("F19", "溪流水體：水面、引水渠、北側小瀑布、水花／水霧；查詢介面；離開森林時粒子停止", async () => {
    await zone("wWater");
    await settle(page);
    const f = await lab(page, "forestInfo()");
    const wi = f.water;
    const centre = await lab(page, "waterAt(28.4, -12)");
    const race = await lab(page, "waterAt(17.4, -3.8)");
    const dry = await lab(page, "waterAt(10, 20)");
    await sleep(1500);
    const alive = (await lab(page, "forestInfo()")).water?.particlesAlive ?? 0;
    const png = await shot(page, `${shotDir}/water_close.png`);
    const st = await regionStats(page, png, [0, 0.3, 1, 1]);
    await lab(page, "zone('overview')");
    await sleep(2500);
    const aliveOut = (await lab(page, "forestInfo()")).water?.particlesAlive ?? -1;
    result.water = { info: wi, centre, race, dry, alive, aliveOut };
    S.check("F19", "溪流水體：水面、引水渠、北側小瀑布、水花／水霧；查詢介面；離開森林時粒子停止", !!wi && wi.meshes === 3 && wi.drops.length === 3 && wi.drops.every((d: any) => d.height >= 0.3) && centre && centre.flow[1] < -0.9 && race?.body === "race" && dry === null && alive > 0 && aliveOut === 0 && st.mean > 15, wi ? `水體網格 ${wi.meshes}、三角形 ${wi.triangles}；落差 ${wi.drops.map((d: any) => d.height.toFixed(2) + " m").join("／")}；漣漪 ${wi.octaves} 階；粒子 ${alive}/${wi.particleCapacity}（離開後 ${aliveOut}）；溪中流向 (${centre?.flow.map((v: number) => v.toFixed(2)).join(", ")})、引水渠 ${race?.body}` : "無水體");
  });

  await S.guard("F20", "石橋、水車屋、遠景城堡與瀑布、護欄旗幟光束：建立、貼圖、碰撞、水車轉向、橋面查詢", async () => {
    await zone("wBridge");
    await settle(page);
    const f = await lab(page, "forestInfo()");
    const si = f.structures;
    const deck = await lab(page, "bridgeDeckAt(27.75, 4.5)");
    const off = await lab(page, "bridgeDeckAt(27.75 + 3, 4.5 - 6)");
    // the wheel angle is applied in the next frame's onBeforeRender (SwiftShader may render < 1 FPS):
    // wait until the rendered angle matches ω·t for each frozen time
    const TWO_PI = Math.PI * 2;
    const angleAt = async (t: number) => {
      await lab(page, `windFreeze(${t})`);
      const want = (si.wheelOmega * t) % TWO_PI;
      let a = NaN;
      for (let i = 0; i < 300; i++) {
        a = (await lab(page, "forestInfo()")).structures?.wheelAngle;
        if (Math.abs(a - want) < 1e-3) break;
        await sleep(100);
      }
      return a;
    };
    const a0 = await angleAt(10);
    const a1 = await angleAt(12);
    await lab(page, "windFreeze(null)");
    result.structures = { info: si, deck, off, a0, a1 };
    const turnedPositive = a1 - a0 > 0 || a1 - a0 < -Math.PI;
    S.check("F20", "石橋、水車屋、遠景城堡與瀑布、護欄旗幟光束：建立、貼圖、碰撞、水車轉向、橋面查詢", !!si && si.built && si.colliders >= 9 && deck > 3.5 && off === null && turnedPositive && si.wheelOmega > 0, si ? `${si.status}；網格 ${si.meshes}；三角形 ${Object.entries(si.triangles).map(([k, n]) => `${k} ${n}`).join("、")}；碰撞體 ${si.colliders}；橋面高 ${deck?.toFixed(2)}；水車 ω ${si.wheelOmega.toFixed(3)} rad/s（底部隨水流向東）、角度 ${a0?.toFixed(2)}→${a1?.toFixed(2)}；入口 (${si.entrance.x.toFixed(1)}, ${si.entrance.z.toFixed(1)})` : "未建立");
  });

  await S.guard("F21", "Stage 3 美術檢查：9 個新觀察點 + 溪流／石橋／水車屋各 8 方向（實際渲染）", async () => {
    await lab(page, "hideMinimap(true)");
    const views: { png: Buffer; caption: string }[] = [];
    const ids = ["wStream", "wWater", "wFall", "wBridge", "wBridgeSide", "wBridgeDeck", "wMill", "wWheel", "wCastle", "fRoad"];
    let ok = true;
    for (const id of ids) {
      await zone(id);
      await sleep(400);
      await settle(page);
      const png = await shot(page, `${shotDir}/stage3_${id}.png`);
      const s = await regionStats(page, png, [0, 0, 1, 1]);
      ok &&= s.mean > 15 && s.mean < 235;
      views.push({ png, caption: `${FOREST_VIEWS.find((v) => v.id === id)?.label}（亮度 ${s.mean.toFixed(0)}）` });
    }
    writeFileSync(`${shotDir}/cmp_stage3_views.png`, await sheet(page, views, "Stage 3 觀察點（SwiftShader 實際渲染，640×296，非 iPhone）", 3));
    await page.setViewportSize({ width: 400, height: 185 });
    const insideHits: string[] = [];
    for (const id of ["wStream", "wBridge", "wMill"]) {
      await zone(id);
      const dirs: { png: Buffer; caption: string }[] = [];
      for (let k = 0; k < 8; k++) {
        if (k) await lab(page, `rotateCamera(${Math.PI / 4})`);
        await settle(page);
        const png = await shot(page);
        const s = await regionStats(page, png, [0, 0, 1, 1]);
        const inside = await lab(page, "cameraInStructure()");
        if (inside) insideHits.push(`${id} ${k * 45}°`);
        ok &&= s.mean > 15 && s.mean < 240 && !inside;
        dirs.push({ png, caption: `${id} ${k * 45}°${inside ? "（鏡頭在建築內）" : ""}` });
      }
      writeFileSync(`${shotDir}/dirs3_${id}.png`, await sheet(page, dirs, `Stage 3 ${FOREST_VIEWS.find((v) => v.id === id)?.label} 8 方向`, 4));
    }
    await page.setViewportSize({ width: 640, height: 296 });
    await lab(page, "hideMinimap(false)");
    S.check("F21", "Stage 3 美術檢查：9 個新觀察點 + 溪流／石橋／水車屋各 8 方向（實際渲染）", ok, `觀察點 ${ids.length}、8 方向 3 組；鏡頭進入建築 ${insideHits.length ? insideHits.join("、") : "0"}；見 cmp_stage3_views.png、dirs3_*.png`, "render-evidence");
  });

  await S.guard("F13", "自由探索：小地圖點擊移動 6 處、8 方向旋轉，鏡頭不穿入地形、小地圖顯示", async () => {
    await zone("fRoad");
    const pts: [number, number][] = [[-40, -20], [-15, 40], [45, -40], [5, 35], [-36, -11], [60, 50]];
    let minC = Infinity, moved = 0;
    for (const [x, z] of pts) {
      if (await lab(page, `forestGoto(${x}, ${z})`)) moved++;
      await sleep(400);
      for (let k = 0; k < 8; k++) {
        await lab(page, `rotateCamera(${Math.PI / 4})`);
        await ev(page, "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
        minC = Math.min(minC, (await lab(page, "cameraClearance()")) ?? -1);
      }
    }
    const vis = await lab(page, "minimapVisible()");
    await lab(page, "zone('overview')");
    await settle(page);
    await sleep(400); // the minimap toggles on a 250 ms interval
    const hiddenNow = !(await lab(page, "minimapVisible()"));
    S.check("F13", "自由探索：小地圖點擊移動 6 處、8 方向旋轉，鏡頭不穿入地形、小地圖顯示", moved === pts.length && minC > 0.3 && vis && hiddenNow, `移動 ${moved}/${pts.length}；最小離地 ${minC.toFixed(2)} m；森林中小地圖 ${vis ? "顯示" : "未顯示"}、離開後 ${hiddenNow ? "隱藏" : "仍顯示"}`);
  });

  await S.guard("F14", "主要區域 8 方向實際渲染（密林、疏林、空地、丘陵、岩石、泥土支線；不挑角度）", async () => {
    const st: string[] = [];
    let ok = true;
    // 48 renders: smaller viewport (SwiftShader ≈ 2 min per 640×296 frame with full vegetation)
    await page.setViewportSize({ width: 400, height: 185 });
    for (const id of ["fDense", "fOpen", "fClearing", "fHills", "fRocks", "fTrail"]) {
      await zone(id);
      const dirs: { png: Buffer; caption: string }[] = [];
      for (let k = 0; k < 8; k++) {
        if (k) await lab(page, `rotateCamera(${Math.PI / 4})`);
        await settle(page);
        const png = await shot(page);
        const s = await regionStats(page, png, [0, 0, 1, 1]);
        ok &&= s.mean > 15 && s.mean < 235 && s.hf > 0.3;
        dirs.push({ png, caption: `${id} ${k * 45}°（亮度 ${s.mean.toFixed(0)}）` });
      }
      writeFileSync(`${shotDir}/dirs_${id}.png`, await sheet(page, dirs, `Stage 2 ${FOREST_VIEWS.find((v) => v.id === id)?.label} 8 方向（SwiftShader）`, 4));
      st.push(`${id} ✓`);
    }
    await page.setViewportSize({ width: 640, height: 296 });
    S.check("F14", "主要區域 8 方向實際渲染（密林、疏林、空地、丘陵、岩石、泥土支線；不挑角度）", ok, st.join("、"), "render-evidence");
  });

  if (RUN_SELFTEST) await S.guard("F15", "全世界路線一鍵自測（快速模式）：路線 12 區完成、無錯誤、資源回到基準", async () => {
    // same code path as on iPhone; smaller viewport for SwiftShader throughput
    await page.setViewportSize({ width: 400, height: 185 });
    await settle(page);
    const t0 = Date.now();
    await ev(page, "(window.__BTA__.lab.selfTest('world'), true)");
    let r: any = null;
    for (let i = 0; i < 60 * 60 * 2; i++) {
      await sleep(500);
      const p: string = await lab(page, "selfTestProgress()");
      if (i % 60 === 0) console.log(`  world self-test: ${p}`);
      r = await lab(page, "selfTestLast()");
      if (r && Date.parse(r.startedAt) >= t0 - 5000 && p.startsWith("自測完成")) break;
    }
    await page.setViewportSize({ width: 640, height: 296 });
    result.forestSelfTest = r;
    const route = (r?.samples ?? []).filter((x: any) => x.label.startsWith("route:"));
    const failed: string[] = r?.verdict?.failed ?? ["no result"];
    S.check("F15", "全世界路線一鍵自測（快速模式）：路線 12 區完成、無錯誤、資源回到基準", !!r && route.length === 12 && failed.length === 0, r ? `路線 ${route.length} 區：${route.map((x: any) => `${x.label.slice(6)} ${x.avgFps.toFixed(1)}FPS ${x.drawCalls}DC ${Math.round((x.triangles ?? 0) / 1000)}k`).join("、")}；未通過 ${failed.join(",") || "無"}（SwiftShader 模擬，FPS 不代表 iPhone）` : "無結果");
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
