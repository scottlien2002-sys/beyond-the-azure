/**
 * Stage 1.4 — formal ground materials: browser tests + real-time renders.
 * Evidence: 瀏覽器模擬測試 + 實際渲染證據 (SwiftShader). NOT iPhone, NOT art acceptance.
 * Usage: tsx scripts/e2e-ground.ts [outJson] [outDir]
 */
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Suite, startServer, openLab, lab, ev, settle, shot, regionStats, pixels, sheet, loseAndRestore, hudValues, reportJson, snap, sleep, MB, BASE, type Rect } from "./lib/e2eKit.ts";
import { validateLabManifest, type LabManifest } from "../src/assets/labAssets.ts";
import { parseKtx2, DF_TRANSFER } from "../src/assets/ktx2Header.ts";
import { GROUND_CAMERAS, GROUND_ZONES, GROUND_SLOT_IDS } from "../src/lab/groundLayout.ts";

const out = process.argv[2] ?? "reports/stage1-4-ground-e2e.json";
const outDir = process.argv[3] ?? "reports/stage1-4";
const shotDir = `${outDir}/screens`;
const S = new Suite();
const server = startServer();
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), evidence: "瀏覽器模擬測試 + 實際渲染證據（SwiftShader）；非 iPhone、非美術驗收" };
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
  const manifest = JSON.parse(readFileSync("public/assets/ground/ground-assets.json", "utf8")) as LabManifest & { assets: (LabManifest["assets"][number] & { realSizeM: [number, number] })[] };

  // ---------- G01 assets, licence, KTX2 files ----------
  S.check("G01", "五種正式地表材質：合法來源（CC0）、授權紀錄完整、KTX2 15 張", (() => {
    const p = validateLabManifest(manifest, { requireKtx2: true });
    const ids = manifest.assets.map((a) => a.labId).sort().join(",");
    return p.length === 0 && manifest.assets.length === 5 && ids === Object.values(GROUND_SLOT_IDS).sort().join(",") && manifest.assets.every((a) => a.files.length === 3 && a.files.every((f) => f.ktx2));
  })(), manifest.assets.map((a) => `${a.labId}=${a.polyhavenId}（${a.authors.map((x) => x.name).join("/")}，${a.license}，${(a.realSizeM ?? []).join("×")} m）`).join("；"), "logic");

  // ---------- G03 PBR channel layout in the files ----------
  S.check("G03", "PBR 通道正確（Base Color sRGB；Normal、ORM 線性；1024² 完整 11 層 mip；檔案 SHA-256 一致）", (() => {
    return manifest.assets.every((a) => a.files.every((f) => {
      const buf = readFileSync(`public/${f.ktx2!.path}`);
      const info = parseKtx2(new Uint8Array(buf));
      const sha = createHash("sha256").update(buf).digest("hex");
      return sha === f.ktx2!.sha256 && info.levelCount === 11 && info.width === 1024 && info.transferFunction === (f.role === "albedo" ? DF_TRANSFER.SRGB : DF_TRANSFER.LINEAR);
    }));
  })(), "15 張 KTX2：UASTC、albedo sRGB、normal/ORM linear、11 層", "logic");

  const { browser, page, consoleErrors, pageErrors } = await openLab();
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
  const proj = (x: number, y: number, z: number) => ev<{ x: number; y: number; visible: boolean }>(page, `window.__BTA__.lab.projectPoint(${x}, ${y}, ${z})`);
  const box = async (x: number, y: number, z: number, r = 0.01): Promise<Rect> => {
    const p = await proj(x, y, z);
    return [p.x - r, p.y - r * 1.78, p.x + r, p.y + r * 1.78];
  };
  await ev(page, "window.__BTA__.lab.sunPreset('afternoon')");
  const before = { mem: await lab(page, "memory()"), counts: await lab(page, "sceneCounts()"), cache: (await lab(page, "metrics()")).cache.entries };

  // ---------- G02 load ----------
  await S.guard("G02", "進入地表區：15 張 KTX2 全部載入為壓縮格式、無後備、記憶體增加符合估算", async () => {
    const t0 = Date.now();
    await zone("gSamples");
    const ms = Date.now() - t0;
    const recs: any[] = await lab(page, "ktxRecords()");
    const ground = recs.filter((r) => r.url.includes("/ground-ktx2/"));
    const mem = await lab(page, "memory()");
    const delta = mem.materialTextureBytes - before.mem.materialTextureBytes;
    // Stage 2-R1: byte-identical files (same SHA-256 in lab-assets.json) reuse the lab's GPU texture → no new bytes
    const shared = ground.filter((r) => r.sharedGpu).length;
    const unit = ground.find((r) => !r.sharedGpu)?.gpuBytes ?? 0;
    const expect = (15 - shared) * unit;
    const ok = ground.length === 15 && ground.every((r) => r.container === "KTX2" && r.loaded && !r.usedFallback && r.compressed) && delta === expect;
    S.check("G02", "進入地表區：15 張 KTX2 全部載入為壓縮格式、無後備、記憶體增加符合估算", ok, `${ground.length} 張，格式 ${[...new Set(ground.map((r) => r.gpuFormat))].join(",")}；材質貼圖 +${MB(delta).toFixed(2)} MB（(15 − 共用 ${shared}) × ${MB(unit).toFixed(3)} MB）；進入耗時 ${ms} ms`);
    result.groundEnter = { ms, deltaBytes: delta, totalBytes: mem.totalBytes };
  });

  // ---------- G04 real-world scale ----------
  await S.guard("G04", "真實尺寸與 UV 比例（每種材質一次重複＝Poly Haven 實測尺寸，範圍合理）", async () => {
    const g = await lab(page, "groundInfo()");
    const ok = g.slots.length === 5 && g.slots.every((s: any) => s.realSizeM[0] >= 0.5 && s.realSizeM[0] <= 12 && s.realSizeM[1] >= 0.5 && s.realSizeM[1] <= 12);
    S.check("G04", "真實尺寸與 UV 比例（每種材質一次重複＝Poly Haven 實測尺寸，範圍合理）", ok, g.slots.map((s: any) => `${s.slot} ${s.realSizeM.map((v: number) => v.toFixed(2)).join("×")} m（4 m 樣本重複 ${(4 / s.realSizeM[0]).toFixed(2)} 次）`).join("；"));
  });

  // ---------- render evidence of all zones ----------
  const shots: Record<string, Buffer> = {};
  for (const z of GROUND_ZONES) {
    await zone(z.id);
    shots[z.id] = await shot(page, `${shotDir}/${z.id}.png`);
  }
  writeFileSync(`${shotDir}/cmp_ground_zones.png`, await sheet(page, GROUND_ZONES.map((z) => ({ png: shots[z.id]!, caption: z.label })), "Stage 1.4 地表材質（KTX2，太陽 B，遊戲色彩方案）", 2));

  // ---------- G05 far mipmaps ----------
  await S.guard("G05", "遠近 Mipmap 正常（遠處無閃爍：微小鏡頭移動前後差異小；遠處細節能量低於近處）", async () => {
    await zone("gField");
    const v = GROUND_CAMERAS.gField;
    const a = await shot(page);
    await lab(page, `lookAt(${v.target[0] + 0.03}, ${v.target[1]}, ${v.target[2]}, ${v.r}, ${v.alpha}, ${v.beta})`);
    await settle(page);
    const b = await shot(page);
    const far: Rect = [0.1, 0.18, 0.9, 0.32], near: Rect = [0.1, 0.75, 0.9, 0.95];
    const fa = await regionStats(page, a, far, b), na = await regionStats(page, a, near);
    S.check("G05", "遠近 Mipmap 正常（遠處無閃爍：微小鏡頭移動前後差異小；遠處細節能量低於近處）", fa.diff! < 6 && fa.hf < na.hf, `遠處 3 cm 位移 mean|Δ| ${fa.diff!.toFixed(2)}；細節能量 遠 ${fa.hf.toFixed(2)} / 近 ${na.hf.toFixed(2)}`);
  });

  // ---------- G06 grass ↔ dirt ----------
  await S.guard("G06", "草地與泥土自然過渡（綠色比例沿過渡帶漸變，無硬邊）", async () => {
    await zone("gBlend");
    const g = GROUND_ZONES[1]!;
    // mask boundary: u + 0.35 v ≈ 0.68 → sample across it along +u at v = 0.5
    const pts: number[] = [];
    const n = 24;
    for (let i = 0; i < n; i++) {
      const u = 0.3 + (0.5 * i) / (n - 1);
      const x = g.x - 7 + u * 14, z = g.z - 7 + 0.5 * 14;
      pts.push(greenRatio(await pixels(page, shots.gBlend!, await box(x, 0.01, z, 0.006), 1)));
    }
    const lo = Math.min(...pts), hi = Math.max(...pts);
    const a = lo + 0.1 * (hi - lo), b = lo + 0.9 * (hi - lo);
    const i0 = pts.findIndex((v) => v >= a), i1 = pts.findIndex((v) => v >= b);
    const widthM = Math.abs(i1 - i0) * (0.5 * 14) / (n - 1);
    S.check("G06", "草地與泥土自然過渡（綠色比例沿過渡帶漸變，無硬邊）", hi - lo > 0.015 && widthM >= 0.6, `綠色比例 ${lo.toFixed(3)} → ${hi.toFixed(3)}；10–90% 過渡寬度約 ${widthM.toFixed(2)} m`);
    result.blendProfile = pts;
  });

  // ---------- G07 rock ↔ moss ----------
  await S.guard("G07", "岩石與青苔自然過渡（巨石頂部較綠、側面露出岩石）", async () => {
    await zone("gRock");
    const p = await lab(page, "project('ground:boulder0')");
    const png = await shot(page);
    const top = greenRatio(await pixels(page, png, [p.x - p.r * 0.35, p.y - p.r * 1.1, p.x + p.r * 0.35, p.y - p.r * 0.55], 1));
    const side = greenRatio(await pixels(page, png, [p.x - p.r * 0.35, p.y + p.r * 0.25, p.x + p.r * 0.35, p.y + p.r * 0.7], 1));
    S.check("G07", "岩石與青苔自然過渡（巨石頂部較綠、側面露出岩石）", top > side + 0.004, `綠色比例 頂部 ${top.toFixed(3)} / 側面 ${side.toFixed(3)}`);
  });

  // ---------- G08 stone path ----------
  await S.guard("G08", "石板道路磨損（邊緣不規則漸變到泥土／草地、中央有磨損泥土）", async () => {
    await zone("gPath");
    const g = GROUND_ZONES[3]!;
    const png = shots.gPath!;
    const prof: number[] = [];
    for (let i = 0; i < 28; i++) {
      const x = g.x - 4 + (8 * i) / 27;
      prof.push((await regionStats(page, png, await box(x, 0.01, g.z - 2, 0.005))).hf);
    }
    const centre = (await regionStats(page, png, await box(g.x, 0.01, g.z - 2, 0.02))).mean;
    const side = (await regionStats(page, png, await box(g.x + 4.5, 0.01, g.z - 2, 0.02))).mean;
    const vari = Math.max(...prof) - Math.min(...prof);
    S.check("G08", "石板道路磨損（邊緣不規則漸變到泥土／草地、中央有磨損泥土）", vari > 0.5 && Math.abs(centre - side) > 1, `橫切面細節能量 ${Math.min(...prof).toFixed(2)}–${Math.max(...prof).toFixed(2)}；路中亮度 ${centre.toFixed(1)}／路旁 ${side.toFixed(1)}`);
  });

  // ---------- G09 anti-repetition ----------
  await S.guard("G09", "避免明顯重複（大面積草地：防重複層使週期性相關降低）", async () => {
    await zone("gField");
    const g = GROUND_ZONES[4]!;
    await lab(page, `lookAt(${g.x}, 0, ${g.z}, 40, -Math.PI/2, 0.35)`);
    await settle(page);
    const info = await lab(page, "groundInfo()");
    const real = info.slots.find((s: any) => s.slot === "grass").realSizeM[0] as number;
    const period = async () => {
      const png = await shot(page);
      // luminance along a world-space line across the field, sampled every 10 cm; autocorrelation at one texture period
      const xs: number[] = [];
      for (let i = 0; i < 200; i++) xs.push((await regionStats(page, png, await box(g.x - 10 + i * 0.1, 0.01, g.z, 0.002))).mean);
      const lag = Math.round(real / 0.1);
      const m = xs.reduce((a, b) => a + b, 0) / xs.length;
      let num = 0, den = 0;
      for (let i = 0; i < xs.length; i++) {
        den += (xs[i]! - m) ** 2;
        if (i + lag < xs.length) num += (xs[i]! - m) * (xs[i + lag]! - m);
      }
      return { corr: num / Math.max(1e-9, den), png };
    };
    await lab(page, "groundVariation(false)");
    await settle(page);
    const off = await period();
    writeFileSync(`${shotDir}/gField_variation_off.png`, off.png);
    await lab(page, "groundVariation(true)");
    await settle(page);
    const on = await period();
    writeFileSync(`${shotDir}/gField_variation_on.png`, on.png);
    writeFileSync(`${shotDir}/cmp_variation.png`, await sheet(page, [{ png: off.png, caption: "防重複層 關" }, { png: on.png, caption: "防重複層 開" }], "大面積草地俯視：防重複比較", 2));
    S.check("G09", "避免明顯重複（大面積草地：防重複層使週期性相關降低）", on.corr < off.corr - 0.05 || on.corr < 0.3, `一個貼圖週期（${real.toFixed(2)} m）的自相關：關 ${off.corr.toFixed(3)} → 開 ${on.corr.toFixed(3)}`);
    result.repetition = { off: off.corr, on: on.corr };
  });

  // ---------- G10 shadows on ground ----------
  await S.guard("G10", "地表接收陰影（巨石陰影落在草地上）", async () => {
    await zone("gRock");
    const sh = await lab(page, "shadowInfo()");
    const names: string[] = await lab(page, "casterNames()");
    S.check("G10", "地表接收陰影（巨石陰影落在草地上）", sh.ready && names.some((n) => n.startsWith("ground:boulder")) && !names.some((n) => n.startsWith("shadow:")), `${sh.label}；投射物 ${names.join(",")}`);
  });

  // ---------- G11 residency ----------
  await S.guard("G11", "區域資源釋放：離開地表區釋放全部材質與 GPU 貼圖；進出 5 次無增長", async () => {
    const counts: string[] = [];
    let ok = true;
    for (let i = 0; i < 5; i++) {
      await zone("natural");
      const m = await lab(page, "memory()");
      const c = (await lab(page, "metrics()")).cache.entries;
      const sc = await lab(page, "sceneCounts()");
      ok &&= m.materialTextureBytes === before.mem.materialTextureBytes && c === before.cache && sc.materials === before.counts.materials && sc.meshes === before.counts.meshes && sc.engineTextures === before.counts.engineTextures;
      counts.push(`#${i} 貼圖 ${MB(m.materialTextureBytes).toFixed(1)} MB 快取 ${c} 材質 ${sc.materials} 網格 ${sc.meshes} 引擎貼圖 ${sc.engineTextures}`);
      await zone("gBlend");
    }
    const g = await lab(page, "groundInfo()");
    S.check("G11", "區域資源釋放：離開地表區釋放全部材質與 GPU 貼圖；進出 5 次無增長", ok, `進入前 貼圖 ${MB(before.mem.materialTextureBytes).toFixed(1)} MB／快取 ${before.cache}／材質 ${before.counts.materials}／網格 ${before.counts.meshes}；${counts.join("；")}；建立 ${g.builds} 釋放 ${g.releases}`);
  });

  // ---------- G12 KTX2 original-mode unaffected ----------
  await S.guard("G12", "既有 PBR／KTX2 不受影響（Lab 9 張 KTX2 仍為壓縮格式）", async () => {
    await zone("natural");
    const recs: any[] = await lab(page, "ktxRecords()");
    S.check("G12", "既有 PBR／KTX2 不受影響（Lab 9 張 KTX2 仍為壓縮格式）", recs.length === 9 && recs.every((r) => r.container === "KTX2" && r.compressed), `${recs.length} 張 ${[...new Set(recs.map((r) => r.gpuFormat))].join(",")}`);
  });

  // ---------- G13 context lost ----------
  await S.guard("G13", "地表區 Context Lost 恢復 3 次（畫面一致）", async () => {
    await zone("gPath");
    const a = await shot(page);
    const d: number[] = [];
    for (let i = 0; i < 3; i++) {
      await loseAndRestore(page);
      for (let k = 0; k < 300; k++) {
        const recs: any[] = await lab(page, "ktxRecords()");
        if (recs.every((r) => r.loaded)) break;
        await sleep(100);
      }
      await settle(page);
      d.push((await regionStats(page, await shot(page), [0, 0, 1, 1], a)).diff!);
    }
    S.check("G13", "地表區 Context Lost 恢復 3 次（畫面一致）", d.every((x) => x < 1.5) && (await snap(page)).totals.naturalLost === 0, `mean|Δ| ${d.map((x) => x.toFixed(3)).join("/")}`);
  });

  // ---------- G14 HUD ----------
  await S.guard("G14", "HUD 與診斷報告一致（地表欄位）", async () => {
    const hud = await hudValues(page, "gr.");
    const j = await reportJson(page);
    const rep = j.lab?.groundHud ?? {};
    const keys = ["gr.state", "gr.assets", "gr.variation"];
    const bad = keys.filter((k) => hud[k] === undefined || hud[k] !== rep[k]);
    S.check("G14", "HUD 與診斷報告一致（地表欄位）", bad.length === 0, bad.length ? bad.map((k) => `${k}: "${hud[k]}" vs "${rep[k]}"`).join(" | ") : "3 欄位一致");
  });

  // ---------- G15 errors ----------
  await S.guard("G15", "無 JS Error、Promise Rejection、NaN、Infinity", async () => {
    const t = (await snap(page)).totals;
    S.check("G15", "無 JS Error、Promise Rejection、NaN、Infinity", pageErrors.length === 0 && consoleErrors.length === 0 && t.jsErrors === 0 && t.rejections === 0 && t.nonFinite === 0, `page ${pageErrors.length} console ${consoleErrors.length} js ${t.jsErrors} rej ${t.rejections} nan ${t.nonFinite}${consoleErrors.length ? "：" + consoleErrors.slice(0, 3).join(" | ") : ""}`);
  });

  result.base = BASE;
  await browser.close();
  exit = S.checks.length === 15 && S.checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  console.error("FATAL", e);
  result.fatal = String(e);
} finally {
  result.checks = S.checks;
  result.passed = S.checks.filter((c) => c.pass).length;
  result.total = 15;
  result.serverLog = server.log();
  writeFileSync(out, JSON.stringify(result, null, 2));
  server.proc.kill();
  console.log(`\n${result.passed}/15 ground checks passed → ${out}`);
  process.exit(exit);
}
