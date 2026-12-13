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
  enterForest(): void;
  forestReady(): boolean;
  /** orbit the lab camera around a world point (Character Lab stage) */
  lookAt(x: number, y: number, z: number, radius: number): void;
  toast(msg: string): void;
  baseUrl: string;
  /** per-frame render counters (cheap) */
  counters(): { drawCalls: number; triangles: number; activeMeshes: number };
  /** end-of-run totals: GPU texture estimate, context losses, JS errors, non-finite values, engine / loop instances */
  health(): { textureMB: number; contextLost: number; jsErrors: number; nonFinite: number; engines: number; scenes: number; loops: number; tier: string; build: string; renderSize: string };
}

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

  let wantPlay = false, run = false;
  const body = doc.body;
  const sync = () => {
    bRun.classList.toggle("on", run);
    const w = ch.weapon.state;
    bSword.textContent = w === "Sheathed" ? "拔劍" : w === "Drawn" ? "收劍" : "…";
    bSword.classList.toggle("on", w === "Drawn");
    ch.input.run = run;
  };
  const tryStart = () => {
    if (!wantPlay) return;
    if (host.forestReady() && ch.loaded) {
      ch.labStage = false;
      ch.setPlaying(true);
      body.classList.add("bta-play");
      sync();
    } else setTimeout(tryStart, 200);
  };
  const enter = () => {
    if (wantPlay) return;
    openCharLab(false);
    wantPlay = true;
    host.enterForest();
    host.toast("載入翡翠森林與角色…");
    tryStart();
  };
  const exit = () => {
    wantPlay = false;
    ch.setPlaying(false);
    setStick(0, 0);
    body.classList.remove("bta-play", "bta-debug");
    menu.style.display = "none";
  };
  enterBtn.onclick = enter;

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
        const heap = (view.performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        const r1 = (x: number) => Math.round(x * 10) / 10, r2 = (x: number) => Math.round(x * 100) / 100;
        const res: PerfResult = {
          seconds: r1(sum / 1000), frames: dts.length,
          avgFps: r1((dts.length * 1000) / sum), medianFps: r1(1000 / q(0.5)), low1Fps: r1(1000 / q(0.99)),
          frameMsAvg: r2(sum / dts.length), frameMsMax: r1(sorted[sorted.length - 1]!),
          cpuUpdateMsAvg: r2(total / n), animMsAvg: r2(anim / n), capeMsAvg: r2(cape / n),
          gpuTime: "Unsupported",
          drawCallsMax: dc, trianglesMax: tri, activeMeshesMax: meshes, activeBones: ch.info().bones,
          textureMB: r1(h.textureMB), jsHeapMB: heap ? r1(heap.usedJSHeapSize / 1048576) : "Unsupported",
          contextLost: h.contextLost, jsErrors: h.jsErrors, nonFinite: h.nonFinite, engines: h.engines, scenes: h.scenes, loops: h.loops,
          tier: h.tier, build: h.build, renderSize: h.renderSize, distanceM: r1(dist), pass: false, text: "",
        };
        const T = PERF_TARGET;
        const rows: [string, string, boolean | null][] = [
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
          ["Context Lost", `${res.contextLost}（目標 0）`, res.contextLost === 0],
          ["JavaScript Error", `${res.jsErrors}（目標 0）`, res.jsErrors === 0],
          ["NaN", `${res.nonFinite}（目標 0）`, res.nonFinite === 0],
          ["Engine／Scene／Render Loop", `${res.engines}／${res.scenes}／${res.loops}（目標 1／1／1）`, res.engines === 1 && res.scenes === 1 && res.loops === 1],
        ];
        res.pass = rows.every((r) => r[2] !== false);
        res.text = [`Stage 4.10 效能量測 — ${res.pass ? "PASS" : "FAIL"}`, `${res.build}｜畫質 ${res.tier}｜${res.renderSize}｜${res.seconds} 秒、${res.frames} 幀、移動 ${res.distanceM} m`, ...rows.map((r) => `${r[2] === null ? "　" : r[2] ? "✓" : "✗"} ${r[0]}：${r[1]}`)].join("\n");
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
  let charLab = false;
  const stage = () => { const i = ch.info(); host.lookAt(i.pos[0], i.pos[1] + 1.0, i.pos[2], 3.4); ch.orbitFrom(0.5); };
  const tryLab = () => {
    if (!charLab) return;
    if (host.forestReady() && ch.loaded) { ch.labStage = true; stage(); }
    else setTimeout(tryLab, 200);
  };
  function openCharLab(on: boolean): void {
    if (on === charLab) return;
    charLab = on;
    body.classList.toggle("bta-charlab", on);
    if (on) { host.enterForest(); tryLab(); }
    else { ch.labStage = false; ch.setTurntable(0); ch.animOverride = "auto"; cmp.style.display = "none"; }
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
    perfTest,
    hudState: () => ({ play: body.classList.contains("bta-play"), charLab, debug: body.classList.contains("bta-debug"), stickVisible: getComputedStyle(hud).display !== "none", buttons: [bSword.textContent ?? "", bRun.textContent ?? ""], run, status: status.textContent ?? "" }),
  };
}
