/**
 * Stage 2.1 — bake the Emerald Forest world data (deterministic from the fixed seed):
 *  - public/assets/world/emerald-heights.bin  Float32 257×257 (row 0 = z −75), 0.586 m/cell
 *  - public/assets/world/emerald-splat.png    RGB 1024² weights grass / dirt / rock (stone road = 1 − sum)
 *  - public/assets/world/emerald-world.json   seed, sizes, terrain hash, SHA-256 of both files
 * The runtime loads these instead of recomputing (≈11 s of CPU for the splat alone).
 * Usage: tsx scripts/bake-emerald.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { buildTerrain, TerrainQuery, MAP, CELL } from "../src/world/emeraldTerrain.ts";
import { buildSplat, SPLAT_RES } from "../src/world/emeraldSplat.ts";
import { scatterTrees, scatterGround, packPlants } from "../src/world/emeraldScatter.ts";
import { encodePng } from "./lib/png.ts";

const dir = "public/assets/world";
mkdirSync(dir, { recursive: true });
const t0 = Date.now();
const T = buildTerrain();
const q = new TerrainQuery(T);
const heights = Buffer.from(T.heights.buffer, T.heights.byteOffset, T.heights.byteLength);
const rgba = buildSplat(q, SPLAT_RES);
const rgb = new Uint8Array(SPLAT_RES * SPLAT_RES * 3);
for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
  rgb[j] = rgba[i]!;
  rgb[j + 1] = rgba[i + 1]!;
  rgb[j + 2] = rgba[i + 2]!;
}
const png = encodePng(SPLAT_RES, SPLAT_RES, rgb, 3);
const trees = scatterTrees(q);
const ground = scatterGround(q, trees);
const plantsArr = packPlants([...trees, ...ground]);
const plants = Buffer.from(plantsArr.buffer, plantsArr.byteOffset, plantsArr.byteLength);
writeFileSync(`${dir}/emerald-plants.bin`, plants);
writeFileSync(`${dir}/emerald-heights.bin`, heights);
writeFileSync(`${dir}/emerald-splat.png`, png);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const meta = {
  map: "Emerald Forest 翡翠森林",
  generatedBy: "scripts/bake-emerald.ts (deterministic; procedural from the fixed seed — no external asset)",
  seed: MAP.seed,
  sizeM: MAP.size,
  heightRes: MAP.res,
  cellM: CELL,
  terrainHash: T.hash,
  splatRes: SPLAT_RES,
  splatChannels: "R grass, G forest dirt, B rock; stone road = 1 − R − G − B",
  files: {
    heights: { path: "assets/world/emerald-heights.bin", bytes: heights.length, sha256: sha(heights) },
    splat: { path: "assets/world/emerald-splat.png", bytes: png.length, sha256: sha(png) },
    plants: { path: "assets/world/emerald-plants.bin", bytes: plants.length, sha256: sha(plants), trees: trees.length, ground: ground.length, layout: "6 × float32 per plant: kind, x, y, z, rotY, scale + variant × 10" },
  },
};
writeFileSync(`${dir}/emerald-world.json`, JSON.stringify(meta, null, 2));
console.log(`baked in ${Date.now() - t0} ms: heights ${heights.length} B, splat ${png.length} B, hash ${T.hash}`);
