/**
 * Stage 4.8 / 4.9 — play mode HUD and the Stage 4 Character Lab panel (DOM only; the character logic lives in
 * src/character). Formal game screen: left virtual stick (360°, analogue), right-side camera drag, sword and run
 * buttons, the existing minimap, a small status line. Debug HUD / Rendering Lab stay available behind the ⚙ menu
 * and are hidden by default while playing. Desktop: WASD / arrows, Shift = run, F or Space = sword, drag = camera,
 * wheel = zoom.
 */
import { fitPixelCost } from "../rendering/dynamicResolution.ts";
import type { CharacterSystem, AnimOverride } from "../character/characterSystem.ts";
import { SKILLS, SKILL_ORDER, type SkillId } from "../battle/skills.ts";

const SKILL_ICON: Record<SkillId, string> = {
  moon: '<path d="M17 4a11 11 0 1 0 3.5 14.5A9.5 9.5 0 0 1 17 4z" fill="currentColor"/>',
  dash: '<path d="M3 8h9M2 12h11M5 16h7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 5l9 7-9 7 3-7z" fill="currentColor"/>',
  nova: '<path d="M12 1l2.2 7 6.3-3.6-3.6 6.3L23 12l-6.1 1.3 3.6 6.3-6.3-3.6L12 23l-2.2-7-6.3 3.6 3.6-6.3L1 12l6.1-1.3-3.6-6.3L9.8 8z" fill="currentColor"/>',
  judge: '<path d="M12 1l2 4v9h-4V5z" fill="currentColor"/><path d="M7 14.5h10M12 15v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M4 21.5h16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
};


export interface PlayHost {
  character: CharacterSystem;
  /** make the forest area the active one (async: resolves through `ready`) */
  /** ask the lab to make the forest the active area (safe to repeat) */
  enterForest(): void;
  /** orbit the lab camera around a world point (Character Lab stage) */
  lookAt(x: number, y: number, z: number, radius: number): void;
  toast(msg: string): void;
  baseUrl: string;
  /** lab / forest state the game entry waits on */
  world(): { labReady: boolean; labError: string | null; forestState: string; forestError: string | null; forestActive: boolean; zoneIsForest: boolean; busy: boolean };
  /** load the character again after a failure (forest already resident) */
  retryCharacter(): Promise<void>;
  /** everything worth copying into a bug report */
  diagnostics(): Record<string, unknown>;
  /** Stage 4-R1.2 render scale: "dynamic" or a fixed factor (1 = 100 % of the tier's resolution) */
  renderScale(): RenderScaleInfo;
  setRenderScale(mode: "dynamic" | number): void;
  /** Stage 4-R1.1 bottleneck analysis: settings that can be switched for an A/B measurement on the device */
  abVariants(): AbVariant[];
  /** per-frame render counters (cheap) */
  counters(): { drawCalls: number; triangles: number; activeMeshes: number };
  /** end-of-run totals: GPU texture estimate, context losses, JS errors, non-finite values, engine / loop instances */
  health(): { textureMB: number; contextLost: number; jsErrors: number; nonFinite: number; engines: number; scenes: number; loops: number; tier: string; build: string; renderSize: string; mapId: string };
}

export interface RenderScaleInfo { mode: "dynamic" | "fixed"; scale: number; adjustments: number; ups: number; downs: number; size: string; megapixels: number; smoothedFps: number }
export interface AbVariant { id: string; label: string; apply(): void | Promise<void>; restore(): void | Promise<void> }
export interface AbRow { id: string; label: string; avgFps: number; low1Fps: number; frameMs: number; renderSize: string; megapixels: number; frames: number }
export interface AbResult {
  measured: boolean;
  sceneMode: string;
  build: string;
  tier: string;
  secondsPerVariant: number;
  rows: AbRow[];
  /** frame time = fixed + perMegapixel × megapixels, fitted over the render-scale rows */
  pixelFit: { fixedMs: number; perMegapixelMs: number; r2: number; pixelSharePercent: number } | null;
  /** the display refresh limit hides differences when the base case already runs at it */
  capped: boolean;
  text: string;
}

export type EntryTarget = "play" | "charlab";
export type EntryStage = "init" | "forest" | "model" | "equipment" | "animation" | "prepare" | "controller" | "done";
export interface EntryFailure { stage: EntryStage; label: string; reason: string; asset: string; diagnostics: string }

/** Stage 4.10 iPhone targets */
export const PERF_TARGET = { avgFps: 45, low1Fps: 30, drawCalls: 250, triangles: 300000, textureMB: 128 } as const;

export interface PerfResult {
  seconds: number;
  frames: number;
  avgFps: number;
  medianFps: number;
  low1Fps: number;
  frameMsAvg: number;
  frameMsMax: number;
  cpuUpdateMsAvg: number;
  animMsAvg: number;
  capeMsAvg: number;
  gpuTime: "Unsupported";
  drawCallsMax: number;
  trianglesMax: number;
  activeMeshesMax: number;
  activeBones: number;
  textureMB: number;
  jsHeapMB: number | "Unsupported";
  contextLost: number;
  jsErrors: number;
  nonFinite: number;
  engines: number;
  scenes: number;
  loops: number;
  tier: string;
  build: string;
  renderSize: string;
  distanceM: number;
  /** Stage 4-R1.9 */
  renderScale: number;
  renderScaleMin: number;
  dynamicResolution: boolean;
  resolutionAdjustments: number;
  jumpCount: number;
  attackCount: number;
  /** where the numbers were taken — a report is only a game measurement when sceneMode is "Game" */
  sceneMode: "Game" | "Character Lab" | "Rendering Lab";
  mapId: string;
  characterLoaded: boolean;
  controllerActive: boolean;
  capeSimulationActive: boolean;
  /** false when the run was refused because the game was not running */
  measured: boolean;
  /** engineering stability: context loss, JS errors, NaN, engine / scene / loop counts */
  stabilityPass: boolean;
  /** performance targets: FPS, 1% low, draw calls, triangles, texture memory */
  performancePass: boolean;
  /** both of the above */
  pass: boolean;
  text: string;
}

