/* The sounds around the games, made on the spot: no files to load and nothing to license.
   A struck piece of wood or metal rings with several tones at once, each fading at its own speed. That is how every
   sound here is made, with a short knock in front and a small room around it. All of them share one scale, so two at
   once still sound like music, and no two taps are quite the same. */
const LOUD = 1.15, MOST = 48;                              // voices at once, so a phone keeps up
/* [how much higher than the note, how loud, how long] */
const WOOD = [[1, 1, 1], [3.93, 0.28, 0.3], [9.2, 0.07, 0.12]];
const BELL = [[1, 1, 1], [2.76, 0.34, 0.55], [5.4, 0.16, 0.3], [8.93, 0.06, 0.16]];
const KNOCK = [[1, 1, 1], [2.57, 0.5, 0.6], [4.6, 0.25, 0.35]];
/* D major without its half steps. */
const SCALE = { D4: 293.66, E4: 329.63, A4: 440, B4: 493.88, D5: 587.33, E5: 659.26, F5: 739.99, A5: 880, B5: 987.77, D6: 1174.66, E6: 1318.51, F6: 1479.98, A6: 1760 };

/* context: an AudioContext, or an OfflineAudioContext for the check of the sounds. */
export function createSounds(context) {
  const out = new GainNode(context, { gain: LOUD }), room = new ConvolverNode(context, { buffer: roomOf(context, 0.9) }), rate = context.sampleRate;
  out.connect(new DynamicsCompressorNode(context, { threshold: -12, ratio: 6, attack: 0.002, release: 0.16 })).connect(context.destination);
  room.connect(new GainNode(context, { gain: 0.5 })).connect(out);
  const hiss = context.createBuffer(1, rate / 2, rate), data = hiss.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  let voices = 0;
  const vary = (n, by) => n * 2 ** (((Math.random() * 2 - 1) * by) / 1200);
  function place(node, pan, wet) {
    const side = new StereoPannerNode(context, { pan });
    node.connect(side).connect(out);
    if (wet) side.connect(new GainNode(context, { gain: wet })).connect(room);
  }
  function fade(start, length, peak, attack) {
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(peak, start + attack);
    gain.gain.setTargetAtTime(0, start + attack, length / 5);
    return gain;
  }
  function strike(note, { body = WOOD, at = 0, length = 0.5, peak = 0.3, pan = 0, wet = 0.35, soft = 0.002 } = {}) {
    const start = context.currentTime + at, tone = vary(SCALE[note] ?? note, 7), bus = new GainNode(context);
    place(bus, pan, wet);
    for (const [up, loud, long] of body) {
      if (tone * up > rate * 0.45 || voices >= MOST) continue;
      const osc = new OscillatorNode(context, { frequency: tone * up });
      osc.connect(fade(start, length * long, peak * loud, soft)).connect(bus);
      voices += 1;
      osc.onended = () => { voices -= 1; };
      osc.start(start);
      osc.stop(start + length * long * 1.5 + 0.05);
    }
  }
  function click({ at = 0, length = 0.03, peak = 0.12, from = 2600, q = 0.9, pan = 0, wet = 0.1 } = {}) {
    const start = context.currentTime + at, source = new AudioBufferSourceNode(context, { buffer: hiss, loop: true });
    const gain = fade(start, length, peak, 0.001);
    source.connect(new BiquadFilterNode(context, { type: 'bandpass', frequency: vary(from, 120), Q: q })).connect(gain);
    place(gain, pan, wet);
    source.start(start, Math.random() * 0.4);
    source.stop(start + length * 1.5 + 0.03);
  }
  const run = (notes, step, how) => notes.forEach((note, i) => strike(note, { ...how, at: (how.at ?? 0) + i * step, pan: (i / Math.max(1, notes.length - 1) - 0.5) * 0.5 }));
  return {
    tap() { click({ peak: 0.3 }); strike(vary(520, 60), { body: KNOCK, length: 0.1, peak: 0.3, wet: 0.12 }); },
    /* Forward goes up, back goes down. */
    go() { click({ peak: 0.13, from: 2000 }); strike('D5', { length: 0.4, peak: 0.26 }); strike('A5', { at: 0.055, length: 0.5, peak: 0.2 }); },
    back() { click({ peak: 0.09, from: 1500 }); strike('A4', { length: 0.3, peak: 0.2 }); strike('E4', { at: 0.055, length: 0.36, peak: 0.18 }); },
    /* The friend has come: heard from across the room, and glad. */
    arrive() { run(['D5', 'A5', 'D6', 'F6'], 0.085, { body: BELL, length: 1.3, peak: 0.2, wet: 0.6 }); strike('D4', { length: 1.1, peak: 0.22, soft: 0.01 }); },
    points() { run(['D5', 'E5', 'F5', 'A5', 'B5'], 0.055, { length: 0.28, peak: 0.17 }); strike('D6', { at: 0.29, body: BELL, length: 0.9, peak: 0.2, wet: 0.5 }); },
    level() {
      run(['D4', 'A4', 'D5', 'F5'], 0.1, { length: 0.8, peak: 0.24 });
      run(['A5', 'D6', 'F6', 'A6'], 0.07, { at: 0.42, body: BELL, length: 1.5, peak: 0.16, wet: 0.6 });
      strike('D4', { at: 0.42, length: 1.4, peak: 0.26, soft: 0.01 });
      strike('A4', { at: 0.42, length: 1.4, peak: 0.2, soft: 0.01 });
    },
  };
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

let context = null, sounds = null;
/* Only after a tap: browsers keep a page silent before that. */
export function chime(name, isOn = true) {
  if (!isOn || typeof AudioContext === 'undefined' || !(navigator.userActivation?.hasBeenActive ?? true)) return;
  try {
    if (!context) { context = new AudioContext({ latencyHint: 'interactive' }); sounds = createSounds(context); }
    if (context.state === 'running') { sounds[name](); return; }
    // A call or another app stopped the sound. What is an old story by the time it comes back stays silent.
    const asked = Date.now();
    context.resume().then(() => { if (Date.now() - asked < 400) sounds[name](); }).catch(() => {});
  } catch (error) { console.info('No sound:', error.message); }
}
