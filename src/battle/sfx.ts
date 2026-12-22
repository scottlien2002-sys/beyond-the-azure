/**
 * Stage 5 — battle sound effects, synthesised with WebAudio (no audio files, no licences).
 * The context starts on the first touch (iOS rule); every call is a no-op until then or when muted.
 */
type Ctx = AudioContext;
let ctx: Ctx | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
export const sfxState = { muted: false, unlocked: false, played: 0, volume: 0.5 };

export function sfxUnlock(): void {
  try {
    if (!ctx) {
      const AC = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = sfxState.volume;
      master.connect(ctx.destination);
      const n = ctx.sampleRate;
      noiseBuf = ctx.createBuffer(1, n, n);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === "suspended") void ctx.resume();
    sfxState.unlocked = ctx.state !== "closed";
  } catch { /* audio is optional */ }
}

export function sfxMute(on: boolean): void {
  sfxState.muted = on;
  if (master) master.gain.value = on ? 0 : sfxState.volume;
}

function env(g: GainNode, t: number, a: number, peak: number, dur: number): void {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

function noise(dur: number, peak: number, type: BiquadFilterType, f0: number, f1: number, q = 1, delay = 0): void {
  if (!ctx || !master || !noiseBuf) return;
  const t = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  env(g, t, Math.min(0.02, dur * 0.2), peak, dur);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
}

function tone(type: OscillatorType, f0: number, f1: number, dur: number, peak: number, delay = 0): void {
  if (!ctx || !master) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  env(g, t, 0.008, peak, dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

const ok = (): boolean => { if (!ctx || sfxState.muted || ctx.state !== "running") return false; sfxState.played++; return true; };

export const sfx = {
  /** blade through the air: heavier and lower for the third cut */
  swing(heavy: boolean): void { if (ok()) noise(heavy ? 0.26 : 0.17, heavy ? 0.5 : 0.32, "bandpass", heavy ? 500 : 900, heavy ? 2600 : 4200, 1.4); },
  hit(heavy: boolean, crit: boolean): void {
    if (!ok()) return;
    noise(0.09, 0.8, "highpass", 1800, 900, 0.7);
    tone("triangle", heavy ? 150 : 210, 55, heavy ? 0.22 : 0.13, heavy ? 0.9 : 0.6);
    if (crit) { tone("square", 1250, 2400, 0.09, 0.18); tone("sine", 1900, 3100, 0.16, 0.16, 0.03); }
  },
  growl(): void { if (ok()) { tone("sawtooth", 95, 62, 0.5, 0.3); noise(0.5, 0.12, "lowpass", 420, 180, 2); } },
  /** the warning before a pounce: rising snarl */
  telegraph(): void { if (ok()) { tone("sawtooth", 70, 150, 0.55, 0.34); noise(0.55, 0.16, "bandpass", 300, 900, 3); } },
  pounce(): void { if (ok()) { noise(0.3, 0.4, "bandpass", 1400, 400, 1.2); tone("sawtooth", 190, 90, 0.25, 0.25); } },
  dodge(): void { if (ok()) noise(0.22, 0.3, "bandpass", 600, 2400, 0.9); },
  perfect(): void { if (ok()) { tone("sine", 1568, 1568, 0.3, 0.25); tone("sine", 2349, 2349, 0.4, 0.2, 0.05); noise(0.5, 0.12, "highpass", 5000, 2500, 0.5); } },
  /** a treant gathering power: rising hum */
  cast(): void { if (ok()) { tone("sine", 180, 520, 0.8, 0.22); tone("triangle", 271, 780, 0.8, 0.12); } },
  bolt(): void { if (ok()) { noise(0.25, 0.3, "bandpass", 2400, 700, 2); tone("sine", 700, 300, 0.2, 0.2); } },
  snare(): void { if (ok()) { noise(0.4, 0.6, "lowpass", 500, 90, 0.9); tone("sawtooth", 80, 40, 0.4, 0.4); } },
  // ---- Stage 6
  /** 蒼月斬: a singing blade that flies away */
  moon(): void { if (ok()) { noise(0.5, 0.45, "bandpass", 3800, 700, 2.2); tone("sine", 1320, 520, 0.5, 0.26); tone("triangle", 1980, 900, 0.35, 0.1, 0.02); } },
  dash(): void { if (ok()) { noise(0.36, 0.55, "bandpass", 500, 4200, 0.8); noise(0.2, 0.35, "highpass", 3000, 6000, 0.7, 0.26); } },
  nova(): void { if (ok()) { tone("sine", 160, 34, 0.9, 0.95); noise(0.6, 0.6, "lowpass", 2200, 120, 0.8); [784, 1175, 1568].forEach((f, i) => tone("sine", f, f * 0.98, 0.9, 0.12, i * 0.03)); } },
  judgeCast(): void { if (ok()) { [262, 330, 392, 523, 659].forEach((f, i) => tone("triangle", f, f * 1.01, 1.7 - i * 0.12, 0.14, i * 0.1)); noise(1.5, 0.12, "bandpass", 700, 5000, 1.5); } },
  strike(big: boolean): void {
    if (!ok()) return;
    if (!big) { noise(0.16, 0.35, "highpass", 5200, 1800, 0.8); tone("sine", 1400, 260, 0.18, 0.2); return; }
    tone("sine", 110, 26, 1.6, 1); noise(1.3, 0.8, "lowpass", 3200, 70, 0.7); noise(0.25, 0.7, "highpass", 6000, 1500, 0.6);
    [523, 784, 1047].forEach((f, i) => tone("sine", f, f, 1.6, 0.13, i * 0.02));
  },
  slam(): void { if (ok()) { tone("sine", 120, 30, 0.7, 0.95); noise(0.5, 0.7, "lowpass", 900, 80, 0.9); } },
  howl(): void { if (ok()) { tone("sawtooth", 150, 330, 0.55, 0.3); tone("sawtooth", 330, 210, 0.9, 0.3, 0.5); tone("sine", 300, 640, 0.6, 0.2); tone("sine", 640, 400, 0.9, 0.2, 0.5); } },
  guardBreak(): void { if (ok()) { noise(0.3, 0.7, "highpass", 2600, 900, 0.6); [1760, 2637, 3520].forEach((f, i) => tone("sine", f, f * 0.7, 0.5, 0.2, i * 0.03)); tone("triangle", 200, 45, 0.4, 0.8); } },
  refuse(): void { if (ok()) tone("sine", 220, 180, 0.09, 0.2); },
  hurt(): void { if (ok()) { tone("square", 170, 70, 0.22, 0.5); noise(0.12, 0.5, "lowpass", 900, 200, 0.8); } },
  enemyDeath(): void { if (ok()) { tone("sawtooth", 210, 48, 0.6, 0.3); noise(0.35, 0.2, "lowpass", 700, 120, 1); } },
  reward(): void { if (ok()) { tone("sine", 880, 880, 0.09, 0.22); tone("sine", 1320, 1320, 0.14, 0.2, 0.07); } },
  levelUp(): void { if (ok()) [523, 659, 784, 1047].forEach((f, i) => { tone("triangle", f, f, 0.22, 0.3, i * 0.09); tone("sine", f * 2, f * 2, 0.22, 0.12, i * 0.09); }); },
  playerDeath(): void { if (ok()) { tone("sawtooth", 220, 40, 1.1, 0.4); noise(0.8, 0.2, "lowpass", 500, 80, 1); } },
};
