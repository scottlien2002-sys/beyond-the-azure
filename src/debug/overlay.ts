/**
 * Debug HUD for the iPhone acceptance test page (not formal game UI).
 * - Collapsed: key numbers. Expanded: full report + test buttons.
 * - Every value is rendered in an element with `data-k="<key>"` so automated tests can compare
 *   what is displayed with the underlying telemetry.
 * - Stays inside iPhone safe areas in landscape and portrait and never covers the whole scene.
 */

export interface HudRow {
  k: string;
  label: string;
  value: string;
  warn?: boolean;
}

export interface HudSection {
  title: string;
  rows: HudRow[];
}

export interface HudButton {
  id: string;
  label: string;
  onClick: () => void;
}

const STYLE = `
#debugOverlay{position:fixed;z-index:10;top:calc(env(safe-area-inset-top) + 6px);left:calc(env(safe-area-inset-left) + 6px);
 max-width:min(46vw,440px);max-height:calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 12px);overflow-y:auto;
 -webkit-overflow-scrolling:touch;padding:6px 8px;background:rgba(5,12,20,.78);color:#dfe8f1;font:11px/1.35 ui-monospace,Menlo,monospace;
 border-radius:8px;user-select:none;-webkit-user-select:none}
@media (orientation:portrait){#debugOverlay{max-width:calc(100vw - env(safe-area-inset-left) - env(safe-area-inset-right) - 12px);max-height:50dvh}}
#debugOverlay .hd{display:flex;align-items:center;gap:8px;margin-bottom:4px}
#debugOverlay .hd strong{font-size:12px}
#debugOverlay .sec{margin-top:4px;color:#9fc3e6}
#debugOverlay .row{display:flex;gap:6px;white-space:nowrap}
#debugOverlay .row .l{min-width:9.5em;color:#b9c7d4}
#debugOverlay .row.warn .v{color:#ffcf6b}
#debugOverlay .btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
#debugOverlay button{font:11px -apple-system,sans-serif;color:#0b1a2a;background:#cfe3f5;border:0;border-radius:5px;padding:4px 8px;min-height:30px}
#hudToast{position:fixed;z-index:11;bottom:calc(env(safe-area-inset-bottom) + 10px);left:50%;transform:translateX(-50%);
 background:rgba(5,12,20,.9);color:#fff;font:13px -apple-system,sans-serif;padding:8px 12px;border-radius:8px;display:none}
`;

export class DebugOverlay {
  readonly el: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly toggle: HTMLButtonElement;
  private readonly buttons: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  expanded = false;
  onToggle: (() => void) | null = null;

  constructor(private readonly doc: Document, title: string, actions: HudButton[] = []) {
    const style = doc.createElement("style");
    style.textContent = STYLE;
    doc.head.appendChild(style);

    this.el = doc.createElement("div");
    this.el.id = "debugOverlay";
    const head = doc.createElement("div");
    head.className = "hd";
    const h = doc.createElement("strong");
    h.textContent = title;
    this.toggle = doc.createElement("button");
    this.toggle.id = "hudToggle";
    this.toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setExpanded(!this.expanded);
    });
    head.append(h, this.toggle);

    this.body = doc.createElement("div");
    this.buttons = doc.createElement("div");
    this.buttons.className = "btns";
    for (const a of actions) {
      const b = doc.createElement("button");
      b.id = a.id;
      b.textContent = a.label;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        a.onClick();
      });
      this.buttons.appendChild(b);
    }
    this.el.append(head, this.body, this.buttons);
    this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
    doc.body.appendChild(this.el);

    this.toastEl = doc.createElement("div");
    this.toastEl.id = "hudToast";
    doc.body.appendChild(this.toastEl);
    this.setExpanded(false);
  }

  setExpanded(v: boolean): void {
    this.expanded = v;
    this.toggle.textContent = v ? "收合 ▲" : "展開 ▼";
    this.buttons.style.display = v ? "flex" : "none";
    this.onToggle?.();
  }

  render(collapsed: HudSection, expanded: HudSection[]): void {
    const frag = this.doc.createDocumentFragment();
    for (const s of this.expanded ? [collapsed, ...expanded] : [collapsed]) {
      if (s.title) {
        const t = this.doc.createElement("div");
        t.className = "sec";
        t.textContent = `── ${s.title}`;
        frag.appendChild(t);
      }
      for (const r of s.rows) {
        const row = this.doc.createElement("div");
        row.className = r.warn ? "row warn" : "row";
        const l = this.doc.createElement("span");
        l.className = "l";
        l.textContent = r.label;
        const v = this.doc.createElement("span");
        v.className = "v";
        v.dataset.k = r.k;
        v.textContent = r.value + (r.warn ? " ⚠" : "");
        row.append(l, v);
        frag.appendChild(row);
      }
    }
    this.body.replaceChildren(frag);
  }

  toast(message: string, ms = 2500): void {
    this.toastEl.textContent = message;
    this.toastEl.style.display = "block";
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toastEl.style.display = "none"), ms);
  }
}
