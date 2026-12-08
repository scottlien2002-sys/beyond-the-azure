/**
 * Rendering Lab control panel (test UI, not formal game UI). Bottom-right inside safe areas,
 * collapsible, landscape + portrait. Every control has an id; every status value has data-k.
 */
import { HDRI_PRESETS, NORMAL_LEVELS, NORMAL_LEVEL_LABELS, ZONES, type HdriPresetId, type ZoneId } from "./labPresets.ts";

export interface LabPanelHandlers {
  preset(id: HdriPresetId): void;
  ibl(on: boolean): void;
  background(on: boolean): void;
  rotate(deltaDeg: number): void;
  normal(level: number): void;
  zone(id: ZoneId): void;
  resetCamera(): void;
  textureMode(mode: "ktx2" | "original"): void;
}

export interface LabPanelStatus {
  preset: string;
  ibl: boolean;
  background: boolean;
  rotationDeg: number;
  normalLevel: number;
  zone: string;
  iblIntensity: number;
  backgroundLevel: number;
  ready: boolean;
  error: string | null;
  textureMode: "ktx2" | "original";
  textureFormat: string;
  switching: boolean;
}

const CSS = `
#labPanel{position:fixed;z-index:10;right:calc(env(safe-area-inset-right) + 6px);bottom:calc(env(safe-area-inset-bottom) + 6px);
 max-width:min(44vw,440px);max-height:min(70dvh,calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 12px));overflow-y:auto;
 background:rgba(5,12,20,.8);color:#dfe8f1;font:11px/1.35 -apple-system,sans-serif;border-radius:8px;padding:6px 8px;user-select:none;-webkit-user-select:none}
@media (orientation:portrait){#labPanel{max-width:calc(100vw - env(safe-area-inset-left) - env(safe-area-inset-right) - 12px);max-height:45dvh}}
#labPanel .hd{display:flex;gap:8px;align-items:center}
#labPanel .grp{margin-top:5px}
#labPanel .grp b{display:block;color:#9fc3e6;font-weight:600;margin-bottom:2px}
#labPanel .btns{display:flex;flex-wrap:wrap;gap:5px}
#labPanel button{font:11px -apple-system,sans-serif;color:#0b1a2a;background:#cfe3f5;border:0;border-radius:5px;padding:4px 8px;min-height:30px}
#labPanel button.on{background:#ffd27a}
#labPanel .st{margin-top:5px;white-space:nowrap}
#labPanel .st span[data-k]{color:#fff}
`;

export class LabPanel {
  readonly el: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly status: HTMLDivElement;
  private readonly toggle: HTMLButtonElement;
  expanded = true;

  constructor(doc: Document, h: LabPanelHandlers) {
    const st = doc.createElement("style");
    st.textContent = CSS;
    doc.head.appendChild(st);
    this.el = doc.createElement("div");
    this.el.id = "labPanel";
    const hd = doc.createElement("div");
    hd.className = "hd";
    const t = doc.createElement("strong");
    t.textContent = "Rendering Lab（測試場，非正式地圖）";
    this.toggle = doc.createElement("button");
    this.toggle.id = "labToggle";
    this.toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setExpanded(!this.expanded);
    });
    hd.append(t, this.toggle);
    this.body = doc.createElement("div");
    const group = (title: string, buttons: [string, string, () => void][]) => {
      const g = doc.createElement("div");
      g.className = "grp";
      const b = doc.createElement("b");
      b.textContent = title;
      const row = doc.createElement("div");
      row.className = "btns";
      for (const [id, label, fn] of buttons) {
        const btn = doc.createElement("button");
        btn.id = id;
        btn.textContent = label;
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          fn();
        });
        row.appendChild(btn);
      }
      g.append(b, row);
      this.body.appendChild(g);
    };
    group("HDRI 環境光照", HDRI_PRESETS.map((p) => [`labPreset-${p.id}`, p.label, () => h.preset(p.id)] as [string, string, () => void]));
    group("獨立控制", [
      ["labIblOn", "IBL 開", () => h.ibl(true)],
      ["labIblOff", "IBL 關", () => h.ibl(false)],
      ["labBgOn", "背景 開", () => h.background(true)],
      ["labBgOff", "背景 關", () => h.background(false)],
      ["labRotL", "旋轉 −45°", () => h.rotate(-45)],
      ["labRotR", "旋轉 +45°", () => h.rotate(45)],
    ]);
    group("Normal Map 強度（自然材質區）", NORMAL_LEVELS.map((l, i) => [`labNormal-${i}`, NORMAL_LEVEL_LABELS[i]!, () => h.normal(l)] as [string, string, () => void]));
    group("貼圖比較（同 HDRI／燈光／參數／鏡頭）", [
      ["labTexKtx2", "B：KTX2（正式模式）", () => h.textureMode("ktx2")],
      ["labTexOrig", "A：原始 JPG（比較模式）", () => h.textureMode("original")],
    ]);
    group("測試區", [...ZONES.map((z) => [`labZone-${z.id}`, z.label, () => h.zone(z.id)] as [string, string, () => void]), ["labResetCam", "回到預設鏡頭", () => h.resetCamera()]]);
    this.status = doc.createElement("div");
    this.status.className = "st";
    this.el.append(hd, this.body, this.status);
    this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
    doc.body.appendChild(this.el);
    // On short screens (iPhone landscape ≈ 390 px tall) start collapsed so the panel never
    // covers the test scene or the camera-drag area.
    this.setExpanded((doc.defaultView?.innerHeight ?? 800) >= 500);
  }

  setExpanded(v: boolean): void {
    this.expanded = v;
    this.toggle.textContent = v ? "收合 ▼" : "展開 ▲";
    this.body.style.display = v ? "" : "none";
  }

  render(s: LabPanelStatus): void {
    const rows: [string, string, string][] = [
      ["lab.state", "狀態", s.error ? `錯誤：${s.error}` : s.ready ? "就緒" : "載入中…"],
      ["lab.preset", "HDRI", `${s.preset}（IBL ${s.iblIntensity} / 背景 ${s.backgroundLevel}）`],
      ["lab.ibl", "IBL", s.ibl ? "開" : "關"],
      ["lab.bg", "背景天空", s.background ? "開" : "關"],
      ["lab.rot", "環境旋轉", `${s.rotationDeg}°`],
      ["lab.normal", "Normal 強度", String(s.normalLevel)],
      ["lab.zone", "測試區", s.zone],
      ["lab.texMode", "貼圖", `${s.textureMode === "ktx2" ? "KTX2" : "原始 JPG"}${s.switching ? "（切換中…）" : ""}／${s.textureFormat}`],
    ];
    this.status.replaceChildren(
      ...rows.map(([k, l, v]) => {
        const d = this.el.ownerDocument.createElement("div");
        const a = this.el.ownerDocument.createElement("span");
        a.textContent = `${l}：`;
        const b = this.el.ownerDocument.createElement("span");
        b.dataset.k = k;
        b.textContent = v;
        d.append(a, b);
        return d;
      }),
    );
    this.el.querySelector("#labTexKtx2")?.classList.toggle("on", s.textureMode === "ktx2");
    this.el.querySelector("#labTexOrig")?.classList.toggle("on", s.textureMode === "original");
    for (const p of HDRI_PRESETS) this.el.querySelector(`#labPreset-${p.id}`)?.classList.toggle("on", s.preset.startsWith(p.label));
  }
}
