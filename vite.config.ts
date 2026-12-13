import { defineConfig } from "vite";
import { execSync } from "node:child_process";

function commitHash(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "unknown";
  }
}

// GitHub Pages serves the site from /<repository>/
export default defineConfig({
  base: process.env.GITHUB_PAGES === "true" ? "/beyond-the-azure/" : "/",
  define: {
    __BTA_COMMIT__: JSON.stringify(commitHash()),
    __BTA_STAGE__: JSON.stringify("Stage 4.10-HF1"),
    __BTA_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    target: "es2022",
    outDir: "dist",
    sourcemap: true,
    chunkSizeWarningLimit: 4096,
  },
  server: { host: true },
  preview: { host: true, port: 4173, strictPort: true },
});
