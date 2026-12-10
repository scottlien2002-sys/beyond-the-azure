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
