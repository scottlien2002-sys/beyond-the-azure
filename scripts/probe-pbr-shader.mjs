// Stage 2 terrain-material prep (CI): dump the PBR shader's custom injection points and the
// variable names around them from the locked Babylon version, so the terrain MaterialPlugin is
// written against the real shader instead of documentation memory.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
const root = "node_modules/@babylonjs/core/Shaders";
const out = [];
for (const f of ["pbr.fragment.js", "pbr.vertex.js"]) {
  const p = `${root}/${f}`;
  if (!existsSync(p)) { out.push(`MISSING ${p}`); continue; }
  const src = readFileSync(p, "utf8").replace(/\\n/g, "\n");
  const lines = src.split("\n");
  out.push(`===== ${f} (${lines.length} lines)`);
  lines.forEach((l, i) => {
    if (/CUSTOM_|#include<|normalW\s*=|surfaceAlbedo\s*=|alpha\s*=|ambientOcclusion|reflectivityOut|microSurface\s*=|roughness\s*=|metallic|vMainUV1|vPositionW|vNormalW/.test(l)) out.push(`${i}: ${l.trim().slice(0, 200)}`);
  });
}
const inc = `${root}/ShadersInclude`;
for (const f of ["pbrBlockAlbedoOpacity.js", "pbrBlockReflectivity.js", "pbrBlockAmbientOcclusion.js", "bumpFragment.js", "pbrBlockNormalFinal.js"]) {
  const p = `${inc}/${f}`;
  if (!existsSync(p)) { out.push(`MISSING ${p}`); continue; }
  out.push(`===== ${f}`);
  out.push(readFileSync(p, "utf8").replace(/\\n/g, "\n").slice(0, 6000));
}
out.push("===== ShadersInclude listing (pbr*)");
out.push(readdirSync(inc).filter((f) => f.startsWith("pbr")).join(" "));
mkdirSync("reports/stage2", { recursive: true });
writeFileSync("reports/stage2/pbr-shader-points.txt", out.join("\n"));
console.log(`pbr shader probe: ${out.length} lines`);
