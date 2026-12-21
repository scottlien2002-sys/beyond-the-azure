/** Stage 5 — dump posed wolf triangles for the offline previewer (tools/asset-pipeline/preview_tris.py). */
import { writeFileSync } from "node:fs";
import { buildWolfGeometry, wolfPose, skinWolf, type WolfAnimInput } from "../src/battle/wolfModel.ts";
import { buildTreantGeometry, treantPose } from "../src/battle/treantModel.ts";
const TREANT = process.argv[3] === "treant";
const g = TREANT ? buildTreantGeometry() : buildWolfGeometry();
const P = new Float32Array(g.vertexCount * 3), N = new Float32Array(g.vertexCount * 3);
const base: WolfAnimInput = { phase: "Idle", t: 0, dur: 0, travel: 0, speed: 0, time: 1, seed: 0.3, deadFor: 0 };
const shotsT: [string, Partial<WolfAnimInput>][] = [["idle", {}], ["walk", { phase: "Chase", speed: 0.9, travel: 0.25 }], ["alert", { phase: "Alert", t: 0.4 }], ["cast 0.4", { phase: "Cast", t: 0.38, dur: 0.95 }], ["cast 0.8", { phase: "Cast", t: 0.78, dur: 0.95 }], ["throw", { phase: "Cast", t: 0.94, dur: 0.95 }], ["snare up", { phase: "Snare", t: 0.6, dur: 0.95 }], ["snare slam", { phase: "Snare", t: 0.95, dur: 0.95 }], ["recover", { phase: "Recover", t: 0.2, dur: 0.9 }], ["stagger", { phase: "Stagger", t: 0.3, dur: 0.84 }], ["dead 0.6", { phase: "Dead", t: 0.6, deadFor: 0.6 }], ["dead", { phase: "Dead", t: 2, deadFor: 2 }]];
const shotsW: [string, Partial<WolfAnimInput>][] = [
  ["idle", {}], ["walk", { phase: "Wander", speed: 1.3, travel: 0.3 }], ["run A", { phase: "Chase", speed: 5.6, travel: 0.4 }], ["run B", { phase: "Chase", speed: 5.6, travel: 1.5 }],
  ["alert", { phase: "Alert", t: 0.3 }], ["telegraph", { phase: "Telegraph", t: 0.55, dur: 0.62 }], ["pounce 0.3", { phase: "Pounce", t: 0.13, dur: 0.42 }], ["pounce 0.8", { phase: "Pounce", t: 0.34, dur: 0.42 }],
  ["recover", { phase: "Recover", t: 0.1, dur: 0.85 }], ["stagger", { phase: "Stagger", t: 0.15, dur: 0.38 }], ["down", { phase: "Down", t: 0.4, dur: 1 }], ["dead", { phase: "Dead", t: 1, deadFor: 1 }],
];
const out = (TREANT ? shotsT : shotsW).map(([name, o]) => {
  skinWolf(g, (TREANT ? treantPose : wolfPose)({ ...base, ...o }), P, N);
  return { name, pos: Array.from(P, (v) => +v.toFixed(4)) };
});
writeFileSync(process.argv[2] ?? "/tmp/wolf.json", JSON.stringify({ indices: g.indices, colors: Array.from(g.colors, (v) => +v.toFixed(3)), shots: out, verts: g.vertexCount, tris: g.triangles }));
console.log("verts", g.vertexCount, "tris", g.triangles);
