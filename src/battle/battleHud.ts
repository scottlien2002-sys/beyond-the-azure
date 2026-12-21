/**
 * Stage 5 — battle HUD (DOM over the canvas, touch-through): player health / level / experience / gold, enemy health
 * bars and damage numbers projected from the world, combo counter, hit vignette, defeat overlay, reward messages.
 */
import type { BattleSim, BattleEvent, Enemy } from "./battleCore.ts";
import { xpToNext } from "./battleCore.ts";

/* the stats block stays in the left 30 % of a 640 px wide screen: the R1 camera test counts red (cape) pixels in the
   middle of the picture, and a red health bar reaching into it was counted as cape (deploy gate R14, Stage 5.0) */
const css = `
#btaBattle { position: absolute; inset: 0; pointer-events: none; overflow: hidden; font: 12px -apple-system, system-ui, "PingFang TC", sans-serif; color: #f2f5f8; }
#btaStats { position: absolute; left: calc(max(10px, env(safe-area-inset-left)) + 46px); top: calc(max(8px, env(safe-area-inset-top)) + 30px); width: 128px; text-shadow: 0 1px 2px #000; }
#btaStats .lv { font-weight: 700; font-size: 12px; } #btaStats .gold { float: right; color: #ffd978; }
.btaBar { position: relative; height: 9px; margin-top: 3px; border-radius: 5px; background: rgba(6,10,16,.62); border: 1px solid rgba(255,255,255,.28); overflow: hidden; }
.btaBar i { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; transform-origin: 0 50%; }
#btaHpLag { background: #e8d7a0; transition: transform .5s ease-out .15s; } #btaHpFill { background: linear-gradient(#ff7a6a, #c22f2f); }
#btaXp { height: 4px; } #btaXpFill { background: linear-gradient(#9fe0ff, #4aa3e8); }
#btaSt { height: 5px; } #btaStFill { background: linear-gradient(#c8f7a0, #5fbf4a); } #btaSt.low #btaStFill { background: #d8a03a; }
#btaHpText { position: absolute; right: 4px; top: -2px; font-size: 9px; opacity: .9; }
.btaEnemy { position: absolute; left: 0; top: 0; width: 74px; margin-left: -37px; display: none; text-align: center; text-shadow: 0 1px 2px #000; font-size: 10px; will-change: transform; }
.btaEnemy .btaBar { height: 6px; margin-top: 1px; } .btaEnemy .btaBar i { background: linear-gradient(#ffb15a, #d9482b); }
.btaEnemy.warn .nm { color: #ff6a5a; }
.btaEnemy .tg { display: none; color: #ffe27a; font-size: 11px; line-height: 9px; } .btaEnemy.target .tg { display: block; } .btaEnemy.target .btaBar { border-color: #ffe27a; }
.btaDmg { position: absolute; left: 0; top: 0; display: none; font-weight: 800; font-size: 17px; color: #fff; text-shadow: 0 0 3px #000, 0 2px 0 rgba(0,0,0,.7); will-change: transform, opacity; white-space: nowrap; }
.btaDmg.crit { font-size: 23px; color: #ffd24a; } .btaDmg.hurt { color: #ff5a4a; } .btaDmg.gain { font-size: 13px; color: #9fe8a8; font-weight: 700; }
#btaVignette { position: absolute; inset: 0; opacity: 0; background: radial-gradient(ellipse at center, rgba(160,0,0,0) 45%, rgba(190,10,10,.6) 100%); }
#btaCombo { position: absolute; right: calc(max(14px, env(safe-area-inset-right)) + 110px); top: 34%; text-align: right; font-weight: 800; font-size: 22px; color: #ffe9a8; text-shadow: 0 0 6px rgba(255,160,40,.8), 0 2px 2px #000; opacity: 0; }
#btaCombo small { display: block; font-size: 10px; font-weight: 600; letter-spacing: 2px; color: #fff; }
#btaToast { position: absolute; left: 50%; top: 20%; transform: translateX(-50%); padding: 6px 16px; border-radius: 16px; background: rgba(10,16,26,.72); border: 1px solid rgba(255,225,150,.5); color: #ffe9a8; font-size: 14px; font-weight: 700; opacity: 0; transition: opacity .25s; white-space: nowrap; }
#btaDead { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; flex-direction: column; background: rgba(20,0,0,.55); opacity: 0; transition: opacity .5s; font-size: 30px; font-weight: 800; letter-spacing: 8px; color: #ffb4a8; text-shadow: 0 2px 8px #000; }
#btaDead small { font-size: 12px; letter-spacing: 1px; font-weight: 500; margin-top: 8px; color: #e8dcd8; }
`;

