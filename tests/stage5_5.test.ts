import { test } from "node:test";
import assert from "node:assert/strict";
import { sightScale, segDist, SIGHT, type Sight } from "../src/world/sightClear.ts";

const s: Sight = { cam: [0, -5], player: [0, 0], enemies: [[6, 8]] };

test("S55-01 a bush on the line lens → player is small; one well to the side keeps its size", () => {
  assert.ok(sightScale(0.3, -2.5, s) <= 0.13);
  assert.equal(sightScale(-14, 6, s), 1);
});
test("S55-02 a bush beside an enemy, and on the line lens → enemy, is small", () => {
  assert.ok(sightScale(6.5, 8.5, s) <= SIGHT.enemyMin + 0.01);
  assert.ok(sightScale(3, 1.5, s) < 0.5, "line of sight to the enemy");
});
test("S55-03 without enemies the far side of the player is untouched beyond the player radius", () => {
  const n: Sight = { ...s, enemies: [] };
  assert.equal(sightScale(0, 9, n), 1);
  assert.ok(sightScale(0, 2, n) < 1);
});
test("S55-04 the factor is continuous (no popping): steps of 5 cm change it by less than 0.06", () => {
  let worst = 0;
  for (let x = -12; x < 12; x += 0.05) for (const z of [-6, -2.5, 0, 3, 8]) worst = Math.max(worst, Math.abs(sightScale(x + 0.05, z, s) - sightScale(x, z, s)));
  assert.ok(worst < 0.06, `worst step ${worst}`);
});
test("S55-05 never below the smallest minimum, never above 1; segDist is exact at the ends", () => {
  for (let x = -10; x <= 10; x += 0.5) for (let z = -10; z <= 12; z += 0.5) { const f = sightScale(x, z, s); assert.ok(f >= 0.12 - 1e-9 && f <= 1); }
  assert.equal(segDist(0, -8, [0, -5], [0, 0]), 3);
  assert.equal(segDist(2, -2, [0, -5], [0, 0]), 2);
});
