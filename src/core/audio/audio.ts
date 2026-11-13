/** WebAudio synthesizer for sound effects. No audio files: every sound is generated. */
export type SoundRecipe = (ctx: AudioContext, out: AudioNode, t: number) => void;

export interface ToneOptions {
  freq: number;
  /** Glide to this frequency by the end of the note. */
  slideTo?: number;
  type?: OscillatorType;
  dur: number;
  gain?: number;
  delay?: number;
}

/** Plays one enveloped oscillator note. */
export function tone(ctx: AudioContext, out: AudioNode, t: number, o: ToneOptions): void {
  const start = t + (o.delay ?? 0);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, start);
  if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slideTo), start + o.dur);
  const peak = o.gain ?? 0.2;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(peak, start + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, start + o.dur);
  osc.connect(g).connect(out);
  osc.start(start);
  osc.stop(start + o.dur + 0.02);
}

export interface NoiseOptions {
  dur: number;
  gain?: number;
  /** Low-pass cutoff in Hz. */
  cutoff?: number;
  cutoffTo?: number;
  delay?: number;
}

/** Plays a burst of filtered white noise. */
export function noise(ctx: AudioContext, out: AudioNode, t: number, o: NoiseOptions): void {
  const start = t + (o.delay ?? 0);
  const len = Math.max(1, Math.floor(ctx.sampleRate * o.dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(o.cutoff ?? 1200, start);
  if (o.cutoffTo) filter.frequency.exponentialRampToValueAtTime(Math.max(40, o.cutoffTo), start + o.dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(o.gain ?? 0.2, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + o.dur);
  src.connect(filter).connect(g).connect(out);
  src.start(start);
}

export class AudioCore {
  enabled = true;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private recipes = new Map<string, SoundRecipe>();
  private lastPlayed = new Map<string, number>();

  constructor() {
    this.register('click', (c, o, t) => tone(c, o, t, { freq: 660, dur: 0.05, gain: 0.08, type: 'triangle' }));
    this.register('place', (c, o, t) => {
      tone(c, o, t, { freq: 220, slideTo: 140, dur: 0.12, gain: 0.2, type: 'triangle' });
      noise(c, o, t, { dur: 0.08, gain: 0.08, cutoff: 900 });
    });
    this.register('zone', (c, o, t) => tone(c, o, t, { freq: 520, slideTo: 780, dur: 0.09, gain: 0.1, type: 'sine' }));
    this.register('bulldoze', (c, o, t) => {
      noise(c, o, t, { dur: 0.22, gain: 0.25, cutoff: 700, cutoffTo: 120 });
      tone(c, o, t, { freq: 90, slideTo: 50, dur: 0.2, gain: 0.2, type: 'sawtooth' });
    });
    this.register('error', (c, o, t) => {
      tone(c, o, t, { freq: 180, dur: 0.1, gain: 0.14, type: 'square' });
      tone(c, o, t, { freq: 140, dur: 0.14, gain: 0.14, type: 'square', delay: 0.1 });
    });
    this.register('notify', (c, o, t) => {
      tone(c, o, t, { freq: 880, dur: 0.1, gain: 0.08 });
      tone(c, o, t, { freq: 1175, dur: 0.14, gain: 0.08, delay: 0.09 });
    });
    this.register('coin', (c, o, t) => {
      tone(c, o, t, { freq: 988, dur: 0.07, gain: 0.09, type: 'square' });
      tone(c, o, t, { freq: 1319, dur: 0.18, gain: 0.09, type: 'square', delay: 0.07 });
    });
    this.register('alarm', (c, o, t) => {
      for (let k = 0; k < 3; k++) tone(c, o, t, { freq: 740, slideTo: 520, dur: 0.22, gain: 0.14, type: 'sawtooth', delay: k * 0.26 });
    });
    this.register('rumble', (c, o, t) => noise(c, o, t, { dur: 1.6, gain: 0.4, cutoff: 160, cutoffTo: 50 }));
    this.register('explosion', (c, o, t) => {
      noise(c, o, t, { dur: 0.9, gain: 0.5, cutoff: 1800, cutoffTo: 80 });
      tone(c, o, t, { freq: 110, slideTo: 30, dur: 0.6, gain: 0.3, type: 'sine' });
    });
  }

  /** Registers (or replaces) a named sound. */
  register(name: string, recipe: SoundRecipe): void {
    this.recipes.set(name, recipe);
  }

  /** Plays a sound if audio is enabled. The same sound is limited to once every 60 ms. */
  play(name: string): void {
    if (!this.enabled) return;
    const recipe = this.recipes.get(name);
    if (!recipe) return;
    const nowMs = performance.now();
    if (nowMs - (this.lastPlayed.get(name) ?? -1000) < 60) return;
    this.lastPlayed.set(name, nowMs);
    try {
      if (!this.ctx) {
        const Ctor = globalThis.AudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.6;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      if (this.master) recipe(this.ctx, this.master, this.ctx.currentTime + 0.005);
    } catch {
      // Audio is optional; a failing device must never break the game.
    }
  }
}
