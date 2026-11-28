// OWNER: worker "systems". Implement. Keep exported signatures EXACTLY.
import type { SfxName } from '../types';

export interface AudioSystem {
  /** must be called from a user gesture once (browsers block audio before that) */
  resume(): void;
  sfx(name: SfxName): void;
  setMusic(on: boolean): void;
  setVolume(v: number): void; // 0..1 master
  /** music intensity hint 0..1 (e.g. city size) for subtle layering */
  setIntensity(x: number): void;
}

const MUSIC_LEVEL = 0.22;
const SFX_LEVEL = 0.55;
const REVERB_RETURN = 0.6;
const CHORD_SEC = 8;
const CHORD_ATTACK = 2.5;
const CHORD_RELEASE = 3;
const BEAT_SEC = 1;
const LOOKAHEAD = 1.2;
const TICK_MS = 500;

const C5 = 523.25, D5 = 587.33, E5 = 659.25, G5 = 783.99, A5 = 880.0, C6 = 1046.5;
const PENTA5 = [C5, D5, E5, G5, A5];

/** Cmaj7, Am7, Fmaj7, G6 (voiced in the 2nd-4th octaves) */
const PROGRESSION: number[][] = [
  [130.81, 196.0, 246.94, 329.63],
  [110.0, 164.81, 196.0, 261.63],
  [174.61, 220.0, 261.63, 329.63],
  [196.0, 246.94, 293.66, 329.63],
];

interface Engine {
  ctx: AudioContext;
  master: GainNode;
  musicGain: GainNode;
  sfxGain: GainNode;
  revIn: GainNode;
  noise: AudioBuffer;
}

interface ToneOpts {
  type: OscillatorType;
  f0: number;
  f1?: number;       // optional pitch glide target
  fDur?: number;     // glide duration (defaults to dur)
  t: number;
  dur: number;
  peak: number;
  attack?: number;
  dest: AudioNode;
  send?: number;     // reverb send level
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

function rampTo(param: AudioParam, value: number, ctx: AudioContext, sec: number): void {
  const now = ctx.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(value, now + sec);
}

/** One enveloped oscillator, optionally sent to the reverb. */
function tone(e: Engine, o: ToneOpts): void {
  const c = e.ctx;
  const attack = Math.max(0.004, o.attack ?? 0.005);
  const osc = c.createOscillator();
  osc.type = o.type;
  osc.frequency.setValueAtTime(o.f0, o.t);
  if (o.f1 !== undefined) osc.frequency.exponentialRampToValueAtTime(o.f1, o.t + (o.fDur ?? o.dur));
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, o.t);
  g.gain.linearRampToValueAtTime(o.peak, o.t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, o.t + o.dur);
  osc.connect(g);
  g.connect(o.dest);
  if (o.send) {
    const s = c.createGain();
    s.gain.value = o.send;
    g.connect(s);
    s.connect(e.revIn);
  }
  osc.start(o.t);
  osc.stop(o.t + o.dur + 0.05);
}

/** Soft filtered noise puff (used for the "place" tock). */
function noiseBurst(e: Engine, t: number, dur: number, peak: number): void {
  const c = e.ctx;
  const src = c.createBufferSource();
  src.buffer = e.noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 3000;
  bp.Q.value = 0.8;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp);
  bp.connect(g);
  g.connect(e.sfxGain);
  src.start(t, Math.random() * 0.3);
  src.stop(t + dur + 0.02);
}

