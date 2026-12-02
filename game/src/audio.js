// audio.js — all sound is synthesised live with WebAudio: no audio files,
// no network. Engine hum follows speed, skid noise follows drift, and the
// countdown + finish get short beeps and a jingle. Everything is created
// lazily on the first user gesture so staged screenshots stay silent.

let ctx = null;
let engineOsc = null;
let engineGain = null;
let skidSrc = null;
let skidGain = null;
let muted = false;

export function ensureAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    // Engine: two detuned sawtooths through a low-pass filter.
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 60;
    const engineOsc2 = ctx.createOscillator();
    engineOsc2.type = 'sawtooth';
    engineOsc2.frequency.value = 90;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOsc.connect(filter);
    engineOsc2.connect(filter);
    filter.connect(engineGain);
    engineGain.connect(ctx.destination);
    engineOsc.start();
    engineOsc2.start();
    engineOsc._twin = engineOsc2;
    // Skid: looped white noise through a band-pass filter.
    const len = ctx.sampleRate * 1;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    skidSrc = ctx.createBufferSource();
    skidSrc.buffer = buf;
    skidSrc.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 1.2;
    skidGain = ctx.createGain();
    skidGain.gain.value = 0;
    skidSrc.connect(bp);
    bp.connect(skidGain);
    skidGain.connect(ctx.destination);
    skidSrc.start();
  } catch {
    ctx = null;
  }
}

export function setMuted(m) {
  muted = m;
  if (engineGain) engineGain.gain.value = 0;
  if (skidGain) skidGain.gain.value = 0;
}

// Called every frame while racing: speed in px/s, drifting bool.
export function updateEngine(speed, drifting, racing) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const target = racing ? 0.05 + Math.min(0.11, Math.abs(speed) / 340 * 0.11) : 0;
  engineGain.gain.setTargetAtTime(target, t, 0.08);
  const freq = 55 + Math.abs(speed) * 0.42;
  engineOsc.frequency.setTargetAtTime(freq, t, 0.06);
  engineOsc._twin.frequency.setTargetAtTime(freq * 1.5, t, 0.06);
  skidGain.gain.setTargetAtTime(drifting && racing ? 0.06 : 0, t, 0.05);
}

function beep(freq, dur, when = 0, vol = 0.16) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  o.type = 'square';
  o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g);
  g.connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function beepCount(step) {
  // step 0,1,2 = "3","2","1"; step 3 = "GO".
  if (step < 3) beep(440, 0.12);
  else beep(880, 0.35, 0, 0.2);
}

export function beepLap() {
  beep(660, 0.1);
  beep(990, 0.14, 0.1);
}

export function jingleFinish(win) {
  if (!ctx || muted) return;
  const notes = win ? [523, 659, 784, 1047] : [392, 330, 262];
  notes.forEach((f, i) => beep(f, 0.22, i * 0.16, 0.18));
}
