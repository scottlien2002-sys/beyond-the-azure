// Stage 2.4 — merge the sky provenance and the .env conversion result into public/assets/sky/sky-assets.json
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
const f = JSON.parse(readFileSync(".lab-cache/sky-fetch.json", "utf8"));
const c = JSON.parse(readFileSync(".lab-cache/sky-convert.json", "utf8"));
mkdirSync("public/assets/sky", { recursive: true });
const outputs = c.outputs.map((o) => ({ ...o, sha256: createHash("sha256").update(readFileSync(`public/${o.path}`)).digest("hex") }));
writeFileSync("public/assets/sky/sky-assets.json", JSON.stringify({ sky: f, derived: outputs, tool: c.tool, convertedAt: c.convertedAt }, null, 2));
console.log("sky manifest written", outputs.map((o) => o.path).join(", "));