function buildEngine(volume: number, musicOn: boolean): Engine | null {
  const W = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = W.AudioContext ?? W.webkitAudioContext;
  if (!Ctor) return null;
  const ctx = new Ctor();

  // master -> gentle compressor -> destination
  const master = ctx.createGain();
  master.gain.value = clamp01(volume);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.knee.value = 12;
  comp.ratio.value = 3;
  comp.attack.value = 0.01;
  comp.release.value = 0.25;
  master.connect(comp);
  comp.connect(ctx.destination);

  const musicGain = ctx.createGain();
  musicGain.gain.value = musicOn ? MUSIC_LEVEL : 0;
  musicGain.connect(master);

  const sfxGain = ctx.createGain();
  sfxGain.gain.value = SFX_LEVEL;
  sfxGain.connect(master);

  // shared reverb: two feedback delays -> lowpass -> return into master
  const revIn = ctx.createGain();
  const revLp = ctx.createBiquadFilter();
  revLp.type = 'lowpass';
  revLp.frequency.value = 2500;
  const revOut = ctx.createGain();
  revOut.gain.value = REVERB_RETURN;
  revLp.connect(revOut);
  revOut.connect(master);
  for (const dt of [0.23, 0.37]) {
    const d = ctx.createDelay(1);
    d.delayTime.value = dt;
    const fb = ctx.createGain();
    fb.gain.value = 0.35;
    revIn.connect(d);
    d.connect(fb);
    fb.connect(d);
    d.connect(revLp);
  }

  const nb = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
  const data = nb.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  return { ctx, master, musicGain, sfxGain, revIn, noise: nb };
}

function playChord(e: Engine, t: number, notes: number[]): void {
  const c = e.ctx;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1200;
  lp.connect(e.musicGain);
  const send = c.createGain();
  send.gain.value = 0.3;
  lp.connect(send);
  send.connect(e.revIn);

  const end = t + CHORD_SEC + CHORD_RELEASE;
  for (const f of notes) {
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.04, t + CHORD_ATTACK);
    g.gain.setValueAtTime(0.04, t + CHORD_SEC);
    g.gain.linearRampToValueAtTime(0.0001, end);
    g.connect(lp);
    const sine = c.createOscillator();
    sine.type = 'sine';
    sine.frequency.value = f;
    sine.detune.value = -4;
    sine.connect(g);
    const tri = c.createOscillator();
    tri.type = 'triangle';
    tri.frequency.value = f;
    tri.detune.value = 4;
    tri.connect(g);
    sine.start(t);
    sine.stop(end + 0.05);
    tri.start(t);
    tri.stop(end + 0.05);
  }
  // detach the chord's filter once it has rung out so nodes do not pile up
  setTimeout(() => {
    lp.disconnect();
    send.disconnect();
  }, (end - c.currentTime + 0.5) * 1000);
}

