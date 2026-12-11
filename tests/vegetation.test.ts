import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTerrain, TerrainQuery, MAIN_ROAD, MAIN_ROAD_HALF, STREAM, polyDistance } from "../src/world/emeraldTerrain.ts";
import { scatterTrees, scatterGround, clearance, packPlants, unpackPlants } from "../src/world/emeraldScatter.ts";
import { generateTree, SPECIES, type Species } from "../src/world/treeGen.ts";

// [程式邏輯測試] Stage 2.2 vegetation distribution and tree geometry.
const q = new TerrainQuery(buildTerrain());
const trees = scatterTrees(q);
const ground = scatterGround(q, trees);

test("V-01 distribution is reproducible and packs losslessly", () => {
  assert.deepEqual(scatterTrees(q).slice(0, 20), trees.slice(0, 20));
  const back = unpackPlants(packPlants(trees));
  for (let i = 0; i < trees.length; i += 17) {
    assert.equal(back[i]!.kind, trees[i]!.kind);
    assert.equal(back[i]!.variant, trees[i]!.variant);
    assert.ok(Math.abs(back[i]!.scale - trees[i]!.scale) < 1e-4);
  }
});

test("V-02 trees: none on the road / trails / stream reserve / Stage 3 pads; all species present", () => {
  assert.ok(trees.length > 250, `trees ${trees.length}`);
  for (const t of trees) assert.ok(clearance(t.x, t.z) >= 2.2, `tree at ${t.x.toFixed(1)},${t.z.toFixed(1)}`);
  for (const s of Object.keys(SPECIES)) assert.ok(trees.some((t) => t.kind === s), s);
});

test("V-03 every plant sits on the terrain (no floating, no deep burial)", () => {
  for (const p of [...trees, ...ground.slice(0, 4000)]) {
    const h = q.heightAt(p.x, p.z);
    assert.ok(p.y <= h + 0.02 && p.y >= h - 0.6, `${p.kind} at ${p.x.toFixed(1)},${p.z.toFixed(1)}: y ${p.y.toFixed(2)} ground ${h.toFixed(2)}`);
  }
});

test("V-04 ground cover keeps off the stone road and the stream bed", () => {
  for (const p of ground) {
    assert.ok(polyDistance(p.x, p.z, MAIN_ROAD).d >= MAIN_ROAD_HALF + 0.4, `${p.kind} on the road`);
    assert.ok(polyDistance(p.x, p.z, STREAM).d >= 3, `${p.kind} in the stream bed`);
  }
});

test("V-05 tree geometry: finite, LOD triangle counts decrease, real structure (bark + cards)", () => {
  for (const s of Object.keys(SPECIES) as Species[]) {
    const g = [0, 1, 2].map((l) => generateTree(s, 1000, l as 0 | 1 | 2));
    for (const t of g) {
      assert.ok(t.positions.every(Number.isFinite));
      assert.ok(t.barkIndexCount > 0 && t.indices.length > t.barkIndexCount, "bark and foliage");
      assert.equal(t.wind.length / 4, t.positions.length / 3);
    }
    assert.ok(g[0]!.triangles > g[1]!.triangles && g[1]!.triangles > g[2]!.triangles, `${s} LOD tris ${g.map((t) => t.triangles).join("/")}`);
    assert.ok(g[0]!.triangles <= 6000, `${s} LOD0 ${g[0]!.triangles}`);
    const [lo, hi] = SPECIES[s].height;
    assert.ok(g[0]!.height >= lo && g[0]!.height <= hi);
  }
});

test("V-06 rocks: clear of roads / trails / stream / pads, grounded on the lowest footprint point, reproducible", async () => {
  const { buildTerrain, TerrainQuery } = await import("../src/world/emeraldTerrain.ts");
  const { scatterTrees, scatterRocks, clearance, footprintMin, ROCK_SINK } = await import("../src/world/emeraldScatter.ts");
  const q = new TerrainQuery(buildTerrain());
  const trees = scatterTrees(q);
  const t0 = performance.now();
  const rocks = scatterRocks(q, trees);
  const ms = performance.now() - t0;
  const by = (c: string) => rocks.filter((r) => r.cls === c).length;
  assert.ok(by("rockL") >= 10 && by("rockM") >= 40 && by("rockS") >= 80 && by("stump") >= 5, `counts L${by("rockL")} M${by("rockM")} S${by("rockS")} stump${by("stump")}`);
  for (const r of rocks) {
    assert.ok(Number.isFinite(r.x + r.y + r.z + r.size + r.rot));
    assert.ok(clearance(r.x, r.z) >= r.size * 0.5 + 0.6 - 1e-9, `rock on a path / reserve at ${r.x},${r.z}`);
    // base never above the lowest terrain point under the footprint → no floating edge
    assert.ok(r.y <= footprintMin(q, r.x, r.z, r.size * 0.5) - ROCK_SINK * Math.min(1.5, r.size) + 1e-6);
    assert.ok(q.heightAt(r.x, r.z) - r.y < r.size * 0.6 + 0.6, "rock sunk too deep");
  }
  const again = scatterRocks(q, trees);
  assert.deepEqual(again, rocks);
  assert.ok(ms < 4000, `scatter ${ms.toFixed(0)} ms`);
});

