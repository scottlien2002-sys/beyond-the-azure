import { defineConfig } from "vite";

// GitHub Pages serves the site from /<repository>/
export default defineConfig({
  base: process.env.GITHUB_PAGES === "true" ? "/beyond-the-azure/" : "/",
  build: {
    target: "es2022",
    outDir: "dist",
    sourcemap: true,
    chunkSizeWarningLimit: 4096,
  },
  server: { host: true },
});
