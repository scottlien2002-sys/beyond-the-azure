import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTerrain, TerrainQuery, MAIN_ROAD, polyDistance, resample } from "../src/world/emeraldTerrain.ts";
import { WaterQuery } from "../src/world/emeraldWater.ts";
import { buildBridge, bridgeDeckHeightAt, deckY, intradosY, BRIDGE } from "../src/world/bridgeGeom.ts";
import { faceNormalBabylon, dot, type MeshKit, type V3 } from "../src/world/meshKit.ts";

// [程式邏輯測試] Stage 3.2–3.4 structures (engine-independent).
const q = new TerrainQuery(buildTerrain());
const w = new WaterQuery(q);
const B = buildBridge(q, w);
const f = B.frame;

/** share of faces whose Babylon front normal agrees with the stored vertex normal */
const coherent = (k: MeshKit) => {
  let ok = 0;
  for (let i = 0; i < k.triangles; i++) {
    const v = k.indices[i * 3]!;
    if (dot(faceNormalBabylon(k, i), [k.normals[v * 3]!, k.normals[v * 3 + 1]!, k.normals[v * 3 + 2]!]) > 0) ok++;
  }
  return ok / Math.max(1, k.triangles);
};

test("S-01 bridge: finite, coherent faces, real block counts, triangle budget", () => {
  for (const k of [B.stone, B.deck, B.wood, B.mortar]) {
    assert.ok(k.finite());
    assert.ok(coherent(k) > 0.999, `coherent ${coherent(k)}`);
  }
  // ≥ 21 voussoirs + coursed spandrel / wing blocks + kerbs + pillars (every stone its own block)
  assert.ok(B.stone.triangles / 12 > 120, `blocks ≈ ${(B.stone.triangles / 12).toFixed(0)}`);
  const tris = B.stone.triangles + B.deck.triangles + B.wood.triangles + B.mortar.triangles;
  assert.ok(tris < 14000, `bridge triangles ${tris}`);
  const lo = buildBridge(q, w, 1);
  const tl = lo.stone.triangles + lo.deck.triangles + lo.wood.triangles + lo.mortar.triangles;
  assert.ok(tl < tris * 0.75, `LOD1 ${tl}`);
});

test("S-02 bridge: deck continuous with the road, arch clears the water, footings reach the bed", () => {
  // deck ends meet the graded road (no step)
  for (const u of [-BRIDGE.halfLen, BRIDGE.halfLen]) {
    const x = f.cx + f.ux * u, z = f.cz + f.uz * u;
    assert.ok(Math.abs(deckY(f, u) - q.heightAt(x, z)) < 0.12, `end step ${(deckY(f, u) - q.heightAt(x, z)).toFixed(3)} at u=${u}`);
    // each deck end lands on its levelled bridge-head pad, which the stone road crosses
    assert.ok(q.slopeDeg(x, z) < 6, `head pad slope ${q.slopeDeg(x, z).toFixed(1)}`);
    const d = polyDistance(x, z, resample(MAIN_ROAD, 1)).d;
    assert.ok(d < 3.0 + 1.5, `deck end ${d.toFixed(2)} m from the road centre (pad r 3 + road half 1.5)`);
  }
  // gentle hump (≤ 12° anywhere)
  for (let u = -BRIDGE.halfLen; u < BRIDGE.halfLen; u += 0.25) assert.ok(Math.abs(deckY(f, u + 0.25) - deckY(f, u)) / 0.25 < Math.tan((12 * Math.PI) / 180));
  // arch: crown above the water, springings at the waterline
  assert.ok(intradosY(f, 0) - f.water > 1.1, `crown clearance ${(intradosY(f, 0) - f.water).toFixed(2)}`);
  assert.ok(Math.abs(intradosY(f, BRIDGE.springHalf) - f.springY) < 0.05);
  // walkable query
  assert.ok(Math.abs(bridgeDeckHeightAt(f, f.cx, f.cz)! - deckY(f, 0)) < 1e-6);
  assert.equal(bridgeDeckHeightAt(f, f.cx + f.vx * 3, f.cz + f.vz * 3), null);
  assert.ok(B.colliders.filter((c) => c.kind === "rail").length === 2 && B.colliders.filter((c) => c.kind === "pillar").length === 4);
  // nothing floats: the lowest stone reaches below the water / ground at the springings
  const ys = B.stone.positions.filter((_, i) => i % 3 === 1);
  assert.ok(Math.min(...ys) < f.springY - 0.3);
});

import { buildMill, buildWheel, MILL, WHEEL, wheelAxleY, raceLevelAtX } from "../src/world/millGeom.ts";
const Mm = buildMill(q);
const centre: V3 = [(MILL.x0 + MILL.x1) / 2, Mm.floorY + 1.5, (MILL.z0 + MILL.z1) / 2];
const facing = (k: MeshKit, test: (n: V3, c: V3) => boolean) => {
  let ok = 0;
  for (let i = 0; i < k.triangles; i++) {
    const n = faceNormalBabylon(k, i);
    const c: V3 = [0, 0, 0];
    for (let j = 0; j < 3; j++) for (let a = 0; a < 3; a++) c[a]! += k.positions[k.indices[i * 3 + j]! * 3 + a]! / 3;
    if (test(n, c)) ok++;
  }
  return ok / Math.max(1, k.triangles);
};