test("V-07 quality tiers: vegetation detail low ≤ medium ≤ high, medium = baseline, nothing removed from the map", async () => {
  const { QUALITY_TIERS } = await import("../src/lighting/qualityTiers.ts");
  const v = (t: "low" | "medium" | "high") => QUALITY_TIERS[t].vegetation;
  assert.deepEqual(v("medium"), { lodScale: 1, groundRadiusScale: 1 });
  assert.ok(v("low").lodScale < 1 && v("low").groundRadiusScale < 1 && v("low").groundRadiusScale >= 0.6);
  // high = medium vegetation (a larger radius pushed high over the 300k visible-triangle budget, F17)
  assert.ok(v("high").lodScale >= 1 && v("high").groundRadiusScale >= 1);
});

test("V-08 fixed art viewpoints: no tree within 5.5 m, no bush / fern within 1.6 m of the sight line", async () => {
  const { buildTerrain, TerrainQuery } = await import("../src/world/emeraldTerrain.ts");
  const { scatterTrees, scatterGround, viewCorridorDist } = await import("../src/world/emeraldScatter.ts");
  const q = new TerrainQuery(buildTerrain());
  const trees = scatterTrees(q);
  assert.ok(trees.every((t) => viewCorridorDist(t.x, t.z) >= 5.5));
  const g = scatterGround(q, trees);
  assert.ok(g.filter((p) => p.kind === "shrub" || p.kind === "fern").every((p) => viewCorridorDist(p.x, p.z) >= 1.6));
  assert.ok(trees.length > 300, `trees ${trees.length}`);
});

test("V-09 wildflowers / bank ferns: off paths, water, building pads and rocks; colour mix; reproducible", async () => {
  const { buildTerrain, TerrainQuery, MAIN_ROAD, MAIN_ROAD_HALF, STREAM, TRAILS, TRAIL_HALF, PADS, polyDistance } = await import("../src/world/emeraldTerrain.ts");
  const { scatterTrees, scatterRocks, scatterFlowers } = await import("../src/world/emeraldScatter.ts");
  const q = new TerrainQuery(buildTerrain());
  const trees = scatterTrees(q);
  const rocks = scatterRocks(q, trees);
  const t0 = performance.now();
  const f = scatterFlowers(q, trees, rocks);
  const ms = performance.now() - t0;
  const fl = f.filter((p) => p.kind === "flowers"), fe = f.filter((p) => p.kind === "fern");
  assert.ok(fl.length > 600 && fe.length > 150, `flowers ${fl.length} ferns ${fe.length}`);
  for (const p of f) {
    assert.ok(polyDistance(p.x, p.z, MAIN_ROAD).d >= MAIN_ROAD_HALF + 0.35);
    assert.ok(TRAILS.every((t) => polyDistance(p.x, p.z, t).d >= TRAIL_HALF + 0.25));
    assert.ok(polyDistance(p.x, p.z, STREAM).d >= 3.4);
    assert.ok(PADS.slice(0, 4).every(([px, pz, pr]) => Math.hypot(p.x - px, p.z - pz) >= pr));
    assert.ok(Math.abs(p.y - (q.heightAt(p.x, p.z) - 0.02)) < 1e-4 && Number.isFinite(p.y));
  }
  const share = [0, 1, 2].map((v) => fl.filter((p) => p.variant === v).length / fl.length);
  assert.ok(share[0]! > 0.3 && share[1]! > 0.25 && share[2]! > 0.07 && share[2]! < 0.25, share.join("/"));
  assert.deepEqual(scatterFlowers(q, trees, rocks), f);
  assert.ok(ms < 3000, `${ms.toFixed(0)} ms`);
});
