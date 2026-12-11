/**
 * Rendering Lab control panel (test UI, not formal game UI). Bottom-right inside safe areas,
 * collapsible, landscape + portrait. Every control has an id; every status value has data-k.
 */
import { HDRI_PRESETS, NORMAL_LEVELS, NORMAL_LEVEL_LABELS, ZONES, type HdriPresetId, type ZoneId } from "./labPresets.ts";
import { SHADOW_ZONES } from "./shadowLab.ts";
import { SHOWCASE_ZONES } from "./showcaseLayout.ts";
import { FOREST_VIEWS } from "../world/emeraldViews.ts";
import { GROUND_ZONES } from "./groundLayout.ts";

/**
 * Stage 1.2 Shadow Lab commands (button id → command). Commands are interpreted by main.ts.
 * Unsupported options are disabled by render() with the reason shown in the status area.
 */
export const SHADOW_BUTTONS: { group: string; items: [string, string, string][] }[] = [
  { group: "Shadow Lab 測試區（只渲染所選區域）", items: [...SHADOW_ZONES.map((z) => [`labZone-${z.id}`, z.label, `zone:${z.id}`] as [string, string, string]), ["labShResetCam", "回到預設鏡頭", "camera:reset"]] },
  { group: "陰影技術（同時只存在一個 Shadow Generator）", items: [["shTech-off", "陰影關", "tech:off"], ["shTech-hard", "Hard", "tech:hard"], ["shTech-pcf", "PCF", "tech:pcf"], ["shTech-pcss", "PCSS", "tech:pcss"], ["shTech-csm", "CSM", "tech:csm"]] },
  { group: "CSM 濾波／層數", items: [["shCsmF-none", "CSM 無濾波", "csmf:none"], ["shCsmF-pcf", "CSM+PCF", "csmf:pcf"], ["shCsmF-pcss", "CSM+PCSS", "csmf:pcss"], ["shCasc-2", "2 層", "casc:2"], ["shCasc-3", "3 層", "casc:3"], ["shCasc-4", "4 層（診斷）", "casc:4"]] },
  { group: "Shadow Map 解析度", items: [["shSize-512", "512", "size:512"], ["shSize-1024", "1024", "size:1024"], ["shSize-2048", "2048", "size:2048"], ["shSize-4096", "4096（診斷）", "size:4096"], ["shRed", "緊湊 RT（R 通道，待 iPhone 驗證）", "red:toggle"]] },
  { group: "陰影參數", items: [["shDist-", "距離 −", "dist:-1"], ["shDist+", "距離 +", "dist:1"], ["shBias-", "Bias −", "bias:-1"], ["shBias+", "Bias +", "bias:1"], ["shNBias-", "Normal Bias −", "nbias:-1"], ["shNBias+", "Normal Bias +", "nbias:1"], ["shQ-low", "品質 低", "quality:low"], ["shQ-medium", "品質 中", "quality:medium"], ["shQ-high", "品質 高", "quality:high"], ["shLight-", "PCSS 光源 −", "lsize:-1"], ["shLight+", "PCSS 光源 +", "lsize:1"]] },
  { group: "太陽光（曝光固定）", items: [["sunP-hdri", "基準（HDRI）", "sun:hdri"], ["sunP-morning", "A 上午", "sun:morning"], ["sunP-afternoon", "B 午後", "sun:afternoon"], ["sunP-low", "C 低角度", "sun:low"], ["sunAz-", "方位 −15°", "az:-15"], ["sunAz+", "方位 +15°", "az:15"], ["sunEl-", "仰角 −5°", "el:-5"], ["sunEl+", "仰角 +5°", "el:5"], ["sunI-", "強度 −0.2", "int:-0.2"], ["sunI+", "強度 +0.2", "int:0.2"], ["sunK-", "色溫 −300K", "kelvin:-300"], ["sunK+", "色溫 +300K", "kelvin:300"], ["sunAlign", "HDRI 方位對齊", "align:toggle"]] },
  { group: "地表材質（Stage 1.4；進入時載入、離開時釋放）", items: [...GROUND_ZONES.map((z) => [`labZone-${z.id}`, z.label, `zone:${z.id}`] as [string, string, string]), ["gVar", "防重複層 開／關", "gvar:toggle"]] },
  { group: "色彩／曝光（Stage 1.3；曝光由方案決定）", items: [["cg-baseline", "基準", "grade:baseline"], ["cg-natural", "A 自然寫實", "grade:natural"], ["cg-cinematic", "B 電影暖陽", "grade:cinematic"], ["cg-fantasy", "C 柔和奇幻", "grade:fantasy"], ["cgAuto", "依區域自動", "gradeAuto:"], ["cgFxaa", "FXAA", "fxaa:toggle"]] },
  { group: "翡翠森林（Stage 2 正式地圖，開發中）", items: [...FOREST_VIEWS.map((v) => [`labZone-${v.id}`, v.label, `zone:${v.id}`] as [string, string, string]), ["stForest", "森林自測（約 5 分）", "selftest:forest"], ["stForestLong", "森林長時間自測（約 15 分）", "selftest:forestLong"], ["stWorld", "全世界路線自測（約 5 分）", "selftest:world"], ["stWorldLong", "全世界長時間自測（約 15 分）", "selftest:worldLong"], ["stShowF", "顯示上次自測", "selftest:show"]] },
  { group: "自然環境展示（Stage 1.6；非正式地圖）", items: [...SHOWCASE_ZONES.map((z) => [`labZone-${z.id}`, z.label.replace("S6 自然環境展示：", "").replace("S6 展示：", ""), `zone:${z.id}`] as [string, string, string]), ["stQuick", "快速自測（約 2 分）", "selftest:quick"], ["stFull", "一鍵自測（約 5 分）", "selftest:full"], ["stLong", "長時間自測（約 15 分）", "selftest:long"], ["stShow", "顯示上次自測", "selftest:show"]] },
  { group: "畫質（Stage 1.5；高畫質尚待 iPhone 驗證）", items: [["qt-low", "低", "tier:low"], ["qt-medium", "中（預設）", "tier:medium"], ["qt-high", "高", "tier:high"], ["qtSave", "保存畫質", "tierSave:"]] },
  { group: "設定", items: [["setSave", "保存設定", "settings:save"], ["setRestore", "恢復已保存", "settings:restore"], ["setReset", "恢復預設設定", "settings:reset"]] },
];

