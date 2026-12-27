import { createRandom } from '../shared/sim.js';

const TEMPO = 116;
const STEP_TIME = 60 / TEMPO / 4;
const LOOKAHEAD = 0.18;
const midi = (note) => 440 * 2 ** ((note - 69) / 12);
// Root, then scale tones (E dorian) used by the generated tune
const CHORDS = [[40, [64, 67, 71, 74]], [45, [64, 69, 73, 76]], [43, [62, 67, 71, 74]], [47, [66, 69, 71, 74]]];
const MOTIF_RHYTHMS = [[0, 3, 6, 8, 11, 14], [0, 2, 6, 10, 12], [0, 3, 4, 8, 12, 14], [0, 6, 8, 14]];

/** All sound is synthesised live: no samples, nothing to download. */
export class Audio {
  constructor() {
    this.context = null;
    this.isMuted = localStorage.getItem('og-live-mute') === '1';
    this.intensity = 0;
    this.step = 0;
  }

  /** Must run inside a tap or key press, as browsers require. */
  unlock() {
    if (this.context) {
      this.context.resume();
      return;
    }
    // iPhone: play like a game, even with the ring switch on silent.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = this.isMuted ? 0 : 0.8;
    const limiter = new DynamicsCompressorNode(context, { threshold: -14, ratio: 8, attack: 0.002, release: 0.18 });
    this.master.connect(limiter).connect(context.destination);
    this.reverb = new ConvolverNode(context, { buffer: this.roomImpulse(1.7) });
    this.reverb.connect(new GainNode(context, { gain: 0.32 })).connect(this.master);
    this.music = new GainNode(context, { gain: 0.3 });
    this.music.connect(this.master);
    this.music.connect(this.reverb);
    this.noise = this.noiseBuffer(1.5);
    this.composeTune(20261227);
    this.nextNote = context.currentTime + 0.1;
    setInterval(() => this.schedule(), 50);
  }

  /** Calls and app switches pause audio on phones; the next touch brings it back. */
  wake() {
    if (this.context && this.context.state !== 'running') this.context.resume().catch((error) => console.info('Sunet oprit:', error.message));
  }

  setMuted(isMuted) {
    this.isMuted = isMuted;
    localStorage.setItem('og-live-mute', isMuted ? '1' : '0');
    if (this.context) this.master.gain.setTargetAtTime(isMuted ? 0 : 0.8, this.context.currentTime, 0.02);
  }

  noiseBuffer(seconds) {
    const buffer = this.context.createBuffer(1, this.context.sampleRate * seconds, this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  roomImpulse(seconds) {
    const length = this.context.sampleRate * seconds;
    const buffer = this.context.createBuffer(2, length, this.context.sampleRate);
    for (const channel of [0, 1]) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
    }
    return buffer;
  }

  /** One enveloped voice routed to a target bus. */
  tone({ type = 'sine', from, to = from, at = 0, length = 0.2, gain = 0.3, attack = 0.004, pan = 0, bus, wet = 0 }) {
    const { context } = this;
    const start = Math.max(context.currentTime, at || context.currentTime);
    const oscillator = new OscillatorNode(context, { type, frequency: from });
    if (to !== from) oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + length);
    this.play(oscillator, { start, length, gain, attack, pan, bus, wet });
  }

  hiss({ filter = 'lowpass', from, to = from, q = 0.8, at = 0, length = 0.2, gain = 0.3, attack = 0.002, pan = 0, bus, wet = 0 }) {
    const { context } = this;
    const start = Math.max(context.currentTime, at || context.currentTime);
    const source = new AudioBufferSourceNode(context, { buffer: this.noise, loop: true, loopStart: Math.random() });
    const shape = new BiquadFilterNode(context, { type: filter, frequency: from, Q: q });
    if (to !== from) shape.frequency.exponentialRampToValueAtTime(Math.max(30, to), start + length);
    source.connect(shape);
    this.play(source, { start, length, gain, attack, pan, bus, wet, output: shape });
  }

  play(source, { start, length, gain, attack, pan, bus = this.master, wet, output = source }) {
    const envelope = new GainNode(this.context, { gain: 0 });
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(gain, start + attack);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
    const panner = new StereoPannerNode(this.context, { pan });
    output.connect(envelope).connect(panner).connect(bus);
    if (wet) panner.connect(new GainNode(this.context, { gain: wet })).connect(this.reverb);
    source.start(start);
    source.stop(start + length + 0.05);
  }

