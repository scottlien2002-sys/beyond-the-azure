/**
 * Runs src/rendering/webgl2Check.ts inside headless Chromium and saves the report.
 * This proves the CHECK MODULE works; it is NOT an iPhone result (software GPU).
 * Usage: tsx scripts/webgl2-headless-check.ts [outFile]
 */
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import ts from "typescript";

const out = process.argv[2] ?? "reports/stage0-webgl2-headless.json";
const src = readFileSync("src/rendering/webgl2Check.ts", "utf8");
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;

const executablePath = process.env.CHROME_PATH || undefined;
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3 });
const consoleErrors: string[] = [];
page.on("pageerror", (e) => consoleErrors.push(String(e)));
await page.setContent("<!doctype html><html><body></body></html>");
await page.addScriptTag({ type: "module", content: js + "\nwindow.__REPORT__ = checkWebGL2();" });
await page.waitForFunction(() => (window as unknown as { __REPORT__?: unknown }).__REPORT__ !== undefined, null, { timeout: 10000 });
const report = await page.evaluate(() => (window as unknown as { __REPORT__: unknown }).__REPORT__);
const browserVersion = browser.version();
await browser.close();

const result = { generatedAt: new Date().toISOString(), environment: "headless Chromium (SwiftShader software GPU) — NOT iPhone", browserVersion, consoleErrors, report };
mkdirSync("reports", { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 2));
const r = report as { pass: boolean; renderer: string; missingRequired: string[]; missingRecommended: string[] };
console.log(`browser ${browserVersion} | renderer ${r.renderer} | pass=${r.pass} | missingRequired=${r.missingRequired.join(",") || "none"} | missingRecommended=${r.missingRecommended.join(",") || "none"}`);
process.exit(consoleErrors.length ? 1 : 0);
