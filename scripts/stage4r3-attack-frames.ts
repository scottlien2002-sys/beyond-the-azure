/**
 * Stage 4-R3 — phase-aligned attack frames for the software previewer: the same moments of A1 / A2 / A3 (by attack
 * progress u) from one full combo, written as a pose file for tools/asset-pipeline/render_poses.py.
 *   node --import tsx scripts/stage4r3-attack-frames.ts <out poses.json> [trace.json]
 */
import { writeFileSync } from "node:fs";
import { traceCombo, summarize } from "./stage4r3-attack-trace.ts";

export const MOMENTS: [string, number, string][] = [
  ["A1", 0.15, "A1 準備"], ["A1", 0.3, "A1 蓄力"], ["A1", 0.4, "A1 出刀"], ["A1", 0.47, "A1 命中"], ["A1", 0.56, "A1 收刀"], ["A1", 0.7, "A1 隨勢"],
  ["A2", 0.15, "A2 轉低"], ["A2", 0.32, "A2 蓄力"], ["A2", 0.42, "A2 上撩"], ["A2", 0.5, "A2 命中"], ["A2", 0.58, "A2 收刀"], ["A2", 0.74, "A2 隨勢"],
  ["A3", 0.2, "A3 舉劍"], ["A3", 0.42, "A3 蓄力"], ["A3", 0.5, "A3 下劈"], ["A3", 0.56, "A3 命中"], ["A3", 0.66, "A3 停頓"], ["A3", 0.86, "A3 回位"],
];

const base = traceCombo();
const times = MOMENTS.map(([id, u]) => {
  let best = base.rows[0]!;
  for (const r of base.rows) if (r.atk === id && Math.abs(r.u - u) < Math.abs((best.atk === id ? best.u : 9) - u)) best = r;
  return best.t;
});
const r = traceCombo({ grab: times });
const shots = r.shots.map((s, i) => ({ ...s, name: `${MOMENTS[i]![0]}_${String(i).padStart(2, "0")}` }));
writeFileSync(process.argv[2] ?? "/tmp/frames.json", JSON.stringify(shots));
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify({ summary: summarize(r.rows), rows: r.rows }));
console.log(shots.length, "frames", times.map((t) => t.toFixed(3)).join(" "));