test("M-01 mill: finite, coherent, budgets; plaster / glass face out, roof faces up", () => {
  for (const k of [Mm.stone, Mm.plaster, Mm.timber, Mm.roof, Mm.glass]) {
    assert.ok(k.finite());
    assert.ok(coherent(k) > 0.999);
  }
  const out = (n: V3, c: V3) => n[0] * (c[0] - centre[0]) + n[2] * (c[2] - centre[2]) > 0;
  assert.ok(facing(Mm.plaster, out) > 0.99, `plaster outward ${facing(Mm.plaster, out)}`);
  assert.ok(facing(Mm.glass, out) > 0.99, `glass outward ${facing(Mm.glass, out)}`);
  // every slate course (2 slopes × 14 courses × 2 triangles) faces up and out of its slope; the
  // course butts face down-slope (seen from the eaves), never into the roof
  const upOut = Math.round(facing(Mm.roof, (n, c) => n[1] > 0.3 && n[2] * (c[2] - centre[2]) > 0) * Mm.roof.triangles);
  assert.ok(upOut >= 56, `roof courses up/out ${upOut}`);
  const inward = Math.round(facing(Mm.roof, (n, c) => n[1] > 0.3 && n[2] * (c[2] - centre[2]) < -1e-6) * Mm.roof.triangles);
  assert.equal(inward, 0);
  const tris = [Mm.stone, Mm.plaster, Mm.timber, Mm.roof, Mm.glass].reduce((t, k) => t + k.triangles, 0);
  assert.ok(tris < 26000, `mill triangles ${tris}`);
  const lo = buildMill(q, 1);
  const tl = [lo.stone, lo.plaster, lo.timber, lo.roof, lo.glass].reduce((t, k) => t + k.triangles, 0);
  assert.ok(tl < tris * 0.6, `mill LOD1 ${tl} vs ${tris}`);
  assert.ok(Mm.windows.length >= 5 && Mm.colliders.some((c) => c.kind === "house"));
});

test("M-02 mill grounding and proportions: plinth reaches the ground / race bed, 45° roof, chimney above the ridge", () => {
  const ys = Mm.stone.positions.filter((_, i) => i % 3 === 1);
  assert.ok(Math.min(...ys) <= raceLevelAtX(MILL.x0) - 0.5, "plinth / race wall reaches the race bed");
  for (const [x, z] of [[MILL.x0, MILL.z0], [MILL.x1, MILL.z0]] as [number, number][]) assert.ok(Mm.floorY - q.heightAt(x, z) > 0.2 && Mm.floorY - q.heightAt(x, z) < 1.0, "floor on the plinth, not floating");
  assert.ok(Math.abs(Mm.ridgeY - Mm.eaveY - (MILL.z1 - MILL.z0) / 2) < 1e-6, "45° roof");
  assert.ok(Mm.chimneyTop[1] > Mm.ridgeY + 0.6);
  assert.ok(Mm.eaveY - Mm.floorY >= 2.8 && Mm.eaveY - Mm.floorY <= 3.4);
});

test("M-03 wheel: pivot on the axle in the race, dips into the water, turns with the flow, clears walls", () => {
  const W = buildWheel();
  assert.ok(W.wood.finite() && W.iron.finite());
  const [ax, ay, az] = W.axle;
  assert.equal(ax, WHEEL.x);
  assert.ok(Math.abs(ay - wheelAxleY()) < 1e-9);
  const water = raceLevelAtX(WHEEL.x);
  assert.ok(ay - WHEEL.radius < water - 0.2 && ay - WHEEL.radius > water - 0.6, "paddles dip 0.2–0.6 m into the race");
  // bottom-of-wheel velocity along the race flow (+X)
  const vBottomX = W.omega * WHEEL.radius;
  assert.ok(vBottomX > 0 && W.omega < 0.6);
  // the wheel (radius + paddle) stays inside the channel walls and clear of the house wall
  const zs = W.wood.positions.filter((_, i) => i % 3 === 2).map((z) => z + az);
  assert.ok(Math.max(...zs) < WHEEL.z + 0.75 && Math.min(...zs) > MILL.z1 + 0.05, `wheel z ${Math.min(...zs).toFixed(2)}…${Math.max(...zs).toFixed(2)}`);
  // radial extent: the local wood vertices stay within radius + paddle tip
  let rmax = 0;
  for (let i = 0; i < W.wood.positions.length; i += 3) rmax = Math.max(rmax, Math.hypot(W.wood.positions[i]!, W.wood.positions[i + 1]!));
  assert.ok(rmax <= WHEEL.radius + 0.1);
  // the race bed under the wheel is below the paddle tips (no clipping into the ground)
  assert.ok(q.heightAt(WHEEL.x, WHEEL.z) < ay - WHEEL.radius - 0.05, "bed below the paddles");
});