export function createAudio(): AudioSystem {
  // state lives in the closure so each createAudio() instance is independent
  let eng: Engine | null = null;
  let volume = 0.7;       // remembered until resume()
  let musicOn = false;    // remembered until resume()
  let intensity = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let nextChord = 0;
  let nextBeat = 0;
  let chordIdx = 0;
  let deliverTimes: number[] = [];

  function scheduleMusic(e: Engine): void {
    if (!musicOn || e.ctx.state !== 'running') return;
    const now = e.ctx.currentTime;
    if (nextChord < now + 0.05) nextChord = now + 0.05;
    if (nextBeat < now + 0.05) nextBeat = now + 0.05;
    const horizon = now + LOOKAHEAD;
    while (nextChord < horizon) {
      playChord(e, nextChord, PROGRESSION[chordIdx]);
      chordIdx = (chordIdx + 1) % PROGRESSION.length;
      nextChord += CHORD_SEC;
    }
    while (nextBeat < horizon) {
      if (Math.random() < 0.15 + 0.35 * intensity) {
        const f = PENTA5[Math.floor(Math.random() * PENTA5.length)];
        tone(e, { type: 'sine', f0: f, t: nextBeat, dur: 1.2, peak: 0.09, attack: 0.01, dest: e.musicGain, send: 0.6 });
      }
      nextBeat += BEAT_SEC;
    }
  }

  function startMusic(e: Engine): void {
    if (timer !== null) return;
    scheduleMusic(e);
    timer = setInterval(() => scheduleMusic(e), TICK_MS);
  }

  function stopMusic(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function playSfx(e: Engine, name: SfxName): void {
    const t = e.ctx.currentTime + 0.005;
    const out = e.sfxGain;
    switch (name) {
      case 'place': // soft tock: 660 -> 440 Hz in 40 ms plus a whisper of noise
        tone(e, { type: 'sine', f0: 660, f1: 440, fDur: 0.04, t, dur: 0.05, peak: 0.12, dest: out });
        noiseBurst(e, t, 0.03, 0.02);
        break;
      case 'erase': // soft downward sweep 500 -> 180 Hz
        tone(e, { type: 'triangle', f0: 500, f1: 180, t, dur: 0.09, peak: 0.15, dest: out });
        break;
      case 'deliver': { // pentatonic chime into reverb, throttled to 6/s
        const now = Date.now() / 1000;
        deliverTimes = deliverTimes.filter((x) => now - x < 1);
        if (deliverTimes.length >= 6) break;
        deliverTimes.push(now);
        const f = PENTA5[Math.floor(Math.random() * PENTA5.length)];
        tone(e, { type: 'sine', f0: f, t, dur: 0.6, peak: 0.14, dest: out, send: 0.6 });
        tone(e, { type: 'sine', f0: f * 2, t, dur: 0.6, peak: 0.035, dest: out, send: 0.4 });
        break;
      }
      case 'spawn': // two-note rising G4 -> D5
        tone(e, { type: 'triangle', f0: 392.0, t, dur: 0.25, peak: 0.12, dest: out });
        tone(e, { type: 'triangle', f0: D5, t: t + 0.09, dur: 0.3, peak: 0.12, dest: out });
        break;
      case 'upgrade': // ascending arpeggio C5 E5 G5 C6
        [C5, E5, G5, C6].forEach((f, i) =>
          tone(e, { type: 'sine', f0: f, t: t + i * 0.11, dur: 0.5, peak: 0.12, dest: out, send: 0.3 }));
        break;
      case 'milestone': { // bell-like chord with a slight inharmonic partial, 1.5 s
        for (const f of [C5, E5, G5]) {
          tone(e, { type: 'sine', f0: f, t, dur: 1.5, peak: 0.07, dest: out, send: 0.4 });
          tone(e, { type: 'sine', f0: f * 2.76, t, dur: 0.7, peak: 0.012, dest: out, send: 0.2 });
        }
        break;
      }
      case 'click': // very short quiet tick
        tone(e, { type: 'sine', f0: 1200, t, dur: 0.015, peak: 0.05, attack: 0.004, dest: out });
        break;
      case 'error': // muted low bonk 180 -> 120 Hz
        tone(e, { type: 'sine', f0: 180, f1: 120, t, dur: 0.12, peak: 0.1, attack: 0.006, dest: out });
        break;
    }
  }

  return {
    resume(): void {
      try {
        if (!eng) {
          eng = buildEngine(volume, musicOn);
          if (!eng) return;
        }
        if (eng.ctx.state === 'suspended') void eng.ctx.resume().catch(() => { /* ignore */ });
        if (musicOn) startMusic(eng);
      } catch {
        // audio unavailable: stay silent
      }
    },

    sfx(name: SfxName): void {
      try {
        if (!eng || eng.ctx.state === 'closed') return;
        playSfx(eng, name);
      } catch {
        // ignore
      }
    },

    setMusic(on: boolean): void {
      musicOn = !!on;
      const e = eng;
      if (!e) return;
      rampTo(e.musicGain.gain, musicOn ? MUSIC_LEVEL : 0, e.ctx, 1);
      if (musicOn) startMusic(e);
      else stopMusic();
    },

    setVolume(v: number): void {
      volume = clamp01(v);
      const e = eng;
      if (e) rampTo(e.master.gain, volume, e.ctx, 0.1);
    },

    setIntensity(x: number): void {
      intensity = clamp01(x);
    },
  };
}
