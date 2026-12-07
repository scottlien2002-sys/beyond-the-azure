import { checkWebGL2 } from "./rendering/webgl2Check.ts";
import { PerfMonitor } from "./performance/perfMonitor.ts";
import { ErrorMonitor } from "./debug/errorMonitor.ts";
import { DebugOverlay } from "./debug/overlay.ts";
import { PROJECT } from "./core/config.ts";

const errors = new ErrorMonitor();
errors.attachWindow(window);

const report = checkWebGL2();
(window as unknown as { __BTA_WEBGL2__: unknown }).__BTA_WEBGL2__ = report;
console.info(`[${PROJECT.nameEn}] WebGL2 check`, report);

const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
errors.attachCanvas(canvas);

if (!report.pass) {
  document.body.innerHTML = `<div style="color:#fff;font:16px -apple-system,sans-serif;padding:24px">
    此裝置不支援本遊戲所需的 WebGL2 功能。<br/>缺少：${report.missingRequired.join(", ")}</div>`;
} else {
  const perf = new PerfMonitor();
  const overlay = new DebugOverlay(document, errors, report);
  // Babylon.js is loaded only after the compatibility check passes.
  import("./core/engineBoot.ts")
    .then(({ bootEngine }) => {
      const boot = bootEngine(canvas, perf, errors);
      (window as unknown as { __BTA_BOOT__: unknown }).__BTA_BOOT__ = { webGLVersion: boot.webGLVersion };
      setInterval(() => overlay.update(perf.snapshot(performance.now())), 500);
      (window as unknown as { __BTA_PERF__: () => unknown }).__BTA_PERF__ = () => ({
        perf: perf.snapshot(performance.now()),
        errors: errors.entries,
      });
    })
    .catch((e: unknown) => errors.record("error", `engine boot failed: ${String(e)}`));
}
