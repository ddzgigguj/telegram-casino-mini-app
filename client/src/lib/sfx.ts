/**
 * Small synthesized sound effects (Web Audio API, no audio files).
 * The volume and the on/off switch follow the app's sound settings (see useSfx).
 */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = true;
let volume = 0.6;

export function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (!enabled || typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const Ctor = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
      master = ctx.createGain();
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume();
    master!.gain.value = volume;
    return { ctx, out: master! };
  } catch {
    return null;
  }
}

export function configureSfx(on: boolean, vol: number) {
  enabled = on;
  volume = Math.max(0, Math.min(1, vol));
}

function noiseBuffer(c: AudioContext, seconds: number): AudioBuffer {
  const buffer = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * seconds)), c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function noise(seconds: number, opts: { freq: number; q?: number; gain: number; type?: BiquadFilterType; decay?: number; delay?: number }) {
  const a = audio();
  if (!a) return;
  const t = a.ctx.currentTime + (opts.delay ?? 0);
  const src = a.ctx.createBufferSource();
  src.buffer = noiseBuffer(a.ctx, seconds);
  const filter = a.ctx.createBiquadFilter();
  filter.type = opts.type ?? "bandpass";
  filter.frequency.value = opts.freq;
  filter.Q.value = opts.q ?? 1;
  const g = a.ctx.createGain();
  g.gain.setValueAtTime(opts.gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + (opts.decay ?? seconds));
  src.connect(filter).connect(g).connect(a.out);
  src.start(t);
  src.stop(t + seconds);
}

function tone(freq: number, seconds: number, opts: { type?: OscillatorType; gain?: number; delay?: number; slideTo?: number } = {}) {
  const a = audio();
  if (!a) return;
  const t = a.ctx.currentTime + (opts.delay ?? 0);
  const osc = a.ctx.createOscillator();
  osc.type = opts.type ?? "square";
  osc.frequency.setValueAtTime(freq, t);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t + seconds);
  const g = a.ctx.createGain();
  g.gain.setValueAtTime(opts.gain ?? 0.15, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
  osc.connect(g).connect(a.out);
  osc.start(t);
  osc.stop(t + seconds + 0.02);
}

export const sfx = {
  /** Mine game: pickaxe on a block, darker for harder blocks */
  dig: (hardness = 0) => { noise(0.07, { freq: 2400 - hardness * 250, q: 1.6, gain: 0.55 }); tone(220 - hardness * 18, 0.05, { type: "square", gain: 0.07 }); },
  /** Item lands in the inventory slot */
  land: (i = 0) => { tone(330 + i * 55, 0.06, { type: "square", gain: 0.06 }); noise(0.04, { freq: 1200, q: 1, gain: 0.2 }); },
  /** Eye of Ender chime */
  eye: (n = 0) => [0, 1].forEach((k) => tone(880 * Math.pow(1.335, n) * (k ? 1.5 : 1), 0.4, { type: "sine", gain: 0.09, delay: k * 0.07 })),
  /** Wooden chest lid */
  chestOpen: () => { noise(0.18, { freq: 500, q: 1.2, gain: 0.5 }); tone(140, 0.12, { type: "triangle", gain: 0.12, slideTo: 90 }); },
  /** Pickaxe becomes diamond */
  enchant: () => [0, 1, 2, 3, 4].forEach((i) => tone(1046 * Math.pow(1.19, i), 0.22, { type: "sine", gain: 0.07, delay: i * 0.045 })),
  /** UI click */
  click: () => tone(900, 0.05, { type: "square", gain: 0.06 }),
  /** An item drops into a slot */
  drop: (i = 0) => tone(500 + i * 40, 0.08, { type: "triangle", gain: 0.12, slideTo: 300 }),
  /** Pickaxe hits a block */
  hit: () => { noise(0.08, { freq: 1800, q: 2, gain: 0.5 }); tone(180, 0.06, { type: "square", gain: 0.08 }); },
  /** Block breaks */
  breakBlock: () => { noise(0.25, { freq: 900, q: 0.8, gain: 0.7 }); noise(0.15, { freq: 3000, q: 1.5, gain: 0.25, delay: 0.03 }); },
  /** TNT / rocket explosion */
  explosion: () => {
    noise(1.2, { freq: 120, q: 0.7, gain: 1.2, type: "lowpass", decay: 1.1 });
    noise(0.5, { freq: 700, q: 0.5, gain: 0.5, decay: 0.4 });
    tone(70, 0.6, { type: "sine", gain: 0.5, slideTo: 30 });
  },
  /** Fuse hiss before TNT */
  fuse: () => noise(0.5, { freq: 5000, q: 3, gain: 0.15, type: "highpass" }),
  /** Magic book */
  magic: () => [0, 1, 2, 3].forEach((i) => tone(660 * Math.pow(1.26, i), 0.18, { type: "sine", gain: 0.1, delay: i * 0.06 })),
  /** Chest opens with a multiplier */
  chest: () => {
    noise(0.2, { freq: 400, q: 1, gain: 0.4 });
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, { type: "triangle", gain: 0.14, delay: 0.1 + i * 0.08 }));
  },
  /** Coins / win counter */
  coin: () => { tone(1320, 0.08, { type: "square", gain: 0.07 }); tone(1760, 0.12, { type: "square", gain: 0.07, delay: 0.06 }); },
  /** Big win fanfare */
  bigWin: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.35, { type: "triangle", gain: 0.15, delay: i * 0.1 })),
  /** Loss */
  lose: () => tone(300, 0.5, { type: "sawtooth", gain: 0.08, slideTo: 110 }),
  /** Countdown tick */
  tick: () => tone(1000, 0.06, { type: "sine", gain: 0.12 }),
  /** Rocket launch */
  launch: () => { noise(1.4, { freq: 300, q: 0.6, gain: 0.6, type: "lowpass", decay: 1.3 }); tone(90, 1.0, { type: "sawtooth", gain: 0.08, slideTo: 220 }); },
  /** Cash out */
  cashout: () => [784, 988, 1319].forEach((f, i) => tone(f, 0.18, { type: "triangle", gain: 0.14, delay: i * 0.07 })),
  /** Race start gun */
  gun: () => noise(0.3, { freq: 1500, q: 0.5, gain: 0.9, decay: 0.25 }),
  /** Card deal */
  card: () => noise(0.06, { freq: 3500, q: 1, gain: 0.25 }),
  /** Chips */
  chips: () => { noise(0.05, { freq: 4500, q: 4, gain: 0.3 }); noise(0.05, { freq: 4000, q: 4, gain: 0.25, delay: 0.05 }); },
};

/** Looping engine hum for the rocket; returns a stop function. */
export function startEngine(): (() => void) | null {
  const a = audio();
  if (!a) return null;
  const src = a.ctx.createBufferSource();
  src.buffer = noiseBuffer(a.ctx, 2);
  src.loop = true;
  const filter = a.ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 260;
  const g = a.ctx.createGain();
  g.gain.value = 0.18;
  src.connect(filter).connect(g).connect(a.out);
  src.start();
  return () => {
    try {
      g.gain.exponentialRampToValueAtTime(0.001, a.ctx.currentTime + 0.3);
      src.stop(a.ctx.currentTime + 0.35);
    } catch {
      /* already stopped */
    }
  };
}
