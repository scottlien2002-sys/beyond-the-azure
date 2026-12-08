// Encodes the 9 Rendering Lab PBR maps to KTX2 / Basis Universal UASTC with per-role settings.
// Originals are kept untouched. Resolution 1024×1024 and the full mip chain are preserved.
// Requires toktx (scripts/install-toktx.sh) and Pillow (lossless JPG → PNG staging). CI only.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";

/** Option-by-option bisection so a CI failure names the rejected option (toktx prints only usage). */
function diagnose(png) {
  const tmp = ".lab-cache/diag.ktx2";
  const steps = [
    [],
    ["--encode", "uastc"],
    ["--encode", "uastc", "--uastc_quality", "3"],
    ["--encode", "uastc", "--genmipmap"],
    ["--encode", "uastc", "--genmipmap", "--filter", "lanczos4"],
    ["--encode", "uastc", "--genmipmap", "--wmode", "wrap"],
    ["--encode", "uastc", "--zcmp=19"],
    ["--encode", "uastc", "--zcmp", "19"],
    ["--encode", "uastc", "--uastc_rdo_l=0.5"],
    ["--encode", "uastc", "--uastc_rdo_l", "0.5"],
    ["--encode", "uastc", "--assign_oetf", "srgb"],
    ["--encode", "uastc", "--assign_primaries", "bt709"],
    ["--encode", "uastc", "--assign_oetf", "srgb", "--assign_primaries", "bt709"],
  ];
  for (const st of steps) {
    const r = spawnSync("toktx", ["--t2", ...st, tmp, png], { encoding: "utf8" });
    const msg = `${r.stderr ?? ""}${r.stdout ?? ""}`.split("\n").filter((l) => l && !/^\s/.test(l) && !/^Usage/.test(l)).slice(0, 3).join(" | ");
    console.error(`  diag [${st.join(" ")}] → status ${r.status}${msg ? " : " + msg : ""}`);
  }
  for (const c of [["toktx", ["--version"]], ["ktx", ["--version"]], ["file", [png]]]) {
    const r = spawnSync(c[0], c[1], { encoding: "utf8" });
    console.error(`  ${c[0]} ${c[1].join(" ")} → ${(r.stdout || r.stderr || String(r.error)).trim().split("\n")[0]}`);
  }
}
import { createHash } from "node:crypto";

const LAB = "public/assets/lab/lab-assets.json";
const lab = JSON.parse(readFileSync(LAB, "utf8"));
const toktx = JSON.parse(readFileSync(".lab-cache/toktx.json", "utf8"));

// Per-role UASTC settings (not one-size-fits-all):
const ROLE = {
  albedo: {
    args: ["--encode", "uastc", "--uastc_quality", "3", "--uastc_rdo_l=0.5", "--zcmp=19", "--assign_oetf", "srgb", "--assign_primaries", "bt709"],
    rationale: "Base Color：sRGB 傳遞函數；UASTC 品質 3（極高）；輕度 RDO λ=0.5 只在幾乎不可見的範圍內提高 zstd 壓縮率，保留色彩細節、避免色塊/色帶。",
  },
  normal: {
    args: ["--encode", "uastc", "--uastc_quality", "4", "--zcmp=19", "--assign_oetf", "linear", "--assign_primaries", "none"],
    rationale: "Normal：線性資料；UASTC 最高品質 4；不使用 RDO（RDO 會引入相關性誤差，影響法線方向）；保留 RGB 三通道（不使用 normal_mode 的 X+Y 重排，Babylon/glTF 直接讀取）。",
  },
  orm: {
    args: ["--encode", "uastc", "--uastc_quality", "3", "--uastc_rdo_l=0.25", "--zcmp=19", "--assign_oetf", "linear", "--assign_primaries", "none"],
    rationale: "ORM：線性資料（R=AO, G=粗糙度, B=金屬）；UASTC 品質 3；極低 RDO λ=0.25，避免通道間互相干擾並保留粗糙度變化。",
  },
};
const COMMON = ["--t2", "--genmipmap", "--filter", "lanczos4", "--wmode", "wrap"];

mkdirSync(".lab-cache/png", { recursive: true });
let n = 0;
for (const a of lab.assets.filter((x) => x.kind === "texture")) {
  const outDir = `public/assets/textures/lab-ktx2/${a.polyhavenId}`;
  mkdirSync(outDir, { recursive: true });
  for (const f of a.files) {
    const cfg = ROLE[f.role];
    if (!cfg) throw new Error(`no KTX2 settings for role ${f.role}`);
    const src = `public/${f.committedPath}`;
    const png = `.lab-cache/png/${a.polyhavenId}_${f.role}.png`;
    // lossless staging: decoded JPG pixels → PNG (same pixels the browser decodes)
    execFileSync("python3", ["-c", `from PIL import Image; im=Image.open(${JSON.stringify(src)}); im.convert('RGB').save(${JSON.stringify(png)})`]);
    const out = `${outDir}/${a.polyhavenId}_${f.role}_1k.ktx2`;
    // options with optional values use --opt=value; "--" separates options from file names
    const args = [...COMMON, ...cfg.args, "--", out, png];
    const t0 = Date.now();
    const run = spawnSync("toktx", args, { encoding: "utf8" });
    if (run.status !== 0) {
      console.error(`toktx failed (status ${run.status}) for ${out}\nstderr (first 30 lines):\n${(run.stderr ?? "").split("\n").slice(0, 30).join("\n")}\nstdout (first 10 lines):\n${(run.stdout ?? "").split("\n").slice(0, 10).join("\n")}`);
      diagnose(png);
      process.exit(1);
    }
    const buf = readFileSync(out);
    const { parseKtx2, checkKtx2ForRole } = await import("../src/assets/ktx2Header.ts");
    const info = parseKtx2(new Uint8Array(buf));
    const problems = checkKtx2ForRole(info, f.role, f.width, f.height, buf.length);
    if (problems.length) throw new Error(`${out}: ${problems.join("; ")}`);
    f.ktx2 = {
      path: out.replace(/^public\//, ""),
      bytes: statSync(out).size,
      sha256: createHash("sha256").update(buf).digest("hex"),
      width: info.width,
      height: info.height,
      levels: info.levelCount,
      colorModel: info.colorModel,
      transfer: info.transferFunction,
      supercompression: info.supercompressionScheme,
      encoder: `${toktx.version} (${toktx.releaseAsset})`,
      args: `toktx ${args.slice(0, -2).join(" ")}`,
      rationale: cfg.rationale,
    };
    console.log(`OK ${out} ${f.ktx2.bytes} B (orig ${f.bytes} B) levels=${info.levelCount} tf=${info.transferFunction} ${Date.now() - t0} ms`);
    n++;
  }
}
lab.ktx2Encoder = { tool: toktx.tool, version: toktx.version, releaseAsset: toktx.releaseAsset, sha256: toktx.sha256, encodedAt: new Date().toISOString() };
writeFileSync(LAB, JSON.stringify(lab, null, 2));
console.log(`encoded ${n} textures`);
if (n !== 9) process.exit(1);
if (!existsSync(LAB)) process.exit(1);