import { buildCrag, buildCastle, buildGreatFall, CASTLE_SITE, cragHeight, TO_FOREST } from "../src/world/castleGeom.ts";
import { landscapeHeight } from "../src/world/emeraldLandscape.ts";

test("C-01 castle / crag / great fall: finite, budgets, outward faces, on the plateau outside the map", () => {
  const crag = buildCrag(), castle = buildCastle(), lo = buildCastle(1);
  assert.ok(crag.finite() && castle.finite());
  assert.ok(Math.hypot(CASTLE_SITE.x, CASTLE_SITE.z) > 1000 && Math.abs(CASTLE_SITE.x) > 75, "outside the playable map");
  assert.ok(castle.triangles < 9000 && lo.triangles < castle.triangles * 0.7, `castle ${castle.triangles} / LOD1 ${lo.triangles}`);
  assert.ok(crag.triangles < 2500);
  // crag faces up / outward (front normal · (centroid − site) ≥ 0 or upward)
  let bad = 0;
  for (let i = 0; i < crag.triangles; i++) {
    const n = faceNormalBabylon(crag, i);
    if (n[1] < -1e-3) bad++;
  }
  assert.equal(bad, 0, "crag faces point up / out");
  // castle base sits on the plateau (not floating, not buried)
  const ys = castle.positions.filter((_, i) => i % 3 === 1);
  assert.ok(Math.min(...ys) > CASTLE_SITE.plateau - 10 && Math.min(...ys) < CASTLE_SITE.plateau + 1);
  assert.ok(Math.max(...ys) - CASTLE_SITE.plateau > 70, "tall spired silhouette");
  // the plateau stands well above the valley in front of the cliff
  const a = Math.atan2(TO_FOREST[1], TO_FOREST[0]);
  assert.ok(cragHeight(40, a) - cragHeight(CASTLE_SITE.radius + 80, a) > 90, "cliff towards the forest");
  const fall = buildGreatFall();
  assert.ok(fall.height > 80 && fall.positions.every(Number.isFinite));
  const fy = fall.positions.filter((_, i) => i % 3 === 1);
  for (let r = 1; r < fy.length / 5; r++) assert.ok(fy[r * 5]! < fy[(r - 1) * 5]!, "water falls downward");
});

test("C-02 castle visible from the map: sight lines over the distant landscape are clear", () => {
  const castle = buildCastle();
  // the highest spire tip
  let top = 0, tx = 0, tz = 0;
  for (let i = 0; i < castle.positions.length; i += 3) if (castle.positions[i + 1]! > top) [top, tx, tz] = [castle.positions[i + 1]!, castle.positions[i]!, castle.positions[i + 2]!];
  for (const [ox, oz, oy] of [[10, -22, q.heightAt(10, -22) + 1.7], [-55, -55, q.heightAt(-55, -55) + 1.7], [38, 40, q.heightAt(38, 40) + 26]] as [number, number, number][]) {
    let blocked = false;
    for (let t = 0.08; t < 0.97; t += 0.01) {
      const x = ox + (tx - ox) * t, z = oz + (tz - oz) * t, y = oy + (top - oy) * t;
      const ground = Math.abs(x) <= 75 && Math.abs(z) <= 75 ? q.heightAt(x, z) : landscapeHeight(x, z);
      if (ground > y) blocked = true;
    }
    assert.ok(!blocked, `spire hidden by the terrain from (${ox}, ${oz})`);
  }
});

import { fenceRuns, buildFences, buildBanner, bannerSites, scatterBankRocks, SHAFT_SITES } from "../src/world/propsGeom.ts";

test("P-01 rope fences, banners, bank rocks: grounded, off the road and the water, finite", () => {
  const runs = fenceRuns(w, f);
  const F = buildFences(q, runs);
  assert.ok(F.posts.length > 12 && F.wood.finite() && F.rope.finite());
  for (const [x, , z] of F.posts) {
    assert.equal(w.waterAt(x, z), null, `post in the water at ${x.toFixed(1)},${z.toFixed(1)}`);
    assert.ok(polyDistance(x, z, MAIN_ROAD).d >= 1.5 + 0.3);
  }
  const b = buildBanner();
  assert.ok(b.positions.every(Number.isFinite) && b.wind.length / 4 === b.positions.length / 3);
  // the cloth hangs: weight 0 at the bar, 1 at the hem
  assert.ok(b.wind[0] === 0 && b.wind.at(-4)! === 1);
  assert.equal(bannerSites(f).length, 3);
  const rocks = scatterBankRocks(q, w, f);
  assert.ok(rocks.length > 25, `bank rocks ${rocks.length}`);
  for (const k of rocks) {
    assert.ok(Number.isFinite(k.y) && k.y <= q.heightAt(k.x, k.z) + 1e-6, "grounded");
    assert.ok(polyDistance(k.x, k.z, MAIN_ROAD).d > 1.5 + 0.5 || Math.abs((k.x - f.cx) * f.ux + (k.z - f.cz) * f.uz) > 6);
  }
  assert.ok(SHAFT_SITES.length >= 5);
});