const css = `
body.bta-play #labPanel, body.bta-play #labToggle, body.bta-play #selfTestPanel { display: none !important; }
body.bta-play:not(.bta-debug) #debugOverlay, body.bta-play:not(.bta-debug) #hudToggle { display: none !important; }
body.bta-play #forestMinimap { bottom: auto !important; top: max(8px, env(safe-area-inset-top)) !important; }
body.bta-play #forestMinimap button, body.bta-play #forestMinimap > div:last-child { display: none !important; }
#playHud { position: fixed; inset: 0; z-index: 30; display: none; touch-action: none; -webkit-user-select: none; user-select: none; font: 13px -apple-system, system-ui, sans-serif; color: #eef3f8; }
body.bta-play #playHud { display: block; }
#playLook { position: absolute; inset: 0; }
#playStickZone { position: absolute; left: 0; bottom: 0; width: 42%; height: 70%; }
#playStick { position: absolute; width: 120px; height: 120px; margin: -60px 0 0 -60px; border-radius: 50%; border: 2px solid rgba(255,255,255,.35); background: rgba(10,20,30,.25); left: calc(max(20px, env(safe-area-inset-left)) + 76px); bottom: calc(max(16px, env(safe-area-inset-bottom)) + 16px); top: auto; margin-bottom: 0; pointer-events: none; }
#playKnob { position: absolute; left: 50%; top: 50%; width: 52px; height: 52px; margin: -26px 0 0 -26px; border-radius: 50%; background: rgba(255,255,255,.55); }
.playBtn { position: absolute; width: 64px; height: 64px; border-radius: 50%; border: 2px solid rgba(255,255,255,.5); background: rgba(12,24,38,.55); color: #fff; font-size: 14px; font-weight: 600; display: flex; align-items: center; justify-content: center; }
.playBtn.on { background: rgba(214,168,60,.8); border-color: #ffe9a8; color: #1b1405; }
/* Stage 4-R1.7: right-hand cluster — attack is the largest and sits under the thumb; all inside the safe area */
#playAttack { width: 88px; height: 88px; font-size: 17px; right: calc(max(14px, env(safe-area-inset-right)) + 4px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 6px); background: rgba(120,28,28,.6); border-color: rgba(255,210,200,.7); }
#playAttack.on { background: rgba(214,90,60,.85); }
#playJump { width: 66px; height: 66px; right: calc(max(14px, env(safe-area-inset-right)) + 102px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 4px); }
/* Stage 5.1: dodge step, below the sword button and left of the jump button */
#playDodge { width: 54px; height: 54px; font-size: 15px; right: calc(max(14px, env(safe-area-inset-right)) + 180px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 4px); background: rgba(22,60,84,.6); border-color: rgba(170,225,255,.7); }
#playRun { width: 56px; height: 56px; right: calc(max(14px, env(safe-area-inset-right)) + 92px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 80px); }
/* left of the jump button, clear of the minimap above the attack button on short screens */
#playSword { width: 56px; height: 56px; font-size: 13px; right: calc(max(14px, env(safe-area-inset-right)) + 176px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 62px); }
/* Stage 6: four skills in a square above the run / sword buttons, left of the minimap */
.skillBtn { width: 46px; height: 46px; --c: #8fc4ff; border-color: var(--c); background: radial-gradient(circle at 50% 35%, rgba(60,90,140,.75), rgba(10,16,30,.8)); color: var(--c); }
.skillBtn svg { width: 25px; height: 25px; pointer-events: none; filter: drop-shadow(0 0 3px var(--c)); }
.skillBtn .cd, .skillBtn .n { position: absolute; inset: 0; border-radius: 50%; pointer-events: none; } .skillBtn .n { display: flex; align-items: center; justify-content: center; color: #fff; font-size: 17px; text-shadow: 0 0 4px #000; }
.skillBtn.ready { box-shadow: 0 0 9px -1px var(--c); } .skillBtn.poor { filter: grayscale(.75) brightness(.7); } .skillBtn.cast { background: var(--c); color: #0b1420; }
.skillBtn.pop { animation: skillPop .4s ease-out; } @keyframes skillPop { 0% { transform: scale(1); } 40% { transform: scale(1.18); box-shadow: 0 0 20px 3px var(--c); } 100% { transform: scale(1); } }
#skill-moon { right: calc(max(14px, env(safe-area-inset-right)) + 190px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 124px); --c: #8fc9ff; }
#skill-dash { right: calc(max(14px, env(safe-area-inset-right)) + 138px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 142px); --c: #8df0cf; }
#skill-nova { right: calc(max(14px, env(safe-area-inset-right)) + 190px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 176px); --c: #c3a6ff; }
#skill-judge { right: calc(max(14px, env(safe-area-inset-right)) + 138px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 194px); --c: #ffd978; }
.playBtn { touch-action: none; -webkit-tap-highlight-color: transparent; }
#playMenuBtn { position: absolute; left: max(10px, env(safe-area-inset-left)); top: max(8px, env(safe-area-inset-top)); width: 38px; height: 38px; border-radius: 8px; border: 1px solid rgba(255,255,255,.4); background: rgba(12,24,38,.55); color: #fff; font-size: 18px; }
#playStatus { position: absolute; left: calc(max(10px, env(safe-area-inset-left)) + 46px); top: calc(max(8px, env(safe-area-inset-top)) + 9px); text-shadow: 0 1px 2px #000; opacity: .9; pointer-events: none; }
#playPerf { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); max-width: 92vw; max-height: 86vh; overflow: auto; display: none; background: rgba(8,14,22,.95); border: 1px solid #3a5068; border-radius: 8px; padding: 10px 12px; color: #e8eef5; font: 11px/1.45 ui-monospace, Menlo, monospace; white-space: pre-wrap; -webkit-user-select: text; user-select: text; z-index: 60; }
#playPerf button { margin: 6px 6px 0 0; padding: 6px 10px; border-radius: 6px; border: 1px solid #4d6a88; background: #16273a; color: #e8eef5; font-size: 12px; }
#playLoad { position: fixed; inset: 0; z-index: 70; display: none; align-items: center; justify-content: center; background: rgba(6,12,20,.88); color: #e8eef5; font: 13px/1.5 -apple-system, system-ui, sans-serif; touch-action: manipulation; }
#playLoadBox { width: min(92vw, 460px); max-height: 92vh; overflow: auto; padding: 12px 16px; border: 1px solid #3a5068; border-radius: 10px; background: #0d1826; -webkit-user-select: text; user-select: text; }
#playLoadBox h3 { margin: 0 0 8px; font-size: 15px; } #playLoadBox h4 { margin: 10px 0 4px; color: #ff9a8a; font-size: 13px; }
#playLoadBox .ok { color: #8fd6a0; } #playLoadBox .now { color: #fff; font-weight: 600; } #playLoadBox .todo { color: #6f8196; } #playLoadBox .fail { color: #ff8a7a; font-weight: 600; }
#playLoadSub { margin-top: 6px; color: #9fb2c6; font-size: 11px; }
#playLoadDiag { width: 100%; height: 72px; margin-top: 8px; box-sizing: border-box; background: #08111c; color: #c8d6e4; border: 1px solid #2c4058; border-radius: 6px; font: 10px/1.35 ui-monospace, Menlo, monospace; }
#playLoadBox button { margin: 8px 8px 0 0; padding: 8px 14px; border-radius: 6px; border: 1px solid #4d6a88; background: #16273a; color: #e8eef5; font-size: 13px; }
#playLoadRetry { background: #245a8f !important; font-weight: 600; }
#playMenu { position: absolute; left: max(10px, env(safe-area-inset-left)); top: calc(max(8px, env(safe-area-inset-top)) + 44px); display: none; background: rgba(8,14,22,.92); border: 1px solid #3a5068; border-radius: 8px; padding: 6px; }
#playMenu button, #charLab button, #playEnter { display: block; margin: 4px 0; padding: 7px 10px; min-width: 150px; border-radius: 6px; border: 1px solid #4d6a88; background: #16273a; color: #e8eef5; font-size: 12px; text-align: left; }
#playEnter { position: fixed; z-index: 45; left: 50%; bottom: max(10px, env(safe-area-inset-bottom)); transform: translateX(-50%); min-width: 0; font-size: 14px; font-weight: 600; padding: 9px 18px; background: #24507a; }
body.bta-play #playEnter, body.bta-charlab #playEnter { display: none; }
#charLab { position: fixed; z-index: 46; right: max(8px, env(safe-area-inset-right)); top: max(8px, env(safe-area-inset-top)); max-height: 92vh; overflow: auto; width: 236px; display: none; background: rgba(8,14,22,.92); border: 1px solid #3a5068; border-radius: 8px; padding: 6px 8px; color: #e8eef5; font: 12px/1.4 -apple-system, system-ui, sans-serif; touch-action: pan-y; }
body.bta-charlab #charLab { display: block; }
body.bta-charlab #labPanel, body.bta-charlab #labToggle, body.bta-charlab #forestMinimap { display: none !important; }
#charLab h4 { margin: 8px 0 2px; font-size: 12px; color: #9fc3e6; }
#charLab .row { display: flex; flex-wrap: wrap; gap: 4px; }
#charLab .row button { display: inline-block; min-width: 0; margin: 0; padding: 5px 7px; }
#charLab button.on { background: #2d6a9f; border-color: #9fd0ff; }
#charLab input[type=range] { width: 100%; }
#charLab pre { margin: 4px 0 0; white-space: pre-wrap; font: 11px/1.35 ui-monospace, Menlo, monospace; color: #cfe3f5; }
#charCompare { position: fixed; z-index: 47; inset: 6% 4%; display: none; background: rgba(4,8,12,.96); border: 1px solid #3a5068; border-radius: 8px; overflow: auto; padding: 8px; }
#charCompare img { max-width: 100%; display: block; margin-bottom: 8px; }
`;

