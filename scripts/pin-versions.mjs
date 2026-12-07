// Rewrites package.json dependency ranges to the exact versions installed in node_modules,
// and fails if @babylonjs/* packages resolved to different versions.
// Run only after `npm install`. Used by the bootstrap CI job.
import { readFileSync, writeFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const installed = (name) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, "utf8")).version;

const changes = [];
for (const field of ["dependencies", "devDependencies"]) {
  for (const name of Object.keys(pkg[field] ?? {})) {
    const v = installed(name);
    if (pkg[field][name] !== v) changes.push(`${name}: ${pkg[field][name]} -> ${v}`);
    pkg[field][name] = v;
  }
}

const babylon = Object.keys(pkg.dependencies).filter((n) => n.startsWith("@babylonjs/"));
const versions = new Set(babylon.map((n) => pkg.dependencies[n]));
if (versions.size !== 1) {
  console.error(`Babylon.js packages resolved to different versions: ${babylon.map((n) => `${n}@${pkg.dependencies[n]}`).join(", ")}`);
  process.exit(1);
}
if (!String([...versions][0]).startsWith("9.")) {
  console.error(`Expected Babylon.js 9.x, got ${[...versions][0]}`);
  process.exit(1);
}

writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
console.log(changes.length ? changes.join("\n") : "already pinned");
