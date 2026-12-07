/**
 * Debug HUD for the iPhone acceptance test page (not formal game UI).
 * Collapsed: key numbers. Expanded: full device / capability report + test buttons.
 * Placed inside iPhone safe areas.
 */

export interface HudSection {
  title: string;
  rows: Array<[label: string, value: string, warn?: boolean]>;
}

export interface HudButton {
  label: string;
  onClick: () => void;
}

export class DebugOverlay {
  readonly el: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly toggle: HTMLButtonElement;
  private readonly buttons: HTMLDivElement;
  expanded = false;
  /** Called after expand/collapse so the owner can re-render immediately. */
  onToggle: (() => void) | null = null;

  constructor(doc: Document, title: string, actions: HudButton[] = []) {
    this.el = doc.createElement("div");
    this.el.id = "debugOverlay";
    Object.assign(this.el.style, {
      position: "fixed",
      top: "calc(env(safe-area-inset-top) + 6px)",
      left: "calc(env(safe-area-inset-left) + 6px)",
      maxWidth: "min(46vw, 420px)",
      maxHeight: "calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 12px)",
      overflowY: "auto",
      padding: "6px 8px",
      background: "rgba(5,12,20,0.78)",
      color: "#dfe8f1",
      font: "11px/1.35 ui-monospace, Menlo, monospace",
      borderRadius: "8px",
      zIndex: "10",
      userSelect: "none",
      WebkitUserSelect: "none",
    } as Partial<CSSStyleDeclaration>);

    const head = doc.createElement("div");
    Object.assign(head.style, { display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" });
    const h = doc.createElement("strong");
    h.textContent = title;
    h.style.fontSize = "12px";
    this.toggle = doc.createElement("button");
    this.toggle.id = "hudToggle";
    styleButton(this.toggle);
    this.toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setExpanded(!this.expanded);
    });
    head.append(h, this.toggle);

    this.body = doc.createElement("div");
    this.body.style.whiteSpace = "pre";

    this.buttons = doc.createElement("div");
    Object.assign(this.buttons.style, { display: "none", flexWrap: "wrap", gap: "6px", marginTop: "6px" });
    for (const a of actions) {
      const b = doc.createElement("button");
      b.textContent = a.label;
      styleButton(b);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        a.onClick();
      });
      this.buttons.appendChild(b);
    }

    this.el.append(head, this.body, this.buttons);
    this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
    doc.body.appendChild(this.el);
    this.setExpanded(false);
  }

  setExpanded(v: boolean): void {
    this.expanded = v;
    this.toggle.textContent = v ? "收合 ▲" : "展開 ▼";
    this.buttons.style.display = v ? "flex" : "none";
    this.onToggle?.();
  }

  render(collapsed: HudSection, expanded: HudSection[]): void {
    const sections = this.expanded ? [collapsed, ...expanded] : [collapsed];
    const lines: string[] = [];
    for (const s of sections) {
      if (s.title) lines.push(`── ${s.title}`);
      for (const [label, value, warn] of s.rows) lines.push(`${label.padEnd(11)} ${value}${warn ? " ⚠" : ""}`);
    }
    this.body.textContent = lines.join("\n");
  }
}

function styleButton(b: HTMLButtonElement): void {
  Object.assign(b.style, {
    font: "11px -apple-system, sans-serif",
    color: "#0b1a2a",
    background: "#cfe3f5",
    border: "0",
    borderRadius: "5px",
    padding: "4px 8px",
    minHeight: "28px",
  } as Partial<CSSStyleDeclaration>);
}
