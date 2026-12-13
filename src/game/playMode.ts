/**
 * Stage 4.8 / 4.9 — play mode HUD and the Stage 4 Character Lab panel (DOM only; the character logic lives in
 * src/character). Formal game screen: left virtual stick (360°, analogue), right-side camera drag, sword and run
 * buttons, the existing minimap, a small status line. Debug HUD / Rendering Lab stay available behind the ⚙ menu
 * and are hidden by default while playing. Desktop: WASD / arrows, Shift = run, F or Space = sword, drag = camera,
 * wheel = zoom.
 */
import type { CharacterSystem, AnimOverride } from "../character/characterSystem.ts";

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
  /** per-frame render counters (cheap) */
  counters(): { drawCalls: number; triangles: number; activeMeshes: number };
  /** end-of-run totals: GPU texture estimate, context losses, JS errors, non-finite values, engine / loop instances */
  health(): { textureMB: number; contextLost: number; jsErrors: number; nonFinite: number; engines: number; scenes: number; loops: number; tier: string; build: string; renderSize: string; mapId: string };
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
#playSword { right: calc(max(18px, env(safe-area-inset-right)) + 8px); bottom: calc(max(18px, env(safe-area-inset-bottom)) + 84px); }
#playRun { right: calc(max(18px, env(safe-area-inset-right)) + 84px); bottom: calc(max(18px, env(safe-area-inset-bottom)) + 12px); }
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
  const bMenu = el("button", "playMenuBtn", "⚙");
  const status = el("div", "playStatus", "");
  const menu = el("div", "playMenu");
  hud.append(look, zone, stick, bSword, bRun, bMenu, status, menu);
  doc.body.appendChild(hud);
  const enterBtn = el("button", "playEnter", "▶ 進入遊戲（第三人稱探索）");
  doc.body.appendChild(enterBtn);

  let run = false;
  let charLab = false;
  const body = doc.body;
  const sync = () => {
    bRun.classList.toggle("on", run);
    const w = ch.weapon.state;
    bSword.textContent = w === "Sheathed" ? "拔劍" : w === "Drawn" ? "收劍" : "…";
    bSword.classList.toggle("on", w === "Drawn");
    ch.input.run = run;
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

  // ---- camera drag (anywhere outside the stick zone and the buttons) + pinch / wheel zoom
  const drags = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  look.addEventListener("pointerdown", (e) => {
    look.setPointerCapture(e.pointerId);
    drags.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = 0;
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
    const k = 0.0052;
    ch.rotateCamera((e.clientX - d.x) * k, (e.clientY - d.y) * k * 0.8);
    d.x = e.clientX; d.y = e.clientY;
  });
  const endDrag = (e: PointerEvent) => { drags.delete(e.pointerId); pinch = 0; };
  look.addEventListener("pointerup", endDrag);
  look.addEventListener("pointercancel", endDrag);
  look.addEventListener("wheel", (e) => ch.zoomCamera(e.deltaY * 0.004), { passive: true });

  bSword.addEventListener("pointerdown", (e) => { e.stopPropagation(); ch.toggleWeapon(); sync(); });
  bRun.addEventListener("pointerdown", (e) => { e.stopPropagation(); run = !run; sync(); });

  // ---- ⚙ menu
  const item = (label: string, fn: () => void) => { const b = el("button", undefined, label); b.onclick = () => { menu.style.display = "none"; fn(); }; menu.appendChild(b); return b; };
  bMenu.addEventListener("pointerdown", (e) => { e.stopPropagation(); menu.style.display = menu.style.display === "block" ? "none" : "block"; });
  item("顯示／隱藏除錯 HUD", () => body.classList.toggle("bta-debug"));
  item("回到出生點", () => ch.respawn());
  item("效能量測（60 秒，請邊走邊跑）", () => { void perfTest(60); });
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
        resolve({ seconds: 0, frames: 0, avgFps: 0, medianFps: 0, low1Fps: 0, frameMsAvg: 0, frameMsMax: 0, cpuUpdateMsAvg: 0, animMsAvg: 0, capeMsAvg: 0, gpuTime: "Unsupported", drawCallsMax: 0, trianglesMax: 0, activeMeshesMax: 0, activeBones: 0, textureMB: 0, jsHeapMB: "Unsupported", contextLost: h.contextLost, jsErrors: h.jsErrors, nonFinite: h.nonFinite, engines: h.engines, scenes: h.scenes, loops: h.loops, tier: h.tier, build: h.build, renderSize: h.renderSize, distanceM: 0, sceneMode: mode(), mapId: h.mapId, characterLoaded: ch.loaded, controllerActive: false, capeSimulationActive: false, measured: false, stabilityPass: false, performancePass: false, pass: false, text });
        return;
      }
      let leftGame = false;
      recording = true;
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
          `正式遊戲效能量測（Stage 4.10）`,
          `效能達標：${!valid ? "無效（量測期間不在正式遊戲模式）" : res.performancePass ? "PASS" : "FAIL"}｜工程穩定性：${res.stabilityPass ? "PASS" : "FAIL"}`,
          `Scene Mode：${res.sceneMode}｜Map ID：${res.mapId}｜Build Version：${res.build}｜Quality Tier：${res.tier}`,
          `Character Loaded：${yn(res.characterLoaded)}｜Character Controller Active：${yn(res.controllerActive)}｜Cape Simulation Active：${yn(res.capeSimulationActive)}`,
          `${res.renderSize}｜${res.seconds} 秒、${res.frames} 幀、移動 ${res.distanceM} m`,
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

  // ---- keyboard (desktop)
  const keys = new Set<string>();
  const kb = () => {
    const x = (keys.has("d") || keys.has("arrowright") ? 1 : 0) - (keys.has("a") || keys.has("arrowleft") ? 1 : 0);
    const y = (keys.has("w") || keys.has("arrowup") ? 1 : 0) - (keys.has("s") || keys.has("arrowdown") ? 1 : 0);
    if (stickId < 0) setStick(x, y);
    ch.input.run = run || keys.has("shift");
  };
  doc.addEventListener("keydown", (e) => {
    if (!ch.playing) return;
    const k = e.key.toLowerCase();
    if (k === "f" || k === " ") { if (!e.repeat) { ch.toggleWeapon(); sync(); } return; }
    keys.add(k);
    kb();
  });
  doc.addEventListener("keyup", (e) => { keys.delete(e.key.toLowerCase()); if (ch.playing) kb(); });
  // stop moving when the page is hidden (no stuck keys / touches after a tab switch)
  doc.addEventListener("visibilitychange", () => { keys.clear(); stickId = -1; drags.clear(); setStick(0, 0); });

  setInterval(() => {
    if (!ch.playing) return;
    sync();
    const i = ch.info();
    status.textContent = `${i.weapon === "Drawn" ? "持劍" : i.weapon === "Sheathed" ? "收劍" : i.weapon === "Drawing" ? "拔劍中" : "收劍中"}・${i.speed > 2.4 ? "奔跑" : i.speed > 0.2 ? "行走" : "待機"}${i.blocked === "water" ? "・水太深" : i.blocked === "slope" ? "・坡太陡" : ""}`;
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
    hudState: () => ({ play: body.classList.contains("bta-play"), charLab, debug: body.classList.contains("bta-debug"), stickVisible: getComputedStyle(hud).display !== "none", buttons: [bSword.textContent ?? "", bRun.textContent ?? ""], run, status: status.textContent ?? "" }),
  };
}