export interface PlayMode {
  enter(): void;
  exit(): void;
  playing(): boolean;
  openCharLab(on: boolean): void;
  /** test hooks */
  stick(x: number, y: number): void;
  setRun(on: boolean): void;
  /** entry state machine: what is on the loading screen right now, and how the last entry ended */
  entryState(): { active: boolean; target: EntryTarget | null; stage: EntryStage | null; failure: EntryFailure | null; last: { target: EntryTarget; ok: boolean; ms: number; log: { stage: EntryStage; atMs: number }[]; failure: EntryFailure | null } | null };
  /** record the frame times of the next `seconds` of play and return the 4.10 report */
  perfTest(seconds: number): Promise<PerfResult>;
  /** Stage 4-R1.1 */
  abTest(secondsPerVariant: number): Promise<AbResult>;
  hudState(): { play: boolean; charLab: boolean; debug: boolean; stickVisible: boolean; buttons: string[]; run: boolean; status: string };
}

export function initPlayMode(doc: Document, host: PlayHost): PlayMode {
  const ch = host.character;
  const style = doc.createElement("style");
  style.textContent = css;
  doc.head.appendChild(style);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, id?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (id) e.id = id;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const hud = el("div", "playHud");
  const look = el("div", "playLook");
  const zone = el("div", "playStickZone");
  const stick = el("div", "playStick");
  const knob = el("div", "playKnob");
  stick.appendChild(knob);
  const bSword = el("button", "playSword", "拔劍");
  bSword.className = "playBtn";
  const bRun = el("button", "playRun", "跑");
  bRun.className = "playBtn";
  const bAtk = el("button", "playAttack", "攻擊");
  bAtk.className = "playBtn";
  const bJump = el("button", "playJump", "跳");
  bJump.className = "playBtn";
  const bDodge = el("button", "playDodge", "閃");
  bDodge.className = "playBtn";
  const bSkills = SKILL_ORDER.map((id) => {
    const b = el("button", `skill-${id}`);
    b.className = "playBtn skillBtn ready";
    b.setAttribute("aria-label", `${SKILLS[id].name}：${SKILLS[id].hint}`);
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none">${SKILL_ICON[id]}</svg><span class="cd"></span><span class="n"></span>`;
    b.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); ch.pressSkill(id); });
    return b;
  });
  const bMenu = el("button", "playMenuBtn", "⚙");
  const status = el("div", "playStatus", "");
  const menu = el("div", "playMenu");
  hud.append(look, zone, stick, bSword, bRun, bJump, bDodge, bAtk, ...bSkills, bMenu, status, menu);
  doc.body.appendChild(hud);
  const enterBtn = el("button", "playEnter", "▶ 進入遊戲（第三人稱探索）");
  doc.body.appendChild(enterBtn);

  let run = false;
  let charLab = false;
  const body = doc.body;
  const keys = new Set<string>();
  const sync = () => {
    bRun.classList.toggle("on", run);
    const w = ch.weapon.state;
    bSword.textContent = w === "Sheathed" ? "拔劍" : w === "Drawn" ? "收劍" : "…";
    bSword.classList.toggle("on", w === "Drawn");
    bAtk.classList.toggle("on", ch.combat.busy);
    // Shift held on a keyboard runs too (before R1 this line dropped it again every 200 ms)
    ch.input.run = run || keys.has("shift");
  };
  // ---- Stage 4.10-HF1: game entry -------------------------------------------------------------------------------
  // One state machine for the three ways in (home button, ?play=1, ?charlab=1). It waits for what actually has to
  // exist — the lab, the forest area, the character's own load stages — shows that on screen, and ends either in
  // the game or in an error panel. Before HF1 the request was sent once, immediately: the lab's own start-up reset
  // the zone afterwards, the forest was released again, and a latch ignored every later tap.
  const STEPS: [EntryStage, string][] = [
    ["init", "正在初始化遊戲"],
    ["forest", "正在載入翡翠森林"],
    ["model", "正在載入人物模型"],
    ["equipment", "正在載入人物裝備"],
    ["animation", "正在初始化動畫及披風"],
    ["prepare", "正在準備畫面（著色器）"],
    ["controller", "正在初始化角色控制"],
    ["done", "載入完成"],
  ];
  const STALL_MS = 180000;
  const loadEl = el("div", "playLoad");
  doc.body.appendChild(loadEl);
  let entry: { target: EntryTarget; stage: EntryStage; t0: number; stageT: number; lastAsk: number; timer: number; log: { stage: EntryStage; atMs: number }[]; failure: EntryFailure | null } | null = null;
  let lastEntry: { target: EntryTarget; ok: boolean; ms: number; log: { stage: EntryStage; atMs: number }[]; failure: EntryFailure | null } | null = null;
  const view0 = doc.defaultView!;
  const now = () => view0.performance.now();
  const renderLoad = () => {
    if (!entry) { loadEl.style.display = "none"; return; }
    loadEl.style.display = "flex";
    loadEl.textContent = "";
    const box = el("div", "playLoadBox");
    box.appendChild(el("h3", undefined, entry.target === "play" ? "蒼穹之境 — 進入遊戲" : "蒼穹之境 — Character Lab"));
    const f = entry.failure;
    const at = STEPS.findIndex((x) => x[0] === entry!.stage);
    for (const [k, [, label]] of STEPS.entries()) {
      // on a failure only the failed step is listed, so the reason and the buttons fit a landscape phone screen
      if (f && k !== at) continue;
      const row = el("div", undefined, `${f && k === at ? "✗" : k < at || entry.stage === "done" ? "✓" : k === at ? "▶" : "・"} ${label}`);
      row.className = f && k === at ? "fail" : k < at || entry.stage === "done" ? "ok" : k === at ? "now" : "todo";
      box.appendChild(row);
    }
    if (f) {
      box.appendChild(el("h4", undefined, "載入失敗"));
      box.appendChild(el("div", undefined, `失敗階段：${f.label}`));
      box.appendChild(el("div", undefined, `錯誤原因：${f.reason}`));
      box.appendChild(el("div", undefined, `失敗資產：${f.asset || "（無對應資產）"}`));
      const ta = el("textarea", "playLoadDiag");
      ta.readOnly = true;
      ta.value = f.diagnostics;
      const retry = el("button", "playLoadRetry", "重新嘗試");
      retry.onclick = retryEntry;
      const copy = el("button", "playLoadCopy", "複製診斷資料");
      copy.onclick = () => {
        const done = () => host.toast("已複製診斷資料");
        const manual = () => { ta.focus(); ta.select(); host.toast("請手動選取下方文字複製"); };
        const c = view0.navigator.clipboard;
        if (c?.writeText) c.writeText(f.diagnostics).then(done).catch(manual);
        else manual();
      };
      const back = el("button", "playLoadBack", "返回 Rendering Lab");
      back.onclick = cancelEntry;
      const btns = el("div");
      btns.append(retry, copy, back);
      box.append(btns, ta);
    } else if (entry.stage !== "done") {
      box.appendChild(el("div", "playLoadSub", `已等待 ${Math.round((now() - entry.t0) / 1000)} 秒`));
      const back = el("button", "playLoadBack", "取消");
      back.onclick = cancelEntry;
      box.appendChild(back);
    }
    loadEl.appendChild(box);
  };
  const setStage = (st: EntryStage) => {
    if (!entry || entry.stage === st) return;
    entry.stage = st;
    entry.stageT = now();
    entry.log.push({ stage: st, atMs: Math.round(now() - entry.t0) });
  };
  const stopTimer = () => { if (entry && entry.timer) { view0.clearInterval(entry.timer); entry.timer = 0; } };
  const failEntry = (reason: string, asset: string) => {
    if (!entry || entry.failure) return;
    stopTimer();
    const label = STEPS.find((x) => x[0] === entry!.stage)![1];
    const diag = { failedStage: label, reason, asset, target: entry.target, waitedMs: Math.round(now() - entry.t0), stages: entry.log, character: { loadStage: ch.loadStage, loadError: ch.loadError, status: ch.status, loaded: ch.loaded }, world: host.world(), ...host.diagnostics() };
    entry.failure = { stage: entry.stage, label, reason, asset, diagnostics: JSON.stringify(diag, null, 1) };
    lastEntry = { target: entry.target, ok: false, ms: Math.round(now() - entry.t0), log: entry.log, failure: entry.failure };
    renderLoad();
  };
  function cancelEntry(): void {
    stopTimer();
    entry = null;
    body.classList.remove("bta-charlab");
    charLab = false;
    renderLoad();
  }
  const CHAR_STAGE: Record<string, EntryStage> = { idle: "forest", model: "model", equipment: "equipment", animation: "animation", ready: "prepare", failed: "model" };
  const finishEntry = () => {
    if (!entry) return;
    setStage("controller");
    if (entry.target === "play") {
      ch.labStage = false;
      ch.setPlaying(true);
      if (!ch.playing) { failEntry("角色控制器無法啟動（人物未完成載入）", ""); return; }
      body.classList.add("bta-play");
      sync();
    } else {
      charLab = true;
      body.classList.add("bta-charlab");
      ch.labStage = true;
      stage();
    }
    setStage("done");
    stopTimer();
    lastEntry = { target: entry.target, ok: true, ms: Math.round(now() - entry.t0), log: entry.log, failure: null };
    renderLoad();
    const mine = entry;
    view0.setTimeout(() => { if (entry === mine) { entry = null; renderLoad(); } }, 500);
  };
  const tick = () => {
    if (!entry || entry.failure || entry.stage === "done") return;
    let w;
    try {
      w = host.world();
    } catch (e) {
      failEntry(`無法讀取場景狀態：${String(e)}`, "");
      return;
    }
    if (w.labError) { setStage("init"); failEntry(w.labError, ""); return; }
    if (!w.labReady) setStage("init");
    else if (ch.loadStage === "failed") {
      const e = ch.loadError;
      setStage(CHAR_STAGE[e?.stage ?? "model"] ?? "model");
      failEntry(e?.message ?? "人物載入失敗", e?.asset ?? "");
      return;
    } else if (w.forestState === "failed") {
      setStage("forest");
      failEntry(w.forestError ?? "翡翠森林載入失敗", (/assets\/[^\s"')）]+/.exec(w.forestError ?? "") ?? [""])[0]);
      return;
    } else if (w.forestState !== "resident") {
      // (re)issue the request: the lab resets its zone when it finishes booting, and a release may have been queued
      if ((w.forestState !== "loading" || !w.zoneIsForest) && now() - entry.lastAsk > 1000) { entry.lastAsk = now(); host.enterForest(); }
      setStage(CHAR_STAGE[ch.loadStage] ?? "forest");
    } else if (ch.loadStage === "model" || ch.loadStage === "equipment" || ch.loadStage === "animation") {
      // the forest is already resident and the character is (re)loading on its own: a retry after a failure
      setStage(CHAR_STAGE[ch.loadStage]!);
    } else if (!w.forestActive || w.busy) {
      if (!w.forestActive && now() - entry.lastAsk > 1000) { entry.lastAsk = now(); host.enterForest(); }
      setStage("prepare");
    } else if (!ch.loaded) {
      setStage("model");
      failEntry(`翡翠森林已載入，但人物沒有載入（狀態：${ch.status}）`, "assets/characters/character-manifest.json");
      return;
    } else {
      finishEntry();
      return;
    }
    if (now() - entry.stageT > STALL_MS) { failEntry(`這個階段已超過 ${STALL_MS / 1000} 秒沒有進展`, ""); return; }
    renderLoad();
  };
  const beginEntry = (target: EntryTarget) => {
    if (entry && !entry.failure && entry.target === target) return; // already on its way: a second tap is harmless
    stopTimer();
    if (target === "play" && ch.playing) return;
    // a previous attempt may have ended in a failure: start that part again before the first look at the state,
    // otherwise the old error would be reported straight back
    try {
      const w0 = host.world();
      if (w0.labReady && w0.forestState === "failed") host.enterForest();
      else if (ch.loadStage === "failed" && w0.forestState === "resident") host.retryCharacter().catch(() => undefined); // the state machine reads character.loadError
    } catch {
      /* reported by tick() */
    }
    entry = { target, stage: "init", t0: now(), stageT: now(), lastAsk: -1e9, timer: 0, log: [{ stage: "init", atMs: 0 }], failure: null };
    renderLoad();
    entry.timer = view0.setInterval(tick, 150);
    tick();
  };
  function retryEntry(): void {
    if (!entry) return;
    const target = entry.target;
    entry = null;
    beginEntry(target);
  }
  const enter = () => {
    if (charLab) closeCharLab();
    beginEntry("play");
  };
  const exit = () => {
    if (entry && entry.target === "play") cancelEntry();
    ch.setPlaying(false);
    setStick(0, 0);
    body.classList.remove("bta-play", "bta-debug");
    menu.style.display = "none";
  };
  // click is what iOS Safari delivers for a tap on a <button>; pointerup covers in-app browsers that swallow the
  // synthetic click. beginEntry ignores the duplicate.
  enterBtn.addEventListener("click", enter);
  enterBtn.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") enter(); });

  // ---- virtual stick: appears where the left thumb lands, analogue, 360°
  const R = 52;
  let stickId = -1, sx = 0, sy = 0;
  const setStick = (x: number, y: number) => {
    const l = Math.hypot(x, y), k = l > 1 ? 1 / l : 1;
    ch.input.x = x * k;
    ch.input.y = y * k;
    knob.style.transform = `translate(${x * k * R}px, ${-y * k * R}px)`;
  };
  zone.addEventListener("pointerdown", (e) => {
    if (stickId >= 0) return;
    stickId = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    sx = e.clientX; sy = e.clientY;
    stick.style.left = `${sx}px`; stick.style.top = `${sy}px`; stick.style.bottom = "auto"; stick.style.marginTop = "-60px";
    setStick(0, 0);
    e.preventDefault();
  });
  zone.addEventListener("pointermove", (e) => {
    if (e.pointerId !== stickId) return;
    setStick((e.clientX - sx) / R, -(e.clientY - sy) / R);
  });
  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    stickId = -1;
    setStick(0, 0);
    stick.style.left = ""; stick.style.top = ""; stick.style.bottom = ""; stick.style.marginTop = "";
  };
  zone.addEventListener("pointerup", endStick);
  zone.addEventListener("pointercancel", endStick);
  // the capture can be taken away without an up / cancel (system gesture): never leave the stick pushed
  zone.addEventListener("lostpointercapture", endStick);

  // ---- camera drag (anywhere outside the stick zone and the buttons) + pinch / wheel zoom
  const drags = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  // desktop: a left click that does not turn into a drag is an attack
  let click: { id: number; x: number; y: number; moved: boolean } | null = null;
  look.addEventListener("pointerdown", (e) => {
    look.setPointerCapture(e.pointerId);
    drags.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = 0;
    click = e.pointerType === "mouse" && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false } : null;
  });
  look.addEventListener("pointermove", (e) => {
    const d = drags.get(e.pointerId);
    if (!d) return;
    if (drags.size >= 2) {
      const [a, b] = [...drags.values()];
      d.x = e.clientX; d.y = e.clientY;
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      if (pinch) ch.zoomCamera((pinch - dist) * 0.012);
      pinch = dist;
      return;
    }
    if (click && click.id === e.pointerId && Math.hypot(e.clientX - click.x, e.clientY - click.y) > 6) click.moved = true;
    const k = 0.0052;
    ch.rotateCamera((e.clientX - d.x) * k, (e.clientY - d.y) * k * 0.8);
    d.x = e.clientX; d.y = e.clientY;
  });
  const endDrag = (e: PointerEvent) => {
    drags.delete(e.pointerId);
    pinch = 0;
    if (click && click.id === e.pointerId && !click.moved && e.type === "pointerup" && ch.playing) ch.pressAttack();
    if (click && click.id === e.pointerId) click = null;
  };
  look.addEventListener("lostpointercapture", (e) => { drags.delete(e.pointerId); pinch = 0; });
  look.addEventListener("pointerup", endDrag);
  look.addEventListener("pointercancel", endDrag);
  look.addEventListener("wheel", (e) => ch.zoomCamera(e.deltaY * 0.004), { passive: true });

  bSword.addEventListener("pointerdown", (e) => { e.stopPropagation(); ch.toggleWeapon(); sync(); });
  bRun.addEventListener("pointerdown", (e) => { e.stopPropagation(); run = !run; sync(); });
  // attack / jump: one press = one request (the controllers buffer it); a held finger does not repeat
  bAtk.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); ch.pressAttack(); });
  bJump.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); ch.pressJump(); });
  bDodge.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); ch.pressDodge(); });
  for (const b of [bSword, bRun, bAtk, bJump, bDodge, ...bSkills]) b.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---- ⚙ menu
  const item = (label: string, fn: () => void) => { const b = el("button", undefined, label); b.onclick = () => { menu.style.display = "none"; fn(); }; menu.appendChild(b); return b; };
  bMenu.addEventListener("pointerdown", (e) => { e.stopPropagation(); menu.style.display = menu.style.display === "block" ? "none" : "block"; });
  item("顯示／隱藏除錯 HUD", () => body.classList.toggle("bta-debug"));
  item("回到出生點", () => ch.respawn());
  item("效能量測（60 秒，請邊走邊跑）", () => { void perfTest(60); });
  // Stage 4-R1.2: render scale — 3D resolution only; the HUD stays sharp
  const scaleLabel = () => { const r = host.renderScale(); return `解析度：${r.mode === "dynamic" ? `動態（目前 ${Math.round(r.scale * 100)}%）` : `固定 ${Math.round(r.scale * 100)}%`}｜點擊切換`; };
  const scaleBtn = item(scaleLabel(), () => {
    const r = host.renderScale();
    const order: ("dynamic" | number)[] = ["dynamic", 1, 0.9, 0.85, 0.8, 0.75];
    const cur = r.mode === "dynamic" ? 0 : Math.max(1, order.indexOf(r.scale));
    host.setRenderScale(order[(cur + 1) % order.length]!);
    scaleBtn.textContent = scaleLabel();
    host.toast(scaleLabel().split("｜")[0]!);
  });
  bMenu.addEventListener("pointerdown", () => { scaleBtn.textContent = scaleLabel(); });
  item("瓶頸 A/B 測試（約 80 秒，請站著不動）", () => { void abTest(5); });
  item("Character Lab（角色檢視）", () => { exit(); openCharLab(true); });
  item("返回 Rendering Lab", exit);

  // ---- Stage 4.10: performance recorder (the numbers the iPhone acceptance needs, measured on the device itself)
  const perfEl = el("div", "playPerf");
  hud.appendChild(perfEl);
  let recording = false;
  const perfTest = (seconds: number): Promise<PerfResult> =>
    new Promise((resolve) => {
      if (recording) { host.toast("效能量測進行中"); return; }
      const mode = (): PerfResult["sceneMode"] => (ch.playing ? "Game" : charLab ? "Character Lab" : "Rendering Lab");
      if (!ch.playing) {
        // HF1: a 60 s game measurement taken in the Rendering Lab is not a game measurement — refuse, and say so
        const h = host.health();
        const text = [`正式遊戲效能量測 — 未執行`, `目前不是正式遊戲模式（Scene Mode：${mode()}）。`, `請先進入遊戲（▶ 進入遊戲），再從 ⚙ 選單執行效能量測。`, `Build Version：${h.build}｜Quality Tier：${h.tier}`].join("\n");
        perfEl.textContent = text;
        const close = el("button", undefined, "關閉"); close.onclick = () => { perfEl.style.display = "none"; };
        perfEl.append(doc.createElement("br"), close);
        perfEl.style.display = "block";
        host.toast("目前不是正式遊戲模式，無法量測遊戲效能");
        resolve({ seconds: 0, frames: 0, avgFps: 0, medianFps: 0, low1Fps: 0, frameMsAvg: 0, frameMsMax: 0, cpuUpdateMsAvg: 0, animMsAvg: 0, capeMsAvg: 0, gpuTime: "Unsupported", drawCallsMax: 0, trianglesMax: 0, activeMeshesMax: 0, activeBones: 0, textureMB: 0, jsHeapMB: "Unsupported", contextLost: h.contextLost, jsErrors: h.jsErrors, nonFinite: h.nonFinite, engines: h.engines, scenes: h.scenes, loops: h.loops, tier: h.tier, build: h.build, renderSize: h.renderSize, distanceM: 0, renderScale: host.renderScale().scale, renderScaleMin: host.renderScale().scale, dynamicResolution: host.renderScale().mode === "dynamic", resolutionAdjustments: 0, jumpCount: 0, attackCount: 0, sceneMode: mode(), mapId: h.mapId, characterLoaded: ch.loaded, controllerActive: false, capeSimulationActive: false, measured: false, stabilityPass: false, performancePass: false, pass: false, text });
        return;
      }
      let leftGame = false;
      recording = true;
      const rs0 = host.renderScale(), i0 = ch.info();
      let minScale = rs0.scale;
      const atk0 = i0.combat.count.A1! + i0.combat.count.A2! + i0.combat.count.A3!, jump0 = i0.jump.count;
      perfEl.style.display = "none";
      const dts: number[] = [];
      let last = 0, t0 = 0, dc = 0, tri = 0, meshes = 0, anim = 0, cape = 0, total = 0, n = 0, dist = 0;
      let px = ch.info().pos[0], pz = ch.info().pos[2];
      const view = doc.defaultView!;
      const frame = (now: number) => {
        if (!t0) t0 = now;
        if (last) dts.push(now - last);
        last = now;
        const c = host.counters(), t = ch.timings();
        if (!ch.playing) leftGame = true;
        minScale = Math.min(minScale, host.renderScale().scale);
        dc = Math.max(dc, c.drawCalls); tri = Math.max(tri, c.triangles); meshes = Math.max(meshes, c.activeMeshes);
        anim += t.anim; cape += t.cape; total += t.total; n++;
        if (n % 30 === 0) {
          const p = ch.info().pos;
          dist += Math.hypot(p[0] - px, p[2] - pz); px = p[0]; pz = p[2];
          status.textContent = `效能量測中… ${Math.max(0, Math.ceil(seconds - (now - t0) / 1000))} 秒`;
        }
        if (now - t0 < seconds * 1000 || dts.length < 2) { view.requestAnimationFrame(frame); return; }
        const sorted = [...dts].sort((a, b) => a - b);
        const sum = dts.reduce((a, b) => a + b, 0);
        const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))]!;
        const h = host.health();
        const ci = ch.info();
        const rs1 = host.renderScale();
        const heap = (view.performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        const r1 = (x: number) => Math.round(x * 10) / 10, r2 = (x: number) => Math.round(x * 100) / 100;
        const res: PerfResult = {
          seconds: r1(sum / 1000), frames: dts.length,
          avgFps: r1((dts.length * 1000) / sum), medianFps: r1(1000 / q(0.5)), low1Fps: r1(1000 / q(0.99)),
          frameMsAvg: r2(sum / dts.length), frameMsMax: r1(sorted[sorted.length - 1]!),
          cpuUpdateMsAvg: r2(total / n), animMsAvg: r2(anim / n), capeMsAvg: r2(cape / n),
          gpuTime: "Unsupported",
          drawCallsMax: dc, trianglesMax: tri, activeMeshesMax: meshes, activeBones: ci.bones,
          textureMB: r1(h.textureMB), jsHeapMB: heap ? r1(heap.usedJSHeapSize / 1048576) : "Unsupported",
          contextLost: h.contextLost, jsErrors: h.jsErrors, nonFinite: h.nonFinite, engines: h.engines, scenes: h.scenes, loops: h.loops,
          tier: h.tier, build: h.build, renderSize: h.renderSize, distanceM: r1(dist),
          renderScale: rs1.scale, renderScaleMin: minScale, dynamicResolution: rs1.mode === "dynamic", resolutionAdjustments: rs1.adjustments - rs0.adjustments,
          jumpCount: ci.jump.count - jump0, attackCount: ci.combat.count.A1! + ci.combat.count.A2! + ci.combat.count.A3! - atk0,
          sceneMode: leftGame ? mode() : "Game", mapId: h.mapId, characterLoaded: ch.loaded, controllerActive: ch.playing && !leftGame, capeSimulationActive: ci.cape.physics && ci.cape.steps > 0,
          measured: true, stabilityPass: false, performancePass: false, pass: false, text: "",
        };
        const T = PERF_TARGET;
        const perfRows: [string, string, boolean | null][] = [
          ["平均 FPS", `${res.avgFps}（目標 ≥ ${T.avgFps}）`, res.avgFps >= T.avgFps],
          ["Median FPS", `${res.medianFps}`, null],
          ["1% Low", `${res.low1Fps}（目標 ≥ ${T.low1Fps}）`, res.low1Fps >= T.low1Fps],
          ["Frame Time", `平均 ${res.frameMsAvg} ms／最長 ${res.frameMsMax} ms`, null],
          ["CPU Update（角色）", `${res.cpuUpdateMsAvg} ms（動畫 ${res.animMsAvg}／披風 ${res.capeMsAvg}）`, null],
          ["GPU Time", "Unsupported（Safari 不提供）", null],
          ["Draw Calls（最大）", `${res.drawCallsMax}（目標 ≤ ${T.drawCalls}）`, res.drawCallsMax <= T.drawCalls],
          ["可見三角形（最大，含陰影 Pass）", `${res.trianglesMax}（目標 ≤ ${T.triangles}）`, res.trianglesMax <= T.triangles],
          ["Active Meshes（最大）", `${res.activeMeshesMax}`, null],
          ["Active Bones", `${res.activeBones}`, null],
          ["GPU 貼圖估算", `${res.textureMB} MB（目標 ≤ ${T.textureMB}）`, res.textureMB <= T.textureMB],
          ["JavaScript Heap", res.jsHeapMB === "Unsupported" ? "Unsupported（Safari 不提供）" : `${res.jsHeapMB} MB`, null],
        ];
        const stabRows: [string, string, boolean | null][] = [
          ["Context Lost", `${res.contextLost}（目標 0）`, res.contextLost === 0],
          ["JavaScript Error", `${res.jsErrors}（目標 0）`, res.jsErrors === 0],
          ["NaN", `${res.nonFinite}（目標 0）`, res.nonFinite === 0],
          ["Engine／Scene／Render Loop", `${res.engines}／${res.scenes}／${res.loops}（目標 1／1／1）`, res.engines === 1 && res.scenes === 1 && res.loops === 1],
        ];
        // a run that left the game, or without the character / controller, is not a valid game measurement
        const valid = res.sceneMode === "Game" && res.characterLoaded && res.controllerActive;
        res.performancePass = valid && perfRows.every((r) => r[2] !== false);
        res.stabilityPass = stabRows.every((r) => r[2] !== false);
        res.pass = res.performancePass && res.stabilityPass;
        const line = (r: [string, string, boolean | null]) => `${r[2] === null ? "　" : r[2] ? "✓" : "✗"} ${r[0]}：${r[1]}`;
        const yn = (b: boolean) => (b ? "是" : "否");
        res.text = [
          `正式遊戲效能量測（Stage 4-R1）`,
          `效能達標：${!valid ? "無效（量測期間不在正式遊戲模式）" : res.performancePass ? "PASS" : "FAIL"}｜工程穩定性：${res.stabilityPass ? "PASS" : "FAIL"}`,
          `Scene Mode：${res.sceneMode}｜Map ID：${res.mapId}｜Build Version：${res.build}｜Quality Tier：${res.tier}`,
          `Character Loaded：${yn(res.characterLoaded)}｜Character Controller Active：${yn(res.controllerActive)}｜Cape Simulation Active：${yn(res.capeSimulationActive)}`,
          `Render Scale：${Math.round(res.renderScale * 100)}%${res.renderScaleMin < res.renderScale ? `（期間最低 ${Math.round(res.renderScaleMin * 100)}%）` : ""}｜Render Size：${res.renderSize}｜Dynamic Resolution Active：${yn(res.dynamicResolution)}｜Resolution Adjustment Count：${res.resolutionAdjustments}`,
          `${res.seconds} 秒、${res.frames} 幀、移動 ${res.distanceM} m｜Jump Count：${res.jumpCount}｜Attack Count：${res.attackCount}`,
          `Animation CPU Time：${res.animMsAvg} ms｜Cape CPU Time：${res.capeMsAvg} ms`,
          `— 效能 —`,
          ...perfRows.map(line),
          `— 工程穩定性 —`,
          ...stabRows.map(line),
        ].join("\n");
        perfEl.textContent = res.text;
        const close = el("button", undefined, "關閉"); close.onclick = () => { perfEl.style.display = "none"; };
        const copy = el("button", undefined, "複製結果"); copy.onclick = () => { void view.navigator.clipboard?.writeText(res.text).then(() => host.toast("已複製")).catch(() => host.toast("無法複製，請截圖")); };
        perfEl.append(doc.createElement("br"), copy, close);
        perfEl.style.display = "block";
        recording = false;
        resolve(res);
      };
      view.requestAnimationFrame(frame);
    });

  // ---- Stage 4-R1.1: A/B bottleneck test. Safari gives no GPU timer, so the only honest way to find the bottleneck
  // on the phone is to switch one thing at a time and measure the frame rate of each case on the device itself.
  let abRunning = false;
  const abTest = async (secondsPerVariant: number): Promise<AbResult> => {
    const h0 = host.health();
    const modeNow = ch.playing ? "Game" : charLab ? "Character Lab" : "Rendering Lab";
    const empty: AbResult = { measured: false, sceneMode: modeNow, build: h0.build, tier: h0.tier, secondsPerVariant, rows: [], pixelFit: null, capped: false, text: "" };
    if (abRunning || recording) { host.toast("量測進行中"); return empty; }
    if (!ch.playing) {
      empty.text = `瓶頸 A/B 測試 — 未執行\n目前不是正式遊戲模式（Scene Mode：${modeNow}）。請先進入遊戲。`;
      perfEl.textContent = empty.text;
      const close = el("button", undefined, "關閉"); close.onclick = () => { perfEl.style.display = "none"; };
      perfEl.append(doc.createElement("br"), close);
      perfEl.style.display = "block";
      return empty;
    }
    abRunning = true;
    perfEl.style.display = "none";
    const view = doc.defaultView!;
    const before = host.renderScale();
    const wait = (ms: number) => new Promise<void>((res) => { const t0 = view.performance.now(); const f = (n: number) => (n - t0 >= ms ? res() : view.requestAnimationFrame(f)); view.requestAnimationFrame(f); });
    const sample = (ms: number) => new Promise<number[]>((res) => {
      const dts: number[] = []; let last = 0, t0 = 0;
      const f = (n: number) => { if (!t0) t0 = n; if (last) dts.push(n - last); last = n; if (n - t0 >= ms && dts.length >= 2) res(dts); else view.requestAnimationFrame(f); };
      view.requestAnimationFrame(f);
    });
    const rows: AbRow[] = [];
    const variants = host.abVariants();
    try {
      for (const [k, v] of variants.entries()) {
        status.textContent = `A/B 測試 ${k + 1}/${variants.length}：${v.label}`;
        await v.apply();
        await wait(Math.min(1200, secondsPerVariant * 300));
        const dts = await sample(secondsPerVariant * 1000);
        const sorted = [...dts].sort((a, b) => a - b), sum = dts.reduce((a, b) => a + b, 0);
        const rs = host.renderScale();
        rows.push({ id: v.id, label: v.label, avgFps: Math.round((dts.length * 10000) / sum) / 10, low1Fps: Math.round(10000 / sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]!) / 10, frameMs: Math.round((sum / dts.length) * 100) / 100, renderSize: rs.size, megapixels: rs.megapixels, frames: dts.length });
        await v.restore();
      }
    } finally {
      host.setRenderScale(before.mode === "dynamic" ? "dynamic" : before.scale);
      abRunning = false;
    }
    const base = rows.find((r) => r.id === "base");
    const fit = fitPixelCost(rows.filter((r) => r.id === "base" || r.id.startsWith("scale")).map((r) => ({ megapixels: r.megapixels, frameMs: r.frameMs })));
    const capped = !!base && base.avgFps >= 57;
    const pixelFit = fit && base ? { fixedMs: Math.round(fit.fixedMs * 100) / 100, perMegapixelMs: Math.round(fit.perMegapixelMs * 100) / 100, r2: Math.round(fit.r2 * 1000) / 1000, pixelSharePercent: Math.round(Math.max(0, Math.min(1, (fit.perMegapixelMs * base.megapixels) / base.frameMs)) * 100) } : null;
    const gain = (r: AbRow) => (base ? `${r.frameMs - base.frameMs <= 0 ? "" : "+"}${Math.round((r.frameMs - base.frameMs) * 100) / 100} ms` : "");
    const res: AbResult = { measured: true, sceneMode: "Game", build: h0.build, tier: h0.tier, secondsPerVariant, rows, pixelFit, capped, text: "" };
    res.text = [
      `瓶頸 A/B 測試（每項 ${secondsPerVariant} 秒，裝置實測，非 GPU 計時器）`,
      `Scene Mode：Game｜Map ID：${h0.mapId}｜Build Version：${h0.build}｜Quality Tier：${h0.tier}`,
      ...rows.map((r) => `${r.label}：${r.avgFps} FPS｜1% Low ${r.low1Fps}｜${r.frameMs} ms${r.id === "base" ? "" : `（${gain(r)}）`}｜${r.renderSize}`),
      pixelFit ? `像素成本估算：Frame Time ≈ ${pixelFit.fixedMs} ms ＋ ${pixelFit.perMegapixelMs} ms × 百萬像素（R² ${pixelFit.r2}）→ 100% 解析度時約 ${pixelFit.pixelSharePercent}% 的時間與像素數成正比` : "像素成本估算：資料不足",
      capped ? "注意：基準已接近螢幕更新率上限，各項差異會被上限蓋住，結果只能當下限參考。" : "",
    ].filter(Boolean).join("\n");
    perfEl.textContent = res.text;
    const close = el("button", undefined, "關閉"); close.onclick = () => { perfEl.style.display = "none"; };
    const copy = el("button", undefined, "複製結果"); copy.onclick = () => { void view.navigator.clipboard?.writeText(res.text).then(() => host.toast("已複製")).catch(() => host.toast("無法複製，請截圖")); };
    perfEl.append(doc.createElement("br"), copy, close);
    perfEl.style.display = "block";
    return res;
  };

  // ---- keyboard (desktop)
  const kb = () => {
    const x = (keys.has("d") || keys.has("arrowright") ? 1 : 0) - (keys.has("a") || keys.has("arrowleft") ? 1 : 0);
    const y = (keys.has("w") || keys.has("arrowup") ? 1 : 0) - (keys.has("s") || keys.has("arrowdown") ? 1 : 0);
    if (stickId < 0) setStick(x, y);
    ch.input.run = run || keys.has("shift");
  };
  doc.addEventListener("keydown", (e) => {
    if (!ch.playing) return;
    const k = e.key.toLowerCase();
    // Stage 4-R1.7: Space jump, R (or F, as before) draw / sheathe, J attack (also: left mouse click)
    if (k === " ") { e.preventDefault(); if (!e.repeat) ch.pressJump(); return; }
    if (k === "r" || k === "f") { if (!e.repeat) { ch.toggleWeapon(); sync(); } return; }
    const sk = SKILL_ORDER["1234".indexOf(k)];
    if (k.length === 1 && sk) { if (!e.repeat) ch.pressSkill(sk); return; }
    if (k === "j") { if (!e.repeat) ch.pressAttack(); return; }
    keys.add(k);
    kb();
  });
  doc.addEventListener("keyup", (e) => { keys.delete(e.key.toLowerCase()); if (ch.playing) kb(); });
  // stop moving when the page is hidden (no stuck keys / touches after a tab switch)
  const releaseAll = () => { keys.clear(); stickId = -1; drags.clear(); click = null; setStick(0, 0); stick.style.left = ""; stick.style.top = ""; stick.style.bottom = ""; stick.style.marginTop = ""; };
  doc.addEventListener("visibilitychange", releaseAll);
  doc.defaultView?.addEventListener("blur", releaseAll);
  doc.defaultView?.addEventListener("pagehide", releaseAll);

  setInterval(() => {
    if (!ch.playing) return;
    sync();
    const i = ch.info();
    status.textContent = `${i.weapon === "Drawn" ? "持劍" : i.weapon === "Sheathed" ? "收劍" : i.weapon === "Drawing" ? "拔劍中" : "收劍中"}・${i.combat.attack ? `${i.combat.attack} ${i.combat.phase}` : i.jump.phase !== "Grounded" ? "跳躍" : i.speed > 2.4 ? "奔跑" : i.speed > 0.2 ? "行走" : "待機"}${i.blocked === "water" ? "・水太深" : i.blocked === "slope" ? "・坡太陡" : ""}`;
  }, 200);

  // ================================================================== Character Lab
  const labEl = el("div", "charLab");
  doc.body.appendChild(labEl);
  const cmp = el("div", "charCompare");
  doc.body.appendChild(cmp);
  const section = (t: string) => { labEl.appendChild(el("h4", undefined, t)); const r = el("div"); r.className = "row"; labEl.appendChild(r); return r; };
  const group = (row: HTMLElement, opts: [string, () => void][], initial = 0) => {
    const bs = opts.map(([label, fn], i) => { const b = el("button", undefined, label); b.onclick = () => { bs.forEach((x) => x.classList.remove("on")); b.classList.add("on"); fn(); }; if (i === initial) b.classList.add("on"); row.appendChild(b); return b; });
    return bs;
  };
  const toggle = (row: HTMLElement, label: string, fn: (on: boolean) => void, initial = false) => { const b = el("button", undefined, label); if (initial) b.classList.add("on"); b.onclick = () => fn(b.classList.toggle("on")); row.appendChild(b); return b; };
  const slider = (row: HTMLElement, label: string, min: number, max: number, val: number, fn: (v: number) => void) => { const l = el("div", undefined, `${label} ${val.toFixed(2)}`); l.style.width = "100%"; const s = el("input"); s.type = "range"; s.min = String(min); s.max = String(max); s.step = "0.05"; s.value = String(val); s.oninput = () => { l.textContent = `${label} ${Number(s.value).toFixed(2)}`; fn(Number(s.value)); }; row.append(l, s); };
  const head = el("div");
  head.style.cssText = "display:flex;justify-content:space-between;align-items:center;font-weight:600";
  head.append(el("span", undefined, "Stage 4 Character Lab"));
  const close = el("button", undefined, "✕");
  close.style.cssText = "min-width:0;margin:0;padding:3px 8px";
  close.onclick = () => openCharLab(false);
  head.appendChild(close);
  labEl.appendChild(head);
  group(section("模型 LOD"), [["自動", () => ch.setLod("auto")], ["LOD0", () => ch.setLod(0)], ["LOD1", () => ch.setLod(1)], ["LOD2", () => ch.setLod(2)]]);
  const view = section("顯示");
  toggle(view, "骨架", (on) => ch.setDebug("skeleton", on));
  toggle(view, "線框", (on) => ch.setDebug("wire", on));
  toggle(view, "法線貼圖", (on) => ch.setDebug("normalMap", on), true);
  toggle(view, "掛載點", (on) => ch.setDebug("sockets", on));
  toggle(view, "碰撞代理", (on) => ch.setDebug("proxies", on));
  toggle(view, "披風節點", (on) => ch.setDebug("capeGrid", on));
  toggle(view, "360° 旋轉", (on) => ch.setTurntable(on ? 0.9 : 0));
  const b = el("button", undefined, "原始／最佳化比較圖");
  b.onclick = () => {
    cmp.replaceChildren();
    const x = el("button", undefined, "關閉"); x.onclick = () => (cmp.style.display = "none");
    cmp.appendChild(x);
    for (const [f, cap] of [["character_lods.jpg", "人物：第 1 列 = Tripo 原始 91,563 面；第 2–4 列 = LOD0 16,000／LOD1 8,000／LOD2 4,000（離線軟體渲染）"], ["character_face.jpg", "臉部：原始｜LOD0｜LOD1｜LOD2"], ["sword_lods.jpg", "長劍：原始 89,030 面｜LOD0–2"], ["scabbard_lods.jpg", "劍鞘：原始 92,064 面｜LOD0–2"], ["fit_assembly.jpg", "組裝：人物＋劍鞘＋長劍＋重建披風"]] as [string, string][]) {
      cmp.appendChild(el("div", undefined, cap));
      const im = el("img"); im.src = `${host.baseUrl}assets/characters/preview/${f}`; cmp.appendChild(im);
    }
    cmp.style.display = "block";
  };
  view.appendChild(b);
  const anims: [string, AnimOverride][] = [["自動", "auto"], ["待機", "idle"], ["行走", "walk"], ["奔跑", "run"], ["左移", "strafeL"], ["右移", "strafeR"], ["後退", "back"], ["原地轉向", "turn"]];
  group(section("動畫"), anims.map(([l, a]) => [l, () => (ch.animOverride = a)] as [string, () => void]));
  const ar = section("動畫速度／腳步 IK");
  slider(ar, "速度", 0.1, 2, 1, (v) => (ch.animSpeed = v));
  toggle(ar, "腳步 IK", (on) => ch.setFootIK(on), true);
  const cr = section("披風");
  toggle(cr, "物理", (on) => ch.setCapePhysics(on), true);
  group(cr, [["High", () => ch.setTier("high")], ["Medium", () => ch.setTier("medium")], ["Low", () => ch.setTier("low")]], 1);
  slider(cr, "風力", 0, 3, 1, (v) => ch.setWindScale(v));
  const wr = section("武器");
  const wb = el("button", undefined, "拔劍／收劍"); wb.onclick = () => ch.toggleWeapon(); wr.appendChild(wb);
  // Stage 4-R1: jump / attack tests on the spot, the hit dummy and the sword trail
  const r1 = section("跳躍／攻擊（R1）");
  const jb = el("button", "labJump", "跳躍"); jb.onclick = () => ch.pressJump(); r1.appendChild(jb);
  const ab = el("button", "labAttack", "攻擊（連點＝三段）"); ab.onclick = () => ch.pressAttack(); r1.appendChild(ab);
  toggle(r1, "測試木樁", (on) => { ch.setDummy(on); });
  toggle(r1, "劍光", (on) => { ch.trailEnabled = on; }, true);
  const hitInfo = el("div", "labHits", "");
  hitInfo.style.cssText = "width:100%;font-size:11px;opacity:.85";
  r1.appendChild(hitInfo);
  setInterval(() => { if (charLab) { const c = ch.info().combat; hitInfo.textContent = `狀態 ${c.attack ?? "—"} ${c.phase}｜命中 ${c.hits.total}（A1 ${c.hits.A1}／A2 ${c.hits.A2}／A3 ${c.hits.A3}）`; } }, 150);
  // Stage 4-R2: jump test tools (Character Lab only; the game's physics are not changed by any of them)
  const r2 = section("跳躍測試（R2）");
  const kindBtns = group(r2, [
    ["原地跳", () => { ch.labJumpKind = "idle"; ch.animOverride = "idle"; }],
    ["行走跳", () => { ch.labJumpKind = "walk"; ch.animOverride = "walk"; }],
    ["奔跑跳", () => { ch.labJumpKind = "run"; ch.animOverride = "run"; }],
  ]);
  void kindBtns;
  const go = el("button", "labJumpR2", "跳！"); go.onclick = () => ch.pressJump(); r2.appendChild(go);
  group(r2, [["新版 R2", () => ch.setJumpStyle("r2")], ["原版 R1（比較）", () => ch.setJumpStyle("r1")]]);
  group(r2, [["0.25×", () => { ch.debugTimeScale = 0.25; }], ["0.5×", () => { ch.debugTimeScale = 0.5; }], ["1×", () => { ch.debugTimeScale = 1; }]]);
  toggle(r2, "暫停", (on) => { ch.paused = on; });
  const stepB = el("button", "labStep", "下一格"); stepB.onclick = () => ch.stepFrame(); r2.appendChild(stepB);
  toggle(r2, "骨盆／腳掌接觸點", (on) => ch.setDebug("jumpMarkers", on));
  const jInfo = el("div", "labJumpInfo", "");
  jInfo.style.cssText = "width:100%;font-size:11px;opacity:.85;white-space:pre";
  r2.appendChild(jInfo);
  setInterval(() => {
    if (!charLab) return;
    const j = ch.info().jump;
    jInfo.textContent = `版本 ${j.style.toUpperCase()}・種類 ${j.kind}・狀態 ${j.phase}（${j.t.toFixed(2)} s）\n` +
      `垂直速度 ${j.vy.toFixed(2)} m/s・離地 ${j.air.toFixed(2)} m・頂點 ${j.apex.toFixed(2)} m・觸地前 ${j.tti >= 0 ? j.tti.toFixed(2) + " s" : "—"}\n` +
      `Foot IK 權重 ${j.footIK.toFixed(2)}・跳躍層 ${j.layer.toFixed(2)}・起跳腳 ${j.lead === 0 ? "右" : "左"}・骨盆 ${(j.pelvisDy * 100).toFixed(1)} cm・前傾 ${(j.lean * 57.3).toFixed(0)}°\n` +
      `腳掌固定 左 ${j.locked[0] ? "●" : "○"} 右 ${j.locked[1] ? "●" : "○"}`;
  }, 120);
  const sr = section("場景");
  const play = el("button", undefined, "切換到正式森林（遊戲模式）"); play.onclick = enter; sr.appendChild(play);
  const rs = el("button", undefined, "回到出生點"); rs.onclick = () => { ch.respawn(); stage(); }; sr.appendChild(rs);
  labEl.appendChild(el("h4", undefined, "即時數據"));
  const pre = el("pre");
  labEl.appendChild(pre);
  const stage = () => { const i = ch.info(); host.lookAt(i.pos[0], i.pos[1] + 1.0, i.pos[2], 3.4); ch.orbitFrom(0.5); };
  function closeCharLab(): void {
    if (entry && entry.target === "charlab") cancelEntry();
    charLab = false;
    body.classList.remove("bta-charlab");
    ch.labStage = false; ch.setTurntable(0); ch.animOverride = "auto"; cmp.style.display = "none";
    // the Lab's jump tools never leak into the game
    ch.setJumpStyle("r2"); ch.labJumpKind = "auto"; ch.paused = false; ch.debugTimeScale = 1; ch.setDebug("jumpMarkers", false);
  }
  function openCharLab(on: boolean): void {
    if (!on) { closeCharLab(); return; }
    if (charLab) return;
    if (ch.playing) exit();
    beginEntry("charlab");
  }
  setInterval(() => {
    if (!charLab) return;
    const i = ch.info();
    pre.textContent = [
      `狀態 ${i.status}・LOD${i.lod}・骨骼 ${i.bones}`,
      `三角形 人物 ${i.triangles.character}／披風 ${i.triangles.cape}／劍 ${i.triangles.sword}／鞘 ${i.triangles.scabbard}＝${i.triangles.total}`,
      `動畫 ${Object.entries(i.anim.weights).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(" ")}`,
      `滑步 ${(i.anim.slidePerM * 100).toFixed(1)} cm/m・骨盆 ${(i.anim.pelvisOffset * 100).toFixed(1)} cm`,
      `武器 ${i.weapon}（${i.swordParent}）`,
      `披風 ${i.cape.tier}・拉伸 ${i.cape.stretch.toFixed(3)}・穿透 ${(i.cape.penetration * 100).toFixed(1)} cm・NaN ${i.cape.nanResets}`,
      `耗時 動畫 ${i.timeMs.anim.toFixed(2)}／披風 ${i.timeMs.cape.toFixed(2)}／合計 ${i.timeMs.total.toFixed(2)} ms`,
      `鏡頭 FOV 垂直 ${i.camera.fovYDeg.toFixed(1)}°・水平 ${i.camera.fovXDeg.toFixed(1)}°`,
      `貼圖就緒 ${i.texturesReady ? "是" : "否"}`,
    ].join("\n");
  }, 400);

  return {
    enter,
    exit,
    playing: () => ch.playing,
    openCharLab,
    stick: setStick,
    setRun: (on: boolean) => { run = on; sync(); },
    entryState: () => ({ active: !!entry, target: entry?.target ?? null, stage: entry?.stage ?? null, failure: entry?.failure ?? null, last: lastEntry }),
    perfTest,
    abTest,
    hudState: () => ({ play: body.classList.contains("bta-play"), charLab, debug: body.classList.contains("bta-debug"), stickVisible: getComputedStyle(hud).display !== "none", buttons: [bSword.textContent ?? "", bRun.textContent ?? "", bJump.textContent ?? "", bAtk.textContent ?? ""], run, status: status.textContent ?? "" }),
  };
}
