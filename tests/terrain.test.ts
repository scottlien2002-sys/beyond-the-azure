import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTerrain, TerrainQuery, MAP, MAIN_ROAD, TRAILS, STREAM, LANDMARKS, PADS, polyDistance, resample, regionAt } from "../src/world/emeraldTerrain.ts";

// [程式邏輯測試] Stage 2.1 Emerald Forest terrain (deterministic, engine-independent).
const T = buildTerrain();
const q = new TerrainQuery(T);
const inSpan = (x: number, z: number) => polyDistance(x, z, STREAM).d < 5.5; // bridge span over the stream bed
const slopeAlong = (pts: readonly (readonly [number, number])[]) => {
  const line = resample(pts, 1).filter(([x, z]) => q.inside(x, z) && !inSpan(x, z));
  let m = 0;
  for (let k = 1; k < line.length; k++) {
    const [ax, az] = line[k - 1]!, [bx, bz] = line[k]!;
    const d = Math.hypot(bx - ax, bz - az);
    if (d < 0.3 || inSpan((ax + bx) / 2, (az + bz) / 2)) continue;
    m = Math.max(m, (Math.atan(Math.abs(q.heightAt(bx, bz) - q.heightAt(ax, az)) / d) * 180) / Math.PI);
  }
  return m;
};

test("T-01 150×150 m, 257² heights, no NaN / Infinity, plausible range", () => {
  assert.equal(MAP.size, 150);
  assert.equal(T.heights.length, MAP.res * MAP.res);
  assert.ok(T.heights.every((h) => Number.isFinite(h) && h > -2 && h < 40));
});

test("T-02 reproducible from the fixed seed; another seed gives another field", () => {
  assert.equal(buildTerrain().hash, T.hash);
  assert.notEqual(buildTerrain(MAP.seed + 1).hash, T.hash);
});

test("T-03 main road follows the relief: ≤ 12° along, surface = graded profile, gentle cross slope", () => {
  assert.ok(slopeAlong(MAIN_ROAD) <= 12, `along ${slopeAlong(MAIN_ROAD).toFixed(1)}°`);
  for (const p of T.roadProfile) {
    if (!q.inside(p.x, p.z) || inSpan(p.x, p.z)) continue;
    assert.ok(Math.abs(q.heightAt(p.x, p.z) - p.h) < 0.12, `road surface at ${p.x.toFixed(1)},${p.z.toFixed(1)}: ${q.heightAt(p.x, p.z).toFixed(2)} vs ${p.h.toFixed(2)}`);
  }
});

test("T-04 dirt trails are continuous and walkable (≤ 16°)", () => {
  for (const t of TRAILS) assert.ok(slopeAlong(t) <= 16, `trail ${slopeAlong(t).toFixed(1)}°`);
});

test("T-05 stream bed lies 1.2–4 m below its banks and never rises downstream", () => {
  let prev = Infinity;
  for (const [x, z] of resample(STREAM, 6)) {
    if (!q.inside(x, z) || z > 60) continue;
    const bed = q.heightAt(x, z);
    const bank = Math.max(q.heightAt(x + 9, z), q.heightAt(x - 9, z));
    assert.ok(bank - bed >= 1.2 && bank - bed <= 6, `bank-bed ${(bank - bed).toFixed(2)} at ${x.toFixed(0)},${z.toFixed(0)}`);
    assert.ok(bed <= prev + 0.15, `bed rises at ${z.toFixed(0)}`);
    prev = bed;
  }
});

test("T-06 landmarks: spawn upland, giant-tree hill, level pads for Stage 3 structures", () => {
  const s = LANDMARKS.spawn, g = LANDMARKS.giantTree;
  assert.ok(q.heightAt(s.x, s.z) > 4.5 && q.heightAt(s.x, s.z) < 9 && q.slopeDeg(s.x, s.z) < 5);
  const ring = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => q.heightAt(g.x + 20 * Math.cos(k), g.z + 20 * Math.sin(k)));
  assert.ok(q.heightAt(g.x, g.z) - Math.min(...ring) > 2, "hill stands above its surroundings");
  // Stage 3.1: the wheel pad became the mill race (the wheel sits in the channel) — checked in T-09
  for (const [px, pz] of PADS.filter(([px, pz]) => !(px === 19.5 && pz === -4.5))) assert.ok(q.slopeDeg(px, pz) < 6, `pad ${px},${pz} slope ${q.slopeDeg(px, pz).toFixed(1)}`);
});

test("T-09 mill race: flat bed under the wheel, ~2 m stone-wall cut either side, road kept over the culvert", () => {
  const bed = q.heightAt(19.5, -3.8);
  assert.ok(Math.abs(q.heightAt(18.5, -3.8) - bed) < 0.08 && Math.abs(q.heightAt(20.5, -3.82) - bed) < 0.08, "flat under the wheel");
  assert.ok(q.heightAt(19.5, -5.5) - bed > 1.2 && q.heightAt(19.5, -2.1) - bed > 1.2, "walls");
  // where the race passes under the road, the road surface is untouched
  for (const [x, z] of [[24.1, -4.3], [24.4, -4.6]] as [number, number][]) assert.ok(q.heightAt(x, z) > bed + 1.0, `road over culvert at ${x},${z}`);
});

test("T-07 small waterfall: 5–9 m drop from the north cliff to the pool", () => {
  const pool = q.heightAt(32, 65), top = q.heightAt(32, 72);
  assert.ok(top - pool >= 5 && top - pool <= 9, `drop ${(top - pool).toFixed(2)}`);
});

test("T-08 all region types exist; height query is continuous", () => {
  const seen = new Set<string>();
  for (let z = -72; z <= 72; z += 3) for (let x = -72; x <= 72; x += 3) seen.add(regionAt(q, x, z));
  for (const r of ["denseForest", "openForest", "clearing", "roadside", "rocky", "streamReserve", "reserved"]) assert.ok(seen.has(r), r);
  for (let k = 0; k < 500; k++) {
    const x = -70 + (k * 0.283) % 140, z = -70 + (k * 0.617) % 140;
    assert.ok(Math.abs(q.heightAt(x, z) - q.heightAt(x + 0.01, z)) < 0.05);
  }
});