export interface LabPanelHandlers {
  preset(id: HdriPresetId): void;
  ibl(on: boolean): void;
  background(on: boolean): void;
  rotate(deltaDeg: number): void;
  normal(level: number): void;
  zone(id: ZoneId): void;
  resetCamera(): void;
  textureMode(mode: "ktx2" | "original"): void;
  shadowCmd(cmd: string): void;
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
  /** Stage 1.2 extra status rows [data-k, label, value] */
  extraRows?: [string, string, string][];
  /** button ids to highlight */
  on?: string[];
  /** button id → reason (disabled) */
  disabled?: Record<string, string>;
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
#labPanel button:disabled{background:#56616b;color:#a9b2ba}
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
    for (const g of SHADOW_BUTTONS) group(g.group, g.items.map(([id, label, cmd]) => [id, label, () => h.shadowCmd(cmd)] as [string, string, () => void]));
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
      ...(s.extraRows ?? []),
      ...Object.entries(s.disabled ?? {}).map(([id, why]) => [`lab.disabled.${id}`, `停用 ${this.el.querySelector(`[id="${id}"]`)?.textContent ?? id}`, why] as [string, string, string]),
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
    const on = new Set(s.on ?? []);
    for (const g of SHADOW_BUTTONS)
      for (const [id] of g.items) {
        const b = this.el.querySelector<HTMLButtonElement>(`[id="${id}"]`);
        if (!b) continue;
        b.classList.toggle("on", on.has(id));
        const why = s.disabled?.[id];
        b.disabled = !!why;
        b.title = why ?? "";
      }
  }
}