  /** pan is -1..1 across the arena, power 0..1 grows with blast range. */
  effect(name, { pan = 0, power = 0.4 } = {}) {
    if (!this.context || this.isMuted) return;
    const now = this.context.currentTime;
    const p = Math.max(-0.8, Math.min(0.8, pan));
    const sounds = {
      place: () => {
        this.tone({ type: 'triangle', from: 260, to: 120, length: 0.1, gain: 0.35, pan: p });
        this.hiss({ filter: 'highpass', from: 4200, length: 0.3, gain: 0.07, pan: p });
      },
      boom: () => {
        this.tone({ from: 150 - power * 40, to: 32, length: 0.5 + power * 0.3, gain: 0.85, pan: p, wet: 0.3 });
        this.tone({ type: 'square', from: 720, to: 90, length: 0.07, gain: 0.2, pan: p });
        this.hiss({ from: 5200, to: 160, length: 0.42 + power * 0.35, gain: 0.6, pan: p, wet: 0.6 });
        for (let i = 0; i < 6; i++) this.hiss({ filter: 'bandpass', from: 1800 + Math.random() * 3500, q: 6, at: now + 0.12 + Math.random() * 0.45, length: 0.03, gain: 0.3, pan: p });
      },
      crate: () => { for (let i = 0; i < 3; i++) this.hiss({ filter: 'bandpass', from: 500 + Math.random() * 900, q: 4, at: now + i * 0.035, length: 0.07, gain: 0.42, pan: p }); },
      pick: () => [76, 81, 85, 88].forEach((n, i) => this.tone({ type: 'triangle', from: midi(n), at: now + i * 0.055, length: 0.24, gain: 0.2, pan: p, wet: 0.4 })),
      kick: () => { this.tone({ from: 210, to: 70, length: 0.12, gain: 0.5, pan: p }); this.hiss({ filter: 'bandpass', from: 900, to: 2600, length: 0.25, gain: 0.16, pan: p }); },
      hat: () => { this.tone({ from: midi(88), to: midi(76), length: 0.4, gain: 0.25, wet: 0.6 }); this.hiss({ from: 900, length: 0.12, gain: 0.3 }); },
      out: () => { [69, 65, 60, 53].forEach((n, i) => this.tone({ type: 'sawtooth', from: midi(n), to: midi(n - 2), at: now + i * 0.09, length: 0.2, gain: 0.13, pan: p, wet: 0.4 })); },
      frost: () => { this.hiss({ filter: 'bandpass', from: 300, to: 1500, q: 2, length: 2.2, gain: 0.4, attack: 0.9, wet: 0.7 }); [52, 58].forEach((n) => this.tone({ type: 'triangle', from: midi(n), length: 1.6, gain: 0.2, attack: 0.1, wet: 0.6 })); },
      count: () => this.tone({ type: 'triangle', from: midi(69), length: 0.18, gain: 0.35, wet: 0.3 }),
      go: () => [69, 76, 81].forEach((n) => this.tone({ type: 'triangle', from: midi(n), length: 0.6, gain: 0.24, wet: 0.5 })),
      win: () => [64, 68, 71, 76, 80, 83, 88].forEach((n, i) => this.tone({ type: 'triangle', from: midi(n), at: now + i * 0.09, length: 0.6, gain: 0.24, wet: 0.6 })),
      lose: () => [67, 64, 59].forEach((n, i) => this.tone({ type: 'triangle', from: midi(n), at: now + i * 0.2, length: 0.5, gain: 0.22, wet: 0.5 })),
      step: () => this.hiss({ filter: 'bandpass', from: 1500 + Math.random() * 700, q: 1.5, length: 0.05, gain: 0.05, pan: p }),
      tap: () => this.tone({ type: 'triangle', from: 620, to: 880, length: 0.07, gain: 0.18 }),
    };
    sounds[name]?.();
  }

  /** Original tune: a seeded walk over four chords, phrased A A' B A. */
  composeTune(seed) {
    const random = createRandom(seed);
    const phrase = () => CHORDS.map(([, tones]) => {
      let position = Math.floor(random() * tones.length);
      return MOTIF_RHYTHMS[Math.floor(random() * MOTIF_RHYTHMS.length)].map((slot) => {
        position = Math.min(tones.length - 1, Math.max(0, position + Math.floor(random() * 3) - 1));
        return { slot, note: tones[position] + 12 };
      });
    });
    const a = phrase();
    const b = phrase();
    this.tune = [...a, ...a.slice(0, 3), b[3], ...b, ...a];
  }

  schedule() {
    const { context } = this;
    if (context.state !== 'running') return;
    if (this.nextNote < context.currentTime - 0.3) this.nextNote = context.currentTime;
    while (this.nextNote < context.currentTime + LOOKAHEAD) {
      this.playStep(this.nextNote);
      this.nextNote += STEP_TIME * (this.intensity > 1 ? 0.88 : 1);
      this.step += 1;
    }
  }

  /** intensity 0 lobby, 1 round, 2 blizzard. */
  playStep(at) {
    const bar = Math.floor(this.step / 16) % this.tune.length;
    const slot = this.step % 16;
    const [root, tones] = CHORDS[bar % CHORDS.length];
    const bus = this.music;
    for (const { note } of this.tune[bar].filter((n) => n.slot === slot)) {
      this.tone({ from: midi(note), at, length: 0.7, gain: 0.32, bus });
      this.tone({ from: midi(note) * 3.01, at, length: 0.16, gain: 0.09, bus });
    }
    if (slot % 8 === 0) for (const n of tones.slice(0, 3)) this.tone({ type: 'triangle', from: midi(n - 12), at, length: 1.1, gain: 0.07, attack: 0.03, bus });
    if (slot % 4 === 2) this.hiss({ filter: 'highpass', from: 7500, at, length: 0.07, gain: 0.16, bus });
    if (this.intensity < 1) return;
    if ([0, 3, 6, 8, 11, 14].includes(slot)) this.tone({ type: 'triangle', from: midi(root + (slot === 6 || slot === 14 ? 7 : 0)), at, length: 0.24, gain: 0.55, bus });
    if (slot % 8 === 0) this.tone({ from: 130, to: 42, at, length: 0.18, gain: 0.8, bus });
    if (slot % 8 === 4) this.hiss({ filter: 'bandpass', from: 1900, at, length: 0.12, gain: 0.35, bus });
    if (this.intensity > 1 && slot % 2 === 0) this.tone({ type: 'sawtooth', from: midi(root + 12), at, length: 0.07, gain: 0.14, bus });
  }
}
