/**
 * Slot machine sounds, synthesized with Web Audio (no files):
 * a mechanical reel loop, heavy reel stops, an anticipation riser, bell win jingles,
 * a coin roll-up and a bonus fanfare. Follows the app's sound switch (see sfx.ts).
 */
import { audio } from "./sfx";

/* Recorded sounds from Kenney's "Casino Audio" and "Impact Sounds" (CC0, kenney.nl), in /sounds/kenney */
const SAMPLE_NAMES = {
  handle: ["chips-handle-1", "chips-handle-3", "chips-handle-5"],
  lay: ["chip-lay-1", "chip-lay-2", "chip-lay-3"],
  stack: ["chips-stack-1", "chips-stack-2", "chips-stack-3", "chips-stack-4"],
  collide: ["chips-collide-1", "chips-collide-2", "chips-collide-3", "chips-collide-4"],
  metal: ["impactMetal_medium_000", "impactMetal_medium_001", "impactMetal_medium_002", "impactMetal_medium_003"],
  metalHeavy: ["impactMetal_heavy_000", "impactMetal_heavy_001", "impactMetal_heavy_002"],
  bell: ["impactBell_heavy_000", "impactBell_heavy_001", "impactBell_heavy_002"],
} as const;
type SampleGroup = keyof typeof SAMPLE_NAMES;
const samples: Partial<Record<SampleGroup, AudioBuffer[]>> = {};
let loading: Promise<void> | null = null;

/** Loads the recorded sounds once; the synthesized ones play until they are ready. */
export function preloadSlotSounds() {
  if (loading) return loading;
  const a = audio();
  if (!a) return Promise.resolve();
  loading = Promise.all(
    (Object.keys(SAMPLE_NAMES) as SampleGroup[]).map(async (group) => {
      const list = await Promise.all(SAMPLE_NAMES[group].map(async (name) => {
        try {
          const res = await fetch(`/sounds/kenney/${name}.mp3`);
          return await a.ctx.decodeAudioData(await res.arrayBuffer());
        } catch {
          return null;
        }
      }));
      samples[group] = list.filter((b): b is AudioBuffer => !!b);
    }),
  ).then(() => undefined);
  return loading;
}

/** Plays a random recording of a group; returns false if none is loaded. */
function sample(group: SampleGroup, opts: { gain?: number; delay?: number; rate?: number } = {}) {
  const a = audio();
  const list = samples[group];
  if (!a || !list || list.length === 0) return false;
  const src = a.ctx.createBufferSource();
  src.buffer = list[Math.floor(Math.random() * list.length)];
  src.playbackRate.value = (opts.rate ?? 1) * (0.96 + Math.random() * 0.08);
  const g = a.ctx.createGain();
  g.gain.value = opts.gain ?? 0.8;
  src.connect(g).connect(a.out);
  src.start(a.ctx.currentTime + (opts.delay ?? 0));
  return true;
}

type Ctx = { ctx: AudioContext; out: GainNode };

function noiseBuf(c: AudioContext, seconds: number) {
  const b = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

/** A bell-like note: sine + inharmonic partials with a fast attack and a long tail. */
function bell(a: Ctx, freq: number, t: number, len = 0.9, gain = 0.16) {
  const partials: [number, number][] = [[1, 1], [2, 0.42], [3.01, 0.22], [4.2, 0.12], [5.4, 0.06]];
  for (const [mul, amp] of partials) {
    const o = a.ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq * mul;
    const g = a.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * amp, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len / mul ** 0.35);
    o.connect(g).connect(a.out);
    o.start(t);
    o.stop(t + len + 0.05);
  }
}

/** A short brassy chord for fanfares. */
function brass(a: Ctx, freqs: number[], t: number, len: number, gain = 0.05) {
  for (const f of freqs) {
    for (const det of [-6, 6]) {
      const o = a.ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = f;
      o.detune.value = det;
      const lp = a.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(600, t);
      lp.frequency.exponentialRampToValueAtTime(3200, t + 0.08);
      lp.frequency.exponentialRampToValueAtTime(1200, t + len);
      const g = a.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + 0.03);
      g.gain.setValueAtTime(gain, t + len * 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(lp).connect(g).connect(a.out);
      o.start(t);
      o.stop(t + len + 0.05);
    }
  }
}