export type Projector = (x: number, y: number, z: number) => [number, number, boolean];

interface Num { el: HTMLDivElement; x: number; y: number; z: number; t: number; dur: number; dx: number }

export class BattleHud {
  private root: HTMLDivElement;
  private hpFill: HTMLElement; private hpLag: HTMLElement; private hpText: HTMLElement; private xpFill: HTMLElement; private lv: HTMLElement; private gold: HTMLElement;
  private stFill: HTMLElement; private stBar: HTMLElement;
  private vignette: HTMLElement; private combo: HTMLElement; private toastEl: HTMLElement; private dead: HTMLElement;
  private bars: { el: HTMLDivElement; fill: HTMLElement; name: HTMLElement }[] = [];
  private nums: Num[] = [];
  private vig = 0; private toastT = 0; private comboShown = 0; private comboPulse = 0;
  private toastQueue: string[] = [];
  stats = { numbersShown: 0, barsShown: 0, toasts: 0 };

  constructor(doc: Document, parent: HTMLElement) {
    const st = doc.createElement("style");
    st.textContent = css;
    doc.head.appendChild(st);
    const r = (this.root = doc.createElement("div"));
    r.id = "btaBattle";
    r.innerHTML = `<div id="btaVignette"></div>
<div id="btaStats"><span class="lv" id="btaLv">Lv 1</span><span class="gold" id="btaGold">0 G</span>
<div class="btaBar"><i id="btaHpLag"></i><i id="btaHpFill"></i><span id="btaHpText"></span></div><div class="btaBar" id="btaSt"><i id="btaStFill"></i></div><div class="btaBar" id="btaXp"><i id="btaXpFill"></i></div></div>
<div id="btaCombo"></div><div id="btaToast"></div><div id="btaDead">戰敗<small>即將回到營地…</small></div>`;
    parent.insertBefore(r, parent.firstChild?.nextSibling ?? null);
    const $ = (id: string): HTMLElement => r.querySelector(`#${id}`)!;
    this.hpFill = $("btaHpFill"); this.hpLag = $("btaHpLag"); this.hpText = $("btaHpText"); this.xpFill = $("btaXpFill"); this.stFill = $("btaStFill"); this.stBar = $("btaSt"); this.lv = $("btaLv"); this.gold = $("btaGold");
    this.vignette = $("btaVignette"); this.combo = $("btaCombo"); this.toastEl = $("btaToast"); this.dead = $("btaDead");
    for (let i = 0; i < 6; i++) {
      const el = doc.createElement("div");
      el.className = "btaEnemy";
      el.innerHTML = `<span class="tg">▼</span><span class="nm"></span><div class="btaBar"><i></i></div>`;
      r.appendChild(el);
      this.bars.push({ el, fill: el.querySelector("i")!, name: el.querySelector(".nm")! });
    }
    for (let i = 0; i < 14; i++) {
      const el = doc.createElement("div");
      el.className = "btaDmg";
      r.appendChild(el);
      this.nums.push({ el, x: 0, y: 0, z: 0, t: 0, dur: 0, dx: 0 });
    }
  }

  setVisible(on: boolean): void { this.root.style.display = on ? "block" : "none"; }

  private number(text: string, cls: string, x: number, y: number, z: number, dur = 0.8): void {
    const n = this.nums.find((k) => k.dur <= 0) ?? this.nums[0]!;
    n.el.textContent = text;
    n.el.className = `btaDmg ${cls}`;
    n.el.style.display = "block";
    n.x = x; n.y = y; n.z = z; n.t = 0; n.dur = dur; n.dx = (Math.random() - 0.5) * 40;
    this.stats.numbersShown++;
  }

  toast(msg: string): void { this.toastQueue.push(msg); }

  handle(ev: BattleEvent): void {
    switch (ev.type) {
      case "hit": this.number(`${ev.damage}${ev.crit ? "!" : ""}`, ev.crit ? "crit" : "", ev.pos[0], ev.pos[1] + 0.5, ev.pos[2]); this.comboPulse = 1; break;
      case "playerHit": this.number(`-${ev.damage}`, "hurt", ev.pos[0], ev.pos[1] + 0.7, ev.pos[2], 0.9); this.vig = 1; break;
      case "death": this.number(`+${ev.xp} EXP　+${ev.gold} G${ev.drops.length ? "　" + ev.drops.join("、") : ""}`, "gain", ev.pos[0], ev.pos[1] + 0.9, ev.pos[2], 1.6); break;
      case "perfectDodge": this.toast("完美閃避！下一擊強化"); break;
      case "levelUp": this.toast(`等級提升！Lv ${ev.level}　生命上限提高`); break;
      case "playerDeath": this.dead.style.opacity = "1"; break;
      case "playerRespawn": this.dead.style.opacity = "0"; break;
      default: break;
    }
  }

