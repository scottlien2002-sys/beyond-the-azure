import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKit, faceNormalBabylon, dot, sub, type V3 } from "../src/world/meshKit.ts";

// [程式邏輯測試] Stage 3 geometry kit: every face's Babylon front normal points outward.
const centroidOf = (k: MeshKit, i: number): V3 => {
  const c: V3 = [0, 0, 0];
  for (let j = 0; j < 3; j++) for (let a = 0; a < 3; a++) c[a]! += k.positions[k.indices[i * 3 + j]! * 3 + a]! / 3;
  return c;
};
const outward = (k: MeshKit, centre: V3) => {
  let bad = 0;
  for (let i = 0; i < k.triangles; i++) if (dot(faceNormalBabylon(k, i), sub(centroidOf(k, i), centre)) <= 0) bad++;
  return bad;
};

test("K-01 box / rotated box / cylinder / cone: outward front faces, finite, normals agree", () => {
  const k = new MeshKit();
  k.box(1, 2, 3, 0.5, 0.7, 0.3, 0.6, [1, 1, 1]);
  assert.equal(outward(k, [1, 2, 3]), 0);
  // stored normals agree with the Babylon front normal
  for (let i = 0; i < k.triangles; i++) {
    const n = faceNormalBabylon(k, i);
    const v = k.indices[i * 3]!;
    assert.ok(dot(n, [k.normals[v * 3]!, k.normals[v * 3 + 1]!, k.normals[v * 3 + 2]!]) > 0);
  }
  const c = new MeshKit();
  c.cylinder([0, 0, 0], [0, 3, 0], 0.5, 0.3, 10, [1, 1, 1]);
  assert.equal(outward(c, [0, 1.5, 0]), 0);
  const t = new MeshKit();
  t.cylinder([5, 0, 1], [7, 1, 2], 0.4, 0.0, 8, [1, 1, 1]);
  assert.equal(outward(t, [5.9, 0.4, 1.45]), 0);
  assert.ok(k.finite() && c.finite() && t.finite());
});
