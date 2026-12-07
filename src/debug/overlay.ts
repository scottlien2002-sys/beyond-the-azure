import type { PerfSnapshot } from "../performance/perfMonitor.ts";
import type { ErrorMonitor } from "./errorMonitor.ts";
import type { WebGL2Report } from "../rendering/webgl2Check.ts";
import { PERFORMANCE_BUDGET as B } from "../core/config.ts";

/** Debug HUD (not formal game UI). Respects iPhone safe areas. Tap to expand/collapse. */
export class DebugOverlay {
  readonly el: HTMLDivElement;
  private expanded = false;

  constructor(doc: Document, private readonly errors: ErrorMonitor, private readonly gl: WebGL2Report | null) {
    this.el = doc.createElement("div");
    this.el.id = "debugOverlay";
    Object.assign(this.el.style, {
      position: "fixed",
      top: "calc(env(safe-area-inset-top) + 6px)",
      left: "calc(env(safe-area-inset-left) + 6px)",
      maxWidth: "min(60vw, 420px)",
      padding: "6px 8px",
      background: "rgba(5,12,20,0.72)",
      color: "#dfe8f1",
      font: "11px/1.35 ui-monospace, Menlo, monospace",
      borderRadius: "6px",
      zIndex: "10",
      whiteSpace: "pre",
      pointerEvents: "auto",
      userSelect: "none",
    } satisfies Partial<CSSStyleDeclaration>);
    this.el.addEventListener("click", () => (this.expanded = !this.expanded));
    doc.body.appendChild(this.el);
  }

  update(s: PerfSnapshot): void {
    const flag = (ok: boolean) => (ok ? "" : " ⚠");
    const c = s.counters;
    const lines = [
      `FPS ${s.avgFps.toFixed(1)}${flag(s.avgFps >= B.targetFpsMin)}  1%L ${s.onePercentLowFps.toFixed(1)}${flag(s.onePercentLowFps >= B.onePercentLowFpsMin)}`,
      `frame ${s.avgFrameMs.toFixed(2)}ms max ${s.maxFrameMs.toFixed(1)}ms  t=${s.elapsedSec.toFixed(0)}s`,
      c ? `draw ${c.drawCalls}${flag(c.drawCalls <= B.drawCallsMax)}  tris ${Math.round(c.activeIndices / 3)}  mesh ${c.activeMeshes}` : "counters n/a",
      `err ${this.errors.count("error") + this.errors.count("unhandledrejection")}  ctxLost ${this.errors.count("contextlost")}  NaN ${this.errors.count("nan")}`,
    ];
    if (this.expanded) {
      lines.push(
        `GPU ${this.gl?.renderer ?? "?"}`,
        `GL ${this.gl?.version ?? "?"}`,
        `DPR ${devicePixelRatio}  canvas ${innerWidth}x${innerHeight}`,
        c ? `tex ${c.textures}  mat ${c.materials}` : "",
        s.memoryMB !== null ? `JS heap ${s.memoryMB.toFixed(1)}MB` : "JS heap n/a (Safari)",
        ...this.errors.entries.slice(-3).map((e) => `! ${e.kind}: ${e.message.slice(0, 60)}`),
      );
    }
    this.el.textContent = lines.filter(Boolean).join("\n");
  }
}
