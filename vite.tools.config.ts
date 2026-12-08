import { defineConfig } from "vite";

// Build-time tools only (HDR → .env conversion). Output is never deployed.
export default defineConfig({
  root: "tools/env-convert",
  base: "./",
  build: { outDir: "../../dist-tools", emptyOutDir: true, target: "es2022" },
  preview: { host: "127.0.0.1", port: 4180, strictPort: true },
});
