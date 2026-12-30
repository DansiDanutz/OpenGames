// SPDX-License-Identifier: MIT
/* Sound effects, made on the spot: no files to load and nothing to license.
   A struck piece of wood or glass rings with several tones at once, each fading at its own speed; water is spray and
   rising bubbles; a hit is a crack, a push of air and falling pieces. A small room stands around all of it. The notes
   share one scale, so two sounds at once still fit, and no two are quite the same. */
const LOUD = 0.9, MOST = 64;                              // voices at once, so a phone keeps up
/* [how much higher than the note, how loud, how long] */
const WOOD = [[1, 1, 1], [3.93, 0.28, 0.3], [9.2, 0.07, 0.12]];
const GLASS = [[1, 1, 1], [2.76, 0.34, 0.55], [5.4, 0.16, 0.3], [8.93, 0.06, 0.16]];
const BLOCK = [[1, 1, 1], [2.57, 0.5, 0.6], [4.6, 0.25, 0.35]];
const WARM = [[1, 1, 1], [2, 0.35, 0.8], [3, 0.12, 0.6]];
/* D major without its half steps. */
const SCALE = { A2: 110, D3: 146.83, A3: 220, B3: 246.94, D4: 293.66, E4: 329.63, F4: 369.99, A4: 440, B4: 493.88, D5: 587.33, E5: 659.26, F5: 739.99, A5: 880, B5: 987.77, D6: 1174.66, E6: 1318.51, F6: 1479.98, A6: 1760, B6: 1975.53, D7: 2349.32, F7: 2959.96 };
/* How loud each one is next to the others: a move you make twenty times stays quieter than a win. */
const LEVEL = { lift: 0.6, right: 0.7, remove: 0.6, gem: 0.7, no: 0.5, turn: 0.6, fire: 1.4, splash: 0.85, hit: 0.75, down: 0.65, begin: 0.65, win: 0.75, lose: 0.65 };
const between = (low, high) => low + Math.random() * (high - low);

