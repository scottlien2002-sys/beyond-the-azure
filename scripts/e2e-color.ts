/**
 * Stage 1.3 — cinematic colour / exposure / tone mapping: browser tests + fixed-camera renders.
 * Evidence: 瀏覽器模擬測試 + 實際渲染證據 (SwiftShader). NOT iPhone, NOT art acceptance.
 * Usage: tsx scripts/e2e-color.ts [outJson] [outDir]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { Suite, startServer, openLab, lab, ev, settle, shot, pixels, regionStats, sheet, loseAndRestore, toggleBackground, hudValues, reportJson, snap, sleep, MB, type Rect } from "./lib/e2eKit.ts";
import { COLOR_GRADES, DEFAULT_GAME_GRADE, frameStats, gradeVerdict, ART_TARGET_STATS, type FrameStats } from "../src/lighting/colorGrading.ts";

const out = process.argv[2] ?? "reports/stage1-3-color-e2e.json";
const outDir = process.argv[3] ?? "reports/stage1-3";
const shotDir = `${outDir}/screens`;
const S = new Suite();
const server = startServer();
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), evidence: "瀏覽器模擬測試 + 實際渲染證據（SwiftShader）；非 iPhone、非美術驗收", artTarget: ART_TARGET_STATS };
let exit = 1;

try {
  mkdirSync(shotDir, { recursive: true });
  const { browser, page, consoleErrors, pageErrors } = await openLab();
  const zone = async (z: string) => {
    await lab(page, `zone('${z}')`);
    if (z.startsWith("show")) {
      for (let i = 0; i < 1200; i++) {
        const s = await lab(page, "showcaseInfo()");
        if (s.error) throw new Error(s.error);
        if (s.active && s.ready) break;
        await sleep(100);
      }
    }
    await settle(page);
  };
  const grade = async (id: string, manual = true) => {
    await ev(page, `window.__BTA__.lab.setGrade('${id}', ${manual})`);
    await settle(page);
  };
  const proj = (x: number, y: number, z: number) => ev<{ x: number; y: number; visible: boolean }>(page, `window.__BTA__.lab.projectPoint(${x}, ${y}, ${z})`);
  const box = async (x: number, y: number, z: number, r = 0.012): Promise<Rect> => {
    const p = await proj(x, y, z);
    return [p.x - r, p.y - r * 1.78, p.x + r, p.y + r * 1.78];
  };

  // fixed comparison conditions: sun B, PCF default shadows, HDRI C
  await ev(page, "window.__BTA__.lab.sunPreset('afternoon')");
  await zone("sColor");

  // ---------- C01 / C02 ----------
  await S.guard("C01", "色彩方案切換實際套用到 Image Processing（Tone Mapping、Exposure、Contrast、Curves）", async () => {
    const rows: string[] = [];
    let ok = true;
    for (const g of COLOR_GRADES) {
      await grade(g.id);
      const ip = await lab(page, "ipState()");
      const ci = await lab(page, "colorInfo()");
      const good = Math.abs(ip.exposure - g.exposure) < 1e-9 && Math.abs(ip.contrast - g.contrast) < 1e-9 && ip.curves === !!g.curves && ip.toneMappingEnabled === true && ci.gradeId === g.id;
      ok &&= good;
      rows.push(`${g.id}: tm ${ip.toneMappingType}（${ci.toneMappingApplied}）exp ${ip.exposure} con ${ip.contrast} curves ${ip.curves}${good ? "" : " ✗"}`);
    }
    S.check("C01", "色彩方案切換實際套用到 Image Processing（Tone Mapping、Exposure、Contrast、Curves）", ok, rows.join("；"));
  });
  await S.guard("C02", "Tone Mapping 支援偵測（KHR PBR Neutral 實際可用或明確退回 ACES）", async () => {
    await grade("natural");
    const ci = await lab(page, "colorInfo()");
    const ip = await lab(page, "ipState()");
    const ok = ci.khrNeutralSupported ? ci.toneMappingApplied === "KHR PBR Neutral" && ip.toneMappingType !== 1 : ci.toneMappingApplied.startsWith("ACES");
    S.check("C02", "Tone Mapping 支援偵測（KHR PBR Neutral 實際可用或明確退回 ACES）", ok, `KHR Neutral 支援 ${ci.khrNeutralSupported}；套用 ${ci.toneMappingApplied}（type ${ip.toneMappingType}）`);
    result.khrNeutralSupported = ci.khrNeutralSupported;
  });

  // ---------- C03 fixed-camera candidate comparison ----------
  // S5 = neutrality check (grey card, white / black / chrome balls); the concept-art comparison uses
  // the natural Stage 1.6 showcase views only (a grey test floor and label panels are not a scene)
  const views: [string, string][] = [["sColor", "S5 色彩比較（中性灰卡）"], ["showcase", "S6 自然環境展示：全景"], ["showPath", "S6 石板路"], ["showRocks", "S6 岩石與青苔"]];
  const statViews = ["showcase", "showPath", "showRocks"];
  const shots: Record<string, Record<string, Buffer>> = {};
  const stats: Record<string, FrameStats & { verdict: ReturnType<typeof gradeVerdict> }> = {};
  await S.guard("C03", "固定鏡頭比較 4 組色彩方案（中性灰卡＋3 個自然展示鏡頭，實際渲染＋色調統計）", async () => {
    for (const [z] of views) {
      shots[z] = {};
      for (const g of COLOR_GRADES) {
        await grade(g.id);
        await zone(z);
        shots[z]![g.id] = await shot(page, `${shotDir}/${z}_${g.id}.png`);
      }
      writeFileSync(`${shotDir}/cmp_${z}.png`, await sheet(page, COLOR_GRADES.map((g) => ({ png: shots[z]![g.id]!, caption: g.label })), `色彩方案比較 — ${views.find((v) => v[0] === z)![1]}（同鏡頭、太陽 B、PCF 1024、IBL C）`, 2));
    }
    for (const g of COLOR_GRADES) {
      // statistics over the three natural views (whole frame, like the concept art measurement)
      const px: number[] = [];
      for (const z of statViews) for (const v of await pixels(page, shots[z]![g.id]!, [0, 0, 1, 1], 4)) px.push(v);
      const st = frameStats(px);
      stats[g.id] = { ...st, verdict: gradeVerdict(st, ART_TARGET_STATS) };
    }
    result.gradeStats = stats;
    const lines = COLOR_GRADES.map((g) => {
      const s = stats[g.id]!;
      return `${g.id}: 平均 ${s.meanL.toFixed(1)} p5 ${s.p5.toFixed(0)} p95 ${s.p95.toFixed(0)} 過曝 ${(s.clipped * 100).toFixed(2)}% 死黑 ${(s.crushed * 100).toFixed(2)}% 飽和 ${s.saturation.toFixed(3)} 亮/暗 R−B ${s.warmHighlights.toFixed(1)}/${s.warmShadows.toFixed(1)} 分數 ${s.verdict.score.toFixed(2)}${s.verdict.ok ? "" : "（" + s.verdict.violations.join("、") + "）"}`;
    });
    S.check("C03", "固定鏡頭比較 4 組色彩方案（中性灰卡＋3 個自然展示鏡頭，實際渲染＋色調統計）", Object.keys(stats).length === 4, `概念圖：平均 ${ART_TARGET_STATS.meanL} p5 ${ART_TARGET_STATS.p5} p95 ${ART_TARGET_STATS.p95} 飽和 ${ART_TARGET_STATS.saturation}；${lines.join("｜")}`, "render-evidence");
  });

  // ---------- C04 default grade passes limits ----------
  await S.guard("C04", `暫定預設 ${DEFAULT_GAME_GRADE} 通過美術限制（過曝 ≤1%、死黑 ≤2%、亮部偏暖、飽和度不過高）`, async () => {
    const s = stats[DEFAULT_GAME_GRADE]!;
    const best = COLOR_GRADES.filter((g) => g.id !== "baseline" && stats[g.id]!.verdict.ok).sort((a, b) => stats[a.id]!.verdict.score - stats[b.id]!.verdict.score)[0];
    result.bestByScore = best?.id ?? null;
    S.check("C04", `暫定預設 ${DEFAULT_GAME_GRADE} 通過美術限制（過曝 ≤1%、死黑 ≤2%、亮部偏暖、飽和度不過高）`, s.verdict.ok, `${s.verdict.violations.join("、") || "無違規"}；統計最接近概念圖且合格：${best?.id ?? "無"}`);
  });

  // ---------- C05 warm light / cool shadow ----------
  await grade(DEFAULT_GAME_GRADE);
  await zone("sColor");
  const base = await shot(page, `${shotDir}/default_sColor.png`);
  await S.guard("C05", "暖色陽光／冷色陰影（受光地面比陰影地面更偏暖）", async () => {
    const si = await lab(page, "sunInfo()");
    const d = si.direction as number[];
    // shadow of the rock block (92−3.2, 1.2), sampled 0.35 m behind it along the light
    const hz = Math.hypot(d[0]!, d[2]!);
    const sh = await box(88.8 + (d[0]! / hz) * 0.9, 0.01, 1.2 + (d[2]! / hz) * 0.9, 0.006);
    const lit = await box(88.8 - (d[0]! / hz) * 1.6, 0.01, 1.2 - (d[2]! / hz) * 1.6, 0.006);
    const a = await pixels(page, base, sh, 1);
    const b = await pixels(page, base, lit, 1);
    const rb = (p: number[]) => {
      let t = 0, n = 0;
      for (let i = 0; i < p.length; i += 4) {
        t += p[i]! - p[i + 2]!;
        n++;
      }
      return t / Math.max(1, n);
    };
    const warmLit = rb(b), warmShadow = rb(a);
    S.check("C05", "暖色陽光／冷色陰影（受光地面比陰影地面更偏暖）", warmLit > warmShadow + 2, `受光地面 R−B ${warmLit.toFixed(1)}；陰影地面 R−B ${warmShadow.toFixed(1)}`);
  });

  // ---------- C06 highlight roll-off ----------
  await S.guard("C06", "高光過渡（白球受光面與鉻球不大面積過曝）", async () => {
    const w = await lab(page, "project('shadow:color:white')");
    const c = await lab(page, "project('shadow:color:chrome')");
    const rw: Rect = [w.x - w.r * 0.7, w.y - w.r * 1.2, w.x + w.r * 0.7, w.y + w.r * 1.2];
    const rc: Rect = [c.x - c.r * 0.7, c.y - c.r * 1.2, c.x + c.r * 0.7, c.y + c.r * 1.2];
    const sw = await regionStats(page, base, rw);
    const sc = await regionStats(page, base, rc);
    S.check("C06", "高光過渡（白球受光面與鉻球不大面積過曝）", sw.clippedFrac < 0.05 && sc.clippedFrac < 0.12, `白球：過曝像素 ${(sw.clippedFrac * 100).toFixed(1)}%、最高 ${sw.max.toFixed(0)}；鉻球：過曝 ${(sc.clippedFrac * 100).toFixed(1)}%（反射天空太陽，允許小面積）`);
  });

  // ---------- C07 shadow detail ----------
  await S.guard("C07", "暗部保留細節（黑球不死黑、陰影中的岩石仍有紋理）", async () => {
    const k = await lab(page, "project('shadow:color:black')");
    const rk: Rect = [k.x - k.r * 0.6, k.y - k.r * 1.0, k.x + k.r * 0.6, k.y + k.r * 1.0];
    const px = await pixels(page, base, rk, 1);
    const st = frameStats(px);
    // rock block: shaded (−X/−Z side away from sun B) vs lit face texture energy
    const rock = await lab(page, "project('shadow:color:rock')");
    const left: Rect = [rock.x - rock.r * 0.75, rock.y - rock.r * 0.3, rock.x - rock.r * 0.15, rock.y + rock.r * 0.5];
    const right: Rect = [rock.x + rock.r * 0.15, rock.y - rock.r * 0.3, rock.x + rock.r * 0.75, rock.y + rock.r * 0.5];
    const a = await regionStats(page, base, left), b = await regionStats(page, base, right);
    const darker = a.mean < b.mean ? a : b, brighter = a.mean < b.mean ? b : a;
    S.check("C07", "暗部保留細節（黑球不死黑、陰影中的岩石仍有紋理）", st.crushed < 0.1 && st.p50 > 8 && darker.hf > brighter.hf * 0.35, `黑球 中位亮度 ${st.p50.toFixed(1)}、≤6 的像素 ${(st.crushed * 100).toFixed(1)}%；岩石暗面細節能量 ${darker.hf.toFixed(2)}／亮面 ${brighter.hf.toFixed(2)}`);
  });

  // ---------- C08 bloom is subtle ----------
  await S.guard("C08", "Bloom 適量（與無 Bloom 相比整體差異小、不增加過曝）", async () => {
    const g = COLOR_GRADES.find((x) => x.id === DEFAULT_GAME_GRADE && x.bloom) ?? COLOR_GRADES.find((x) => x.bloom)!;
    // bloom is an option (high quality tier only since Stage 1.5): evaluate it explicitly enabled
    await ev(page, "window.__BTA__.lab.setPost({ bloomAllowed: true })");
    await grade(g.id);
    await zone("sColor");
    const withB = await shot(page, `${shotDir}/bloom_on_${g.id}.png`);
    await ev(page, "window.__BTA__.lab.setPost({ bloomAllowed: false })");
    await settle(page);
    const noB = await shot(page, `${shotDir}/bloom_off_${g.id}.png`);
    const all = await regionStats(page, withB, [0, 0, 1, 1], noB);
    const s1 = frameStats(await pixels(page, withB, [0, 0, 1, 1], 3)), s0 = frameStats(await pixels(page, noB, [0, 0, 1, 1], 3));
    S.check("C08", "Bloom 適量（與無 Bloom 相比整體差異小、不增加過曝）", all.diff! < 6 && s1.clipped <= s0.clipped + 0.005, `${g.id}：mean|Δ| ${all.diff!.toFixed(2)}；過曝 ${(s0.clipped * 100).toFixed(2)}% → ${(s1.clipped * 100).toFixed(2)}%`);
  });

  // ---------- C09 pipeline lifecycle / 20 switches ----------
  await S.guard("C09", "後處理管線生命週期（20 次切換，無 RT 增長；無 Bloom 時不建立管線）", async () => {
    await grade("baseline");
    const m0 = await lab(page, "memory()");
    const c0 = await lab(page, "sceneCounts()");
    const i0 = await lab(page, "colorInfo()");
    const ids = COLOR_GRADES.map((g) => g.id);
    for (let i = 0; i < 20; i++) await grade(ids[i % ids.length]!);
    await grade("baseline");
    const m1 = await lab(page, "memory()");
    const c1 = await lab(page, "sceneCounts()");
    const i1 = await lab(page, "colorInfo()");
    const ok = !i1.pipelineActive && m1.renderTargetBytes === m0.renderTargetBytes && c1.engineTextures === c0.engineTextures && i1.pipelineBuilds - i0.pipelineBuilds === i1.pipelineDisposals - i0.pipelineDisposals;
    S.check("C09", "後處理管線生命週期（20 次切換，無 RT 增長；無 Bloom 時不建立管線）", ok, `管線 建立 ${i1.pipelineBuilds - i0.pipelineBuilds}／釋放 ${i1.pipelineDisposals - i0.pipelineDisposals}；RT ${MB(m0.renderTargetBytes).toFixed(2)} → ${MB(m1.renderTargetBytes).toFixed(2)} MB；引擎貼圖 ${c0.engineTextures} → ${c1.engineTextures}`);
  });

  // ---------- C10 FXAA ----------
  await S.guard("C10", "FXAA 可開關（管線建立／釋放正確），邊緣品質不低於原生 MSAA（高頻能量 ≤ +5%）", async () => {
    await grade("baseline");
    await zone("sEdge");
    const p = await lab(page, "project('shadow:edge:pole')");
    const r: Rect = [p.x - 0.06, p.y - 0.25, p.x + 0.06, p.y + 0.25];
    const off = await shot(page);
    await ev(page, "window.__BTA__.lab.setPost({ fxaa: true })");
    await settle(page);
    const on = await shot(page, `${shotDir}/fxaa_on.png`);
    const info = await lab(page, "colorInfo()");
    await ev(page, "window.__BTA__.lab.setPost({ fxaa: false })");
    await settle(page);
    const a = await regionStats(page, off, r), b = await regionStats(page, on, r, off);
    const full = (await regionStats(page, on, [0, 0, 1, 1], off)).diff!;
    S.check("C10", "FXAA 可開關（管線建立／釋放正確），邊緣品質不低於原生 MSAA（高頻能量 ≤ +5%）", info.pipelineActive && info.fxaa && full > 0.02 && b.hf <= a.hf * 1.05 && !(await lab(page, "colorInfo()")).pipelineActive, `全畫面 mean|Δ| ${full.toFixed(3)}（FXAA 實際改變畫面）；柱子邊緣高頻能量 原生 MSAA ${a.hf.toFixed(3)} → FXAA（管線內無 MSAA）${b.hf.toFixed(3)}（${((b.hf / a.hf - 1) * 100).toFixed(1)}%）；FXAA 時管線 ${info.pipelineActive}`);
  });

  // ---------- C11 / C12 robustness ----------
  await S.guard("C11", "Context Lost 恢復 3 次（Bloom 管線使用中，畫面一致）", async () => {
    await ev(page, "window.__BTA__.lab.setPost({ bloomAllowed: true })");
    await grade(COLOR_GRADES.find((g) => g.bloom)!.id);
    await zone("sColor");
    const a = await shot(page);
    const diffs: number[] = [];
    for (let i = 0; i < 3; i++) {
      await loseAndRestore(page);
      diffs.push((await regionStats(page, await shot(page), [0, 0, 1, 1], a)).diff!);
    }
    const t = (await snap(page)).totals;
    await ev(page, "window.__BTA__.lab.setPost({ bloomAllowed: false })");
    S.check("C11", "Context Lost 恢復 3 次（Bloom 管線使用中，畫面一致）", diffs.every((d) => d < 1.5) && t.naturalLost === 0, `mean|Δ| ${diffs.map((d) => d.toFixed(3)).join("/")}；自然遺失 ${t.naturalLost}`);
  });
  await S.guard("C12", "背景切換後色彩與管線正常", async () => {
    const a = await shot(page);
    await toggleBackground(page);
    const b = await shot(page);
    const d = (await regionStats(page, b, [0, 0, 1, 1], a)).diff!;
    S.check("C12", "背景切換後色彩與管線正常", d < 1, `mean|Δ| ${d.toFixed(3)}`);
  });

  // ---------- C13 area defaults ----------
  await S.guard("C13", "區域預設：Lab／Shadow 測試區用中性基準、S5 用遊戲色彩；手動選擇會保留，「依區域自動」可還原", async () => {
    await ev(page, "window.__BTA__.lab.shadowCmd('gradeAuto:')");
    await zone("natural");
    const a = (await lab(page, "colorInfo()")).gradeId;
    await zone("sColor");
    const b = (await lab(page, "colorInfo()")).gradeId;
    await ev(page, "window.__BTA__.lab.shadowCmd('grade:fantasy')");
    await zone("natural");
    const c = (await lab(page, "colorInfo()")).gradeId;
    await ev(page, "window.__BTA__.lab.shadowCmd('gradeAuto:')");
    const d = (await lab(page, "colorInfo()")).gradeId;
    S.check("C13", "區域預設：Lab／Shadow 測試區用中性基準、S5 用遊戲色彩；手動選擇會保留，「依區域自動」可還原", a === "baseline" && b === DEFAULT_GAME_GRADE && c === "fantasy" && d === "baseline", `Lab ${a}、S5 ${b}、手動後 Lab ${c}、還原 ${d}`);
  });

  // ---------- C14 HUD / report ----------
  await S.guard("C14", "HUD 與診斷報告一致（色彩欄位）", async () => {
    const hud = await hudValues(page, "cg.");
    const j = await reportJson(page);
    const rep = j.lab?.colorHud ?? {};
    const keys = ["cg.grade", "cg.tone", "cg.expo", "cg.curves", "cg.bloom", "cg.post"];
    const bad = keys.filter((k) => hud[k] === undefined || hud[k] !== rep[k]);
    S.check("C14", "HUD 與診斷報告一致（色彩欄位）", bad.length === 0 && !!j.lab?.color, bad.length ? bad.map((k) => `${k}: "${hud[k]}" vs "${rep[k]}"`).join(" | ") : `${keys.length} 欄位一致`);
  });

  // ---------- C15 errors ----------
  await S.guard("C15", "無 JS Error、Promise Rejection、NaN、Infinity", async () => {
    const t = (await snap(page)).totals;
    S.check("C15", "無 JS Error、Promise Rejection、NaN、Infinity", pageErrors.length === 0 && consoleErrors.length === 0 && t.jsErrors === 0 && t.rejections === 0 && t.nonFinite === 0, `page ${pageErrors.length} console ${consoleErrors.length} js ${t.jsErrors} rej ${t.rejections} nan ${t.nonFinite}${consoleErrors.length ? "：" + consoleErrors.slice(0, 3).join(" | ") : ""}`);
  });

  result.finalMemory = (await lab(page, "memory()")).totalBytes;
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
  console.log(`\n${result.passed}/15 colour checks passed → ${out}`);
  process.exit(exit);
}
