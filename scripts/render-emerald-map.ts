/**
 * Stage 2.1 — top-down map + region map of the Emerald Forest, rendered from the real terrain data
 * (not a drawing): hillshade + 1 m contours + stone road + dirt trails + stream bed reserve +
 * Stage 3 pads + landmarks; and the vegetation region classification.
 * Usage: tsx scripts/render-emerald-map.ts [outDir]
 * Writes map_topdown.png, map_regions.png and map_topdown.svg (same raster + labels) in outDir.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { buildTerrain, TerrainQuery, MAP, MAIN_ROAD, TRAILS, STREAM, LANDMARKS, PADS, polyDistance, regionAt, type Region } from "../src/world/emeraldTerrain.ts";

const outDir = process.argv[2] ?? "reports/stage2";
mkdirSync(outDir, { recursive: true });
const N = 600; // 0.25 m per pixel
const T = buildTerrain();
const q = new TerrainQuery(T);
const W = (p: number) => -MAP.half + ((p + 0.5) / N) * MAP.size;

function png(w: number, h: number, rgb: Uint8Array): Buffer {
  const crcT = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const crc = (b: Buffer) => {
    let c = -1;
    for (const x of b) c = crcT[(c ^ x) & 255]! ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const REGION_RGB: Record<Region, [number, number, number]> = {
  denseForest: [34, 84, 40],
  openForest: [86, 138, 70],
  clearing: [176, 196, 112],
  roadside: [196, 170, 120],
  rocky: [140, 136, 128],
  streamReserve: [80, 140, 200],
  reserved: [210, 110, 90],
};

const top = new Uint8Array(N * N * 3), reg = new Uint8Array(N * N * 3);
const sun = [-0.5, 0.7, -0.5];
for (let py = 0; py < N; py++)
  for (let px = 0; px < N; px++) {
    const x = W(px), z = -W(py); // image up = north
    const h = q.heightAt(x, z);
    const n = q.normalAt(x, z);
    const shade = Math.max(0.25, n[0] * sun[0]! + n[1] * sun[1]! + n[2] * sun[2]!) ;
    const t = Math.min(1, Math.max(0, (h - 0) / 20));
    let c = [90 + 90 * t, 130 + 60 * t, 80 + 40 * t].map((v) => v * shade);
    if (Math.abs(h - Math.round(h)) < 0.04) c = c.map((v) => v * 0.82); // 1 m contours
    const sd = polyDistance(x, z, STREAM).d;
    if (sd < 3.2) c = [70, 120, 190];
    const rd = polyDistance(x, z, MAIN_ROAD).d;
    if (rd < 1.5) c = [120, 120, 125];
    for (const tr of TRAILS) if (polyDistance(x, z, tr).d < 0.65) c = [150, 105, 60];
    for (const [cx, cz, r] of PADS) if (Math.abs(Math.hypot(x - cx, z - cz) - r) < 0.2) c = [220, 60, 50];
    const o = (py * N + px) * 3;
    top[o] = c[0]!;
    top[o + 1] = c[1]!;
    top[o + 2] = c[2]!;
    const rc = REGION_RGB[regionAt(q, x, z)];
    reg[o] = rc[0];
    reg[o + 1] = rc[1];
    reg[o + 2] = rc[2];
  }
// landmark dots
const dot = (img: Uint8Array, x: number, z: number, col: [number, number, number]) => {
  const cx = ((x + MAP.half) / MAP.size) * N, cy = ((-z + MAP.half) / MAP.size) * N;
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
    if (dx * dx + dy * dy > 36) continue;
    const px = Math.round(cx + dx), py = Math.round(cy + dy);
    if (px < 0 || py < 0 || px >= N || py >= N) continue;
    const o = (py * N + px) * 3;
    const ring = dx * dx + dy * dy > 20;
    img[o] = ring ? 255 : col[0];
    img[o + 1] = ring ? 255 : col[1];
    img[o + 2] = ring ? 255 : col[2];
  }
};
const marks = Object.entries(LANDMARKS).filter(([, v]) => typeof v === "object") as [string, { x: number; z: number; label: string }][];
for (const [, m] of marks) {
  dot(top, m.x, m.z, [250, 200, 40]);
  dot(reg, m.x, m.z, [250, 200, 40]);
}
writeFileSync(`${outDir}/map_topdown.png`, png(N, N, top));
writeFileSync(`${outDir}/map_regions.png`, png(N, N, reg));
const b64 = png(N, N, top).toString("base64");
const S = (x: number) => ((x + MAP.half) / MAP.size) * N;
const castle = (LANDMARKS.castleBearingDeg * Math.PI) / 180;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${N + 260}" height="${N}" font-family="sans-serif" font-size="12">
<image href="data:image/png;base64,${b64}" width="${N}" height="${N}"/>
${marks.map(([, m], i) => `<text x="${S(m.x) + 8}" y="${S(-m.z) - 6}" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke">${i + 1}</text>`).join("\n")}
<line x1="${N / 2}" y1="${N / 2}" x2="${N / 2 + Math.sin(castle) * 280}" y2="${N / 2 - Math.cos(castle) * 280}" stroke="#ffd24a" stroke-dasharray="6 6"/>
<g transform="translate(${N + 10},20)">
<text font-weight="bold">翡翠森林 150×150 m（北在上）</text>
${marks.map(([, m], i) => `<text y="${22 + i * 18}">${i + 1}. ${m.label} (${m.x}, ${m.z})</text>`).join("\n")}
<text y="${40 + marks.length * 18}">灰＝石板主道路 3 m；褐＝泥土小徑 1.3 m</text>
<text y="${58 + marks.length * 18}">藍＝溪流河床預留（Stage 3 水體）</text>
<text y="${76 + marks.length * 18}">紅圈＝Stage 3 建築整平區；黃虛線＝遠方城堡視線 45°</text>
<text y="${94 + marks.length * 18}">等高線間距 1 m；Seed ${MAP.seed}；hash ${T.hash}</text>
</g></svg>`;
writeFileSync(`${outDir}/map_topdown.svg`, svg);
console.log(`map rendered: ${outDir}/map_topdown.png, map_regions.png, map_topdown.svg (hash ${T.hash})`);