function click(a: Ctx, t: number, freq = 3000, gain = 0.25, len = 0.012) {
  const s = a.ctx.createBufferSource();
  s.buffer = noiseBuf(a.ctx, len);
  const f = a.ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = freq;
  f.Q.value = 2;
  const g = a.ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  s.connect(f).connect(g).connect(a.out);
  s.start(t);
}

const NOTE = (n: number) => 440 * 2 ** ((n - 69) / 12);

let loop: { stop: (reelsLeft?: number) => void; setReels: (n: number) => void } | null = null;

export const slotSfx = {
  /** Lever pull / start button: a clunk and a rising whoosh. */
  start() {
    const a = audio();
    if (!a) return;
    const t = a.ctx.currentTime;
    void preloadSlotSounds();
    sample("handle", { gain: 0.9 });
    click(a, t, 900, 0.5, 0.05);
    const o = a.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    const g = a.ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    o.connect(g).connect(a.out);
    o.start(t);
    o.stop(t + 0.16);
    const s = a.ctx.createBufferSource();
    s.buffer = noiseBuf(a.ctx, 0.35);
    const f = a.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(2400, t + 0.3);
    const ng = a.ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.18, t + 0.1);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    s.connect(f).connect(ng).connect(a.out);
    s.start(t);
  },

  /** Spinning reels: a whir plus ticks of symbols passing; quieter as reels stop. */
  startLoop(reels = 5) {
    slotSfx.stopLoop();
    const a = audio();
    if (!a) return;
    let active = reels;
    const src = a.ctx.createBufferSource();
    src.buffer = noiseBuf(a.ctx, 2);
    src.loop = true;
    const f = a.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 900;
    f.Q.value = 0.8;
    const g = a.ctx.createGain();
    g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(0.06, a.ctx.currentTime + 0.15);
    src.connect(f).connect(g).connect(a.out);
    src.start();
    let next = a.ctx.currentTime + 0.05;
    const timer = window.setInterval(() => {
      const now = a.ctx.currentTime;
      while (next < now + 0.12) {
        if (active > 0) click(a, next, 2200 + Math.random() * 900, 0.05 + active * 0.02, 0.008);
        next += 0.045;
      }
    }, 40);
    loop = {
      setReels(n) {
        active = n;
        g.gain.setTargetAtTime(n > 0 ? 0.015 + n * 0.009 : 0.0001, a.ctx.currentTime, 0.05);
      },
      stop() {
        window.clearInterval(timer);
        g.gain.setTargetAtTime(0.0001, a.ctx.currentTime, 0.04);
        src.stop(a.ctx.currentTime + 0.3);
      },
    };
  },
  setLoopReels(n: number) { loop?.setReels(n); },
  stopLoop() { loop?.stop(); loop = null; },

  /** One reel stopping: a heavy mechanical thunk. */
  reelStop(i = 0) {
    const a = audio();
    if (!a) return;
    const t = a.ctx.currentTime;
    const o = a.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(150 - i * 6, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.09);
    const g = a.ctx.createGain();
    g.gain.setValueAtTime(0.55, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    o.connect(g).connect(a.out);
    o.start(t);
    o.stop(t + 0.15);
    // mechanical clack of the reel lock; the last reel lands heavier
    const clack = i >= 4 ? sample("metalHeavy", { gain: 0.75 }) : sample("metal", { gain: 0.7, rate: 0.9 + i * 0.03 });
    sample("lay", { gain: 0.45, rate: 0.85 + i * 0.03 });
    if (!clack) {
      click(a, t, 1600, 0.35, 0.03);
      click(a, t + 0.035, 2600, 0.12, 0.02);
    }
  },

  /** A scatter landing: a bright chime that rises with each one. */
  scatter(n = 0) {
    const a = audio();
    if (!a) return;
    const t = a.ctx.currentTime;
    sample("bell", { gain: 0.55, rate: 1 + Math.min(4, n) * 0.12 });
    const base = [76, 79, 83, 88, 91][Math.min(4, n)];
    bell(a, NOTE(base), t, 1.1, 0.14);
    bell(a, NOTE(base + 7), t + 0.06, 0.9, 0.09);
  },

  /** Anticipation on the last reels: a rising, wobbling tone. Returns a stop function. */
  tension(seconds = 1) {
    const a = audio();
    if (!a) return;
    const t = a.ctx.currentTime;
    const o = a.ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(NOTE(57), t);
    o.frequency.exponentialRampToValueAtTime(NOTE(69), t + seconds);
    const lfo = a.ctx.createOscillator();
    lfo.frequency.value = 9;
    const lg = a.ctx.createGain();
    lg.gain.value = 12;
    lfo.connect(lg).connect(o.frequency);
    const g = a.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.2);
    g.gain.setValueAtTime(0.09, t + seconds - 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    o.connect(g).connect(a.out);
    o.start(t); lfo.start(t);
    o.stop(t + seconds + 0.05); lfo.stop(t + seconds + 0.05);
  },

  /** Win jingle, by size: 1 small, 2 nice, 3 big. */
  win(level: 1 | 2 | 3 = 1) {
    const a = audio();
    if (!a) return;
    const t = a.ctx.currentTime;
    const showers = level === 1 ? 1 : level === 2 ? 3 : 6;
    for (let i = 0; i < showers; i++) sample("collide", { gain: 0.7, delay: 0.05 + i * 0.16 });
    const seq = level === 1 ? [72, 76, 79] : level === 2 ? [72, 76, 79, 84, 88] : [72, 76, 79, 84, 88, 91, 96];
    seq.forEach((n, i) => bell(a, NOTE(n), t + i * 0.085, 0.9, 0.13));
    if (level >= 2) brass(a, [NOTE(60), NOTE(64), NOTE(67)], t + seq.length * 0.085, level === 3 ? 0.9 : 0.5, level === 3 ? 0.05 : 0.035);
    if (level === 3) brass(a, [NOTE(65), NOTE(69), NOTE(72)], t + seq.length * 0.085 + 0.95, 1.1, 0.05);
  },

  /** Coins counting up: quick metallic ticks for `seconds`. */
  coinRoll(seconds = 1) {
    const a = audio();
    if (!a) return;
    const t = a.ctx.currentTime;
    const recorded = !!samples.stack?.length;
    const gap = recorded ? 0.11 : 0.06;
    const n = Math.max(1, Math.floor(seconds / gap));
    for (let i = 0; i < n; i++) {
      if (recorded) { sample("stack", { gain: 0.55, delay: i * gap, rate: 1 + (i / n) * 0.25 }); continue; }
      const tt = t + i * gap;
      const o = a.ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = NOTE(96 + (i % 3) * 2);
      const g = a.ctx.createGain();
      g.gain.setValueAtTime(0.06, tt);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.07);
      o.connect(g).connect(a.out);
      o.start(tt);
      o.stop(tt + 0.08);
    }
  },

  /** Bonus triggered: bells and a two-chord fanfare. */
  bonus() {
    const a = audio();
    if (!a) return;
    const t = a.ctx.currentTime;
    for (let i = 0; i < 5; i++) sample("collide", { gain: 0.6, delay: 0.7 + i * 0.14 });
    [79, 83, 86, 91, 86, 91, 95].forEach((n, i) => bell(a, NOTE(n), t + i * 0.1, 1, 0.12));
    brass(a, [NOTE(62), NOTE(66), NOTE(69)], t + 0.75, 0.45, 0.05);
    brass(a, [NOTE(67), NOTE(71), NOTE(74)], t + 1.25, 1.2, 0.055);
  },
};