/* context: an AudioContext, or an OfflineAudioContext to look at the sounds. */
export function createSounds(context) {
  const rate = context.sampleRate, out = new GainNode(context, { gain: LOUD }), room = new ConvolverNode(context, { buffer: roomOf(context, 1.1) });
  out.connect(new DynamicsCompressorNode(context, { threshold: -12, ratio: 6, attack: 0.002, release: 0.16 })).connect(context.destination);
  room.connect(new GainNode(context, { gain: 0.5 })).connect(out);
  const hiss = context.createBuffer(1, rate, rate), data = hiss.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  let voices = 0, level = 1;
  const vary = (n, cents) => n * 2 ** (between(-cents, cents) / 1200);

  /* Starts a source, lets it rise and fade, and puts it at its place in the room. */
  function sound(source, { at = 0, length, peak, pan = 0, wet = 0.3, rise = 0.002, through = null, offset }) {
    if (voices >= MOST) return;
    const start = context.currentTime + at, gain = new GainNode(context, { gain: 0 }), side = new StereoPannerNode(context, { pan: Math.max(-1, Math.min(1, pan)) });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(peak * level, start + rise);
    gain.gain.setTargetAtTime(0, start + rise, length / 5);
    (through ? source.connect(through) : source).connect(gain).connect(side).connect(out);
    if (wet) side.connect(new GainNode(context, { gain: wet })).connect(room);
    voices += 1;
    source.onended = () => { voices -= 1; };
    if (offset === undefined) source.start(start); else source.start(start, offset);
    source.stop(start + rise + length * 1.4 + 0.03);
  }
  /* A bar, a glass or a block that is struck. */
  function strike(note, { body = WOOD, length = 0.5, peak = 0.3, ...how } = {}) {
    const tone = vary(SCALE[note] ?? note, 7);
    for (const [up, loud, long] of body) if (tone * up < rate * 0.45) sound(new OscillatorNode(context, { frequency: tone * up }), { ...how, length: length * long, peak: peak * loud });
  }
  /* A tone that moves: a push of air goes down, a bubble goes up. */
  function slide(from, to, { at = 0, length = 0.2, ...how }) {
    const osc = new OscillatorNode(context, { frequency: from }), start = context.currentTime + at;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + length);
    sound(osc, { ...how, at, length });
  }
  /* Everything without a tone: a click, a brush, spray, smoke. */
  function air({ from, to = from, q = 0.8, type = 'bandpass', at = 0, length = 0.05, ...how }) {
    const filter = new BiquadFilterNode(context, { type, frequency: from, Q: q }), start = context.currentTime + at;
    filter.frequency.setValueAtTime(vary(from, 120), start);
    filter.frequency.exponentialRampToValueAtTime(to, start + length);
    sound(new AudioBufferSourceNode(context, { buffer: hiss, loop: true }), { ...how, at, length, through: filter, offset: Math.random() * 0.9 });
  }
  const run = (notes, step, { at = 0, ...how }) => notes.forEach((note, i) => strike(note, { ...how, at: at + i * step, pan: (i / Math.max(1, notes.length - 1) - 0.5) * 0.6 }));
  function bubbles(count, { at, over, pan, peak, low = 380, high = 1300 }) {
    for (let i = 0; i < count; i++) { const from = between(low, high); slide(from, from * between(1.3, 1.9), { at: at + over * Math.random() ** 1.5, length: between(0.05, 0.13), peak: peak * between(0.4, 1), pan: pan + between(-0.25, 0.25), wet: 0.5 }); }
  }
  function pieces(count, { at, over, pan, peak }) {
    for (let i = 0; i < count; i++) strike(between(260, 900), { body: BLOCK, at: at + between(0.3, 1) * over, length: between(0.05, 0.12), peak: peak * between(0.3, 1), pan: pan + between(-0.4, 0.4), wet: 0.5 });
  }

  const all = {
    tick() { air({ from: 3200, length: 0.018, peak: 0.16, wet: 0.05 }); strike(vary(880, 50), { body: BLOCK, length: 0.06, peak: 0.13, wet: 0.08 }); },
    lift(pan) { air({ from: 1400, to: 3400, length: 0.09, peak: 0.12, rise: 0.02, pan }); strike('A4', { length: 0.18, peak: 0.16, pan }); strike('D5', { at: 0.045, length: 0.22, peak: 0.14, pan }); },
    /* Wood on wood, with the little second touch of a real piece. */
    place(pan) {
      air({ from: 2300, length: 0.02, peak: 0.4, pan, wet: 0.2 });
      strike(vary(215, 90), { body: BLOCK, length: 0.17, peak: 0.42, pan, wet: 0.3 });
      slide(150, 75, { length: 0.12, peak: 0.36, pan, wet: 0.1 });
      strike(vary(330, 90), { body: BLOCK, at: between(0.05, 0.07), length: 0.07, peak: 0.1, pan, wet: 0.3 });
    },
    right(pan) { strike('D5', { length: 0.45, peak: 0.26, pan }); strike('A5', { at: 0.065, length: 0.6, peak: 0.24, pan }); strike('D6', { at: 0.13, body: GLASS, length: 0.9, peak: 0.1, pan, wet: 0.6 }); },
    remove(pan) { air({ from: 3600, to: 900, length: 0.12, peak: 0.16, rise: 0.012, pan }); strike('A4', { length: 0.14, peak: 0.18, pan }); strike('D4', { at: 0.05, length: 0.2, peak: 0.2, pan }); },
    gem(pan) {
      air({ from: 8200, length: 0.03, peak: 0.1, pan, wet: 0.5 });
      ['D6', 'F6', 'A6', 'D7'].forEach((note, i) => strike(note, { body: GLASS, at: i * 0.045 + between(0, 0.012), length: 1.1, peak: 0.13, pan: pan + (i - 1.5) * 0.12, wet: 0.7 }));
      strike('F7', { body: GLASS, at: 0.24, length: 0.7, peak: 0.035, pan, wet: 0.9 });
    },
    /* A dull double knock: heard as "not here", without a scolding buzzer. */
    no() { for (const at of [0, 0.1]) { strike(at ? 139 : 156, { body: BLOCK, at, length: 0.13, peak: 0.34, wet: 0.12 }); air({ from: 500, at, length: 0.03, peak: 0.3, wet: 0.05 }); } },
    turn() { strike('A4', { length: 0.45, peak: 0.22, pan: -0.15 }); strike('D5', { at: 0.09, length: 0.7, peak: 0.24, pan: 0.15, wet: 0.5 }); strike('D6', { at: 0.09, body: GLASS, length: 0.8, peak: 0.05, wet: 0.7 }); },
    fire(pan) {
      air({ from: 2600, length: 0.03, peak: 0.6, pan, wet: 0.4 });
      slide(190, 48, { length: 0.24, peak: 0.6, pan, wet: 0.3 });
      air({ type: 'lowpass', from: 4200, to: 260, length: 0.3, peak: 0.42, pan, wet: 0.5 });
      air({ from: 900, to: 3000, q: 1.6, at: 0.05, length: 0.3, peak: 0.12, rise: 0.08, pan, wet: 0.6 });
    },
    splash(pan) {
      const at = 0.12;
      slide(210, 85, { at, length: 0.13, peak: 0.4, pan, wet: 0.3 });
      air({ type: 'lowpass', from: 2600, to: 500, at, length: 0.16, peak: 0.42, rise: 0.006, pan, wet: 0.4 });
      air({ from: 2400, to: 5200, q: 0.6, at: at + 0.03, length: 0.6, peak: 0.24, rise: 0.07, pan, wet: 0.6 });
      bubbles(9, { at: at + 0.1, over: 0.6, pan, peak: 0.17 });
    },
    hit(pan) {
      const at = 0.1;
      air({ from: 3000, at, length: 0.03, peak: 0.8, pan, wet: 0.4 });
      slide(170, 36, { at, length: 0.45, peak: 0.85, pan, wet: 0.3 });
      air({ type: 'lowpass', from: 3800, to: 110, at, length: 0.6, peak: 0.6, pan, wet: 0.6 });
      pieces(7, { at: at + 0.08, over: 0.5, pan, peak: 0.16 });
    },
    down(pan) {
      const at = 0.1;
      for (const later of [0, 0.19]) {
        air({ from: 2600, at: at + later, length: 0.04, peak: 0.8, pan, wet: 0.4 });
        slide(later ? 140 : 180, 30, { at: at + later, length: 0.7, peak: 0.8, pan, wet: 0.4 });
      }
      air({ type: 'lowpass', from: 4200, to: 70, at, length: 1.5, peak: 0.75, pan, wet: 0.7 });
      slide(310, 95, { at: at + 0.35, length: 0.9, peak: 0.1, rise: 0.1, pan, wet: 0.7 });
      pieces(12, { at: at + 0.1, over: 0.9, pan, peak: 0.18 });
      bubbles(14, { at: at + 0.8, over: 0.9, pan, peak: 0.16, low: 220, high: 800 });
    },
    begin() { run(['D4', 'A4', 'D5'], 0.09, { length: 0.7, peak: 0.27, wet: 0.45 }); strike('F5', { at: 0.27, length: 0.9, peak: 0.24, wet: 0.5 }); strike('A5', { at: 0.27, body: GLASS, length: 1.1, peak: 0.08, wet: 0.7 }); strike('D3', { body: WARM, at: 0.27, length: 1, peak: 0.2, rise: 0.02 }); },
    win() {
      run(['D4', 'F4', 'A4', 'D5'], 0.095, { length: 0.6, peak: 0.27, wet: 0.4 });
      strike('B4', { at: 0.4, length: 0.5, peak: 0.24 }); strike('E5', { at: 0.4, length: 0.5, peak: 0.24 });
      for (const [note, peak] of [['D3', 0.28], ['A3', 0.18], ['D4', 0.16], ['F4', 0.14]]) strike(note, { body: WARM, at: 0.62, length: 2.2, peak, rise: 0.015, wet: 0.5 });
      for (const note of ['F5', 'A5']) strike(note, { at: 0.62, length: 1, peak: 0.26, wet: 0.5 });
      run(['D6', 'F6', 'A6', 'B6', 'D7'], 0.075, { body: GLASS, at: 0.68, length: 1.5, peak: 0.11, wet: 0.8 });
      air({ from: 6500, to: 9000, at: 0.62, length: 1.1, peak: 0.05, rise: 0.02, wet: 0.8 });
    },
    /* Soft and short: the next game is one tap away. */
    lose() {
      run(['A4', 'F4', 'E4'], 0.17, { length: 0.6, peak: 0.24, wet: 0.45 });
      strike('B3', { at: 0.54, length: 1.1, peak: 0.26, wet: 0.5 });
      for (const note of ['A2', 'D3']) strike(note, { body: WARM, at: 0.54, length: 1.3, peak: 0.16, rise: 0.03, wet: 0.5 });
    },
  };
  return Object.fromEntries(Object.entries(all).map(([name, make]) => [name, (pan = 0) => { level = LEVEL[name] ?? 1; make(pan); }]));
}
/* A small room: many soft echoes that get darker and quieter. */
function roomOf(context, seconds) {
  const length = Math.round(context.sampleRate * seconds), buffer = context.createBuffer(2, length, context.sampleRate), late = Math.round(context.sampleRate * 0.012);
  for (const side of [0, 1]) {
    const data = buffer.getChannelData(side);
    for (let i = late, last = 0; i < length; i++) {
      const age = i / length, dull = 0.25 + age * 0.6;
      last = last * dull + (Math.random() * 2 - 1) * (1 - dull);
      data[i] = last * (1 - age) ** 4;
    }
  }
  return buffer;
}

let isOn = true, context = null, sounds = null;
export function setSound(on) {
  isOn = on;
  if (context) (on ? context.resume() : context.suspend()).catch(() => {});
}
/* pan: where on the board it happened, -1 (left) to 1 (right). */
export function play(name, pan = 0) {
  if (!isOn || typeof AudioContext === 'undefined') return;
  try {
    if (!context) { context = new AudioContext({ latencyHint: 'interactive' }); sounds = createSounds(context); }
    if (!Object.hasOwn(sounds, name)) return;
    const side = Math.max(-1, Math.min(1, pan));
    if (context.state === 'running') { sounds[name](side); return; }
    // Silent before the first tap. What is an old story by the time the sound comes stays silent.
    const asked = Date.now();
    context.resume().then(() => { if (isOn && Date.now() - asked < 400) sounds[name](side); }).catch(() => {});
  } catch (error) { console.info('No sound:', error.message); }
}
