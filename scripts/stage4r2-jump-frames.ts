/**
 * Stage 4-R2 — key frames of a jump for the side-by-side comparison: the same moments (by phase, not by clock) for
 * the Stage 4-R1 and the Stage 4-R2 jump. Writes a pose file for tools/asset-pipeline/render_poses.py.
 *   node --import tsx scripts/stage4r2-jump-frames.ts <out.json> <idle|walk|run> <r1|r2> [armed 0|1]
 */
import { writeFileSync } from "node:fs";
import { trace, type Row } from "./stage4r2-jump-trace.ts";

export const MOMENTS = ["站立", "預備最低點", "離地", "上升", "頂點", "下落", "觸地", "緩衝最低點", "恢復中", "恢復完成"] as const;

export function momentTimes(rows: Row[], jumpAt: number): number[] {
  const after = rows.filter((r) => r.t >= jumpAt - 1e-9);
  const first = (f: (r: Row) => boolean) => after.find(f)?.t ?? after[0]!.t;
  const air = (p: string) => p === "Rising" || p === "Apex" || p === "Falling";
  const tOff = first((r) => air(r.phase));
  const iOff = after.findIndex((r) => air(r.phase));
  const tLand = first((r) => r.phase === "Landing");
  const iLand = after.findIndex((r) => r.phase === "Landing");
  const pre = after.slice(0, Math.max(1, iOff)).filter((r) => r.phase !== "Grounded");
  const tLow = pre.reduce((a, r) => (r.hipY < a.hipY ? r : a), pre[0]!).t;
  const flight = after.slice(iOff, iLand);
  const apexR = flight.reduce((a, r) => (r.rootY > a.rootY ? r : a), flight[0]!);
  const rise = flight.find((r) => r.rootY >= apexR.rootY * 0.5)?.t ?? tOff;
  const fall = flight.filter((r) => r.t > apexR.t).find((r) => r.rootY <= apexR.rootY * 0.5)?.t ?? apexR.t;
  const land = after.slice(iLand).filter((r) => r.phase === "Landing" || r.phase === "Recovery");
  const tDeep = land.reduce((a, r) => (r.hipY < a.hipY ? r : a), land[0]!).t;
  const tDone = first((r, ) => r.t > tLand && r.phase === "Grounded");
  return [jumpAt - 0.05, tLow, tOff, rise, apexR.t, fall, tLand, tDeep, (tDeep + tDone) / 2, tDone + 0.05];
}

if (process.argv[1]?.endsWith("stage4r2-jump-frames.ts")) {
  const [, , out, kind, style, armed] = process.argv;
  const k = (kind ?? "idle") as "idle" | "walk" | "run";
  const st = (style ?? "r2") as "r1" | "r2";
  const a = armed === "1";
  const probe = trace(k, a, [], { style: st });
  const times = momentTimes(probe.rows, probe.jumpAt);
  const r = trace(k, a, times, { style: st });
  r.shots.forEach((s, i) => { s.name = `${k}${st}@${String(i).padStart(2, "0")}_${MOMENTS[i]}`; });
  writeFileSync(out ?? "/tmp/frames.json", JSON.stringify(r.shots));
  console.log(k, st, times.map((t) => (t - probe.jumpAt).toFixed(3)).join(" "));
}