  update(dt: number, sim: BattleSim, stamina: number, target: Enemy | null, project: Projector, w: number, h: number): void {
    const p = sim.player;
    this.stFill.style.transform = `scaleX(${Math.max(0, Math.min(1, stamina)).toFixed(3)})`;
    this.stBar.classList.toggle("low", stamina < 0.3);
    const hp = Math.max(0, p.hp / p.maxHp);
    this.hpFill.style.transform = `scaleX(${hp.toFixed(3)})`;
    this.hpLag.style.transform = `scaleX(${hp.toFixed(3)})`;
    this.hpText.textContent = `${Math.ceil(p.hp)}/${p.maxHp}`;
    this.xpFill.style.transform = `scaleX(${Math.min(1, p.xp / xpToNext(p.level)).toFixed(3)})`;
    this.lv.textContent = `Lv ${p.level}`;
    this.gold.textContent = `${p.gold} G`;
    // low health keeps a faint vignette
    this.vig = Math.max(0, this.vig - dt * 2.2);
    this.vignette.style.opacity = Math.max(this.vig, hp < 0.3 && !p.dead ? 0.35 + 0.12 * Math.sin(performance.now() / 180) : 0).toFixed(2);
    // combo
    if (p.combo >= 2) {
      if (p.combo !== this.comboShown) { this.combo.innerHTML = `${p.combo}<small>連擊</small>`; this.comboShown = p.combo; }
      this.comboPulse = Math.max(0, this.comboPulse - dt * 5);
      this.combo.style.opacity = "1";
      this.combo.style.transform = `scale(${(1 + 0.35 * this.comboPulse).toFixed(2)})`;
    } else { this.combo.style.opacity = "0"; this.comboShown = 0; }
    // toast queue
    this.toastT -= dt;
    if (this.toastT <= 0) {
      const m = this.toastQueue.shift();
      if (m) { this.toastEl.textContent = m; this.toastEl.style.opacity = "1"; this.toastT = 2.2; this.stats.toasts++; }
      else this.toastEl.style.opacity = "0";
    }
    // enemy bars: living enemies that are aware of the player or hurt, nearest first
    const shown: Enemy[] = [];
    for (const e of sim.enemies) if (e.phase !== "Dead" && (e === target || e.hp < e.def.hp || (e.phase !== "Idle" && e.phase !== "Wander"))) shown.push(e);
    if (target) { const i = shown.indexOf(target); if (i > 0) { shown.splice(i, 1); shown.unshift(target); } }
    let used = 0;
    for (const e of shown) {
      if (used >= this.bars.length) break;
      const [sx, sy, vis] = project(e.x, e.y + 1.55, e.z);
      if (!vis) continue;
      const b = this.bars[used++]!;
      b.el.style.display = "block";
      b.el.style.transform = `translate(${(sx * w).toFixed(1)}px, ${(sy * h).toFixed(1)}px)`;
      b.fill.style.transform = `scaleX(${Math.max(0, e.hp / e.def.hp).toFixed(3)})`;
      if (b.name.textContent !== e.def.name) b.name.textContent = e.def.name;
      b.el.classList.toggle("warn", e.phase === "Telegraph" || e.phase === "Pounce");
      b.el.classList.toggle("target", e === target);
    }
    this.stats.barsShown = used;
    for (let i = used; i < this.bars.length; i++) this.bars[i]!.el.style.display = "none";
    // floating numbers
    for (const n of this.nums) {
      if (n.dur <= 0) continue;
      n.t += dt;
      const k = n.t / n.dur;
      if (k >= 1) { n.dur = 0; n.el.style.display = "none"; continue; }
      const [sx, sy, vis] = project(n.x, n.y, n.z);
      if (!vis) { n.el.style.display = "none"; continue; }
      n.el.style.display = "block";
      const pop = k < 0.15 ? 0.6 + (k / 0.15) * 0.6 : 1.2 - Math.min(0.2, (k - 0.15) * 0.8);
      n.el.style.transform = `translate(${(sx * w + n.dx * k).toFixed(1)}px, ${(sy * h - 46 * k).toFixed(1)}px) translate(-50%, -50%) scale(${pop.toFixed(2)})`;
      n.el.style.opacity = (k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3).toFixed(2);
    }
  }
}
