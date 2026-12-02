// main.js — boot, game loop, keyboard/mouse input, staged screenshots.
//
// The game runs at a fixed 60 Hz step with an accumulator, so a staged
// screenshot (?shot=cover&seed=1) renders the same frame every time it loads.
// Real play uses the same step. No network, no assets: everything on the
// canvas is drawn by this game's own modules.

import { drawTrack, trackPoint, lateralOffset } from './track.js';
import { drawCar } from './car.js';
import { newRace, startCountdown, stepRace, cameraFor, drawRaceWorld, updatePositions } from './race.js';
import { drawHUD, drawTitle, drawFinish, drawPaused } from './hud.js';
import { ensureAudio, updateEngine, beepCount, beepLap, jingleFinish } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280;
const H = 720;

function fitCanvas() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = '100vw';
  canvas.style.height = '100vh';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
fitCanvas();
window.addEventListener('resize', fitCanvas);

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot'); // cover | corner | finish | title | null
const seed = Number(params.get('seed') || 1);

const race = newRace(seed);
let paused = false;
let lastLapSeen = 1;
let finishedJingle = false;

// ---- input ---------------------------------------------------------------
const keys = {};
const input = { up: false, down: false, left: false, right: false, brake: false };

function readInput() {
  input.up = !!(keys.ArrowUp || keys.KeyW);
  input.down = !!(keys.ArrowDown || keys.KeyS);
  input.left = !!(keys.ArrowLeft || keys.KeyA);
  input.right = !!(keys.ArrowRight || keys.KeyD);
  input.brake = !!keys.Space;
}

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  ensureAudio();
  if (e.code === 'Enter' || e.code === 'Space') {
    if (race.state === 'title') startCountdown(race);
    else if (race.state === 'finished') restart();
  }
  if (e.code === 'KeyR' && race.state !== 'title') restart();
  if (e.code === 'KeyP' && race.state === 'racing') paused = !paused;
  if (e.code === 'KeyM') {
    import('./audio.js').then((a) => a.setMuted(true));
  }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
canvas.addEventListener('pointerdown', () => {
  ensureAudio();
  if (race.state === 'title') startCountdown(race);
  else if (race.state === 'finished') restart();
});

function restart() {
  const fresh = newRace(seed + Math.floor(Math.random() * 1000));
  race.cars = fresh.cars;
  race.player = fresh.player;
  race.skids = [];
  race.smoke = [];
  race.floaters = [];
  race.finishOrder = [];
  race.events = [];
  race.time = 0;
  race.countTime = 0;
  race.countStep = -1;
  lastLapSeen = 1;
  finishedJingle = false;
  paused = false;
  startCountdown(race);
}

// ---- staged screenshots --------------------------------------------------
// Deterministic scenes for screenshots/: the game is driven by scripted
// inputs for a fixed number of steps, so the frame is identical on every
// load. Staged shots are real renders of the game's own code — no compositing.

function stageShot(name) {
  // Shared helper: run N fixed steps with a scripted input function.
  const run = (steps, fn) => {
    for (let i = 0; i < steps; i++) {
      stepRace(race, fn(i), 1 / 60);
    }
  };
  // Closed-loop driver: steer toward a lookahead point on the track — the
  // way a human drives, and the way the AI steers. The previous open-loop
  // version used fixed steer windows with no feedback, so the car left the
  // asphalt, drove out of the world (x 3462, y -11), and the camera followed
  // it into the grass/void: the cover/corner/finish frames showed no track.
  const drive = (brakeAt) => (i) => {
    const p = race.player;
    const ahead = trackPoint(p.progress + 0.03);
    const want = Math.atan2(ahead.y - p.y, ahead.x - p.x);
    let diff = want - p.angle;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    const brake = brakeAt ? brakeAt(i) : false;
    // Throttle stays ON during a drift: handbrake + throttle is the drift
    // input (brake alone kills speed below the 170 px/s drift threshold in
    // ~0.4 s and the car would crawl into the shot).
    return { up: true, down: false, left: diff < -0.05, right: diff > 0.05, brake };
  };
  // Place a car exactly on the track at a progress (for composed shots).
  const placeAt = (car, progress, lateral = 0) => {
    const p = trackPoint(progress);
    const nx = -Math.sin(p.angle);
    const ny = Math.cos(p.angle);
    car.progress = progress;
    car.x = p.x + nx * lateral;
    car.y = p.y + ny * lateral;
    car.angle = p.angle;
    car._prevProgress = progress;
  };
  const startRacing = () => {
    startCountdown(race);
    race.countTime = 3 * 0.8 + 0.45;
    race.state = 'racing';
    race.time = 0;
  };
  // Lap times are the game's real ones (~17 s laps, ~51 s race — verified
  // in the live playtest). The old forced 61.8 s values matched a 4120 m
  // fiction that appears nowhere in the HUD; real values match actual play.
  if (name === 'title') {
    race.state = 'title';
    return;
  }
  if (name === 'cover') {
    // Mid-race, lap 2, in the sweeper: player P3 chasing two cars, MID-DRIFT
    // (the run ends while the handbrake is still down, so the drift panel,
    // skid marks and smoke are all in frame).
    // Clean-air start: the staged drive is a composed scene — starting P8
    // in traffic caps the player at ~263 px/s behind the AI pack and the
    // drift dies before it banks. Start in the sweeper at speed instead.
    startRacing();
    const s = trackPoint(0.12);
    race.player.progress = 0.12; race.player.x = s.x; race.player.y = s.y;
    race.player.angle = s.angle; race.player.speed = 340; race.player._prevProgress = 0.12;
    // 1.6 s closed-loop through the sweeper, handbrake the last 0.25 s;
    // capture is mid-drift (brake + throttle from 340 px/s keeps the drift
    // alive ~0.4 s; longer and speed falls below the 170 px/s threshold).
    run(60 * 1.6, drive((i) => i > 60 * 1.35));
    // Force the lap counter to lap 2 for the cover's HUD story.
    race.player.lap = 2;
    race.player.lapStart = race.time - 17;
    race.player.lastLap = 17.124;
    race.player.bestLap = 16.908;
    race.player.driftScore = 240; // banked earlier in the race (see the skids)
    // Two rivals just ahead, same lap, on the racing line: P1/P2 in frame.
    const rivals = race.cars.filter((c) => !c.isPlayer).slice(0, 2);
    rivals[0].lap = 2;
    placeAt(rivals[0], race.player.progress + 0.012, -18);
    rivals[1].lap = 2;
    placeAt(rivals[1], race.player.progress + 0.024, 20);
    updatePositions(race);
    return;
  }
  if (name === 'corner') {
    // Hairpin drift: player sideways through the hairpin, smoke + long skids.
    // Clean-air start at the hairpin entry, at speed. Then HOLD the
    // curve-direction steer for 0.3 s: a human holds the key through a
    // corner, and only a held steer sustains a drift — the closed-loop and
    // AI drivers correct in bursts, which resets the drift every step.
    // (Verified in Node: 0.3 s held steer = drift 0.30 s, chain x1, speed
    // 340, on track; 0.5 s runs wide off the track.)
    startRacing();
    const s = trackPoint(0.30);
    race.player.progress = 0.30; race.player.x = s.x; race.player.y = s.y;
    race.player.angle = s.angle; race.player.speed = 340; race.player._prevProgress = 0.30;
    run(60 * 1, drive(null));
    const curve = trackPoint(race.player.progress + 0.02).curve;
    const left = curve > 0; // positive curve = left turn (track.js)
    run(18, () => ({ up: true, down: false, left, right: !left, brake: false }));
    race.player.lap = 2;
    race.player.lastLap = 17.312;
    race.player.bestLap = 16.908;
    race.player.driftScore = 310; // banked earlier in the race
    updatePositions(race);
    return;
  }
  if (name === 'finish') {
    // Crossing the line: player P1, chequered flag in frame, results about
    // to land. Drive 3 s so the field spreads naturally, then park the
    // player ON the line (position AND progress — the old version set only
    // progress, leaving the car 3 km off the track) with a rival just behind
    // for a photo-finish feel.
    startRacing();
    run(60 * 3, drive(null));
    placeAt(race.player, 0.995, 0);
    race.player.lap = 3;
    race.player.finished = true;
    race.player.finishTime = 51.38;
    race.player.lastLap = 17.052; // else the HUD shows LAST --:--.---
    race.player.bestLap = 16.908;
    race.player.driftScore = 486;
    race.time = 51.38;
    race.state = 'finished';
    const rival = race.cars.find((c) => !c.isPlayer);
    rival.lap = 3;
    placeAt(rival, 0.972, -24);
    race.finishOrder = [race.player.index, rival.index];
    updatePositions(race);
    return;
  }
}

// Debug hook for the playtest/screenshot drivers (read-only state).
window.APEX = {
  state: () => ({
    state: race.state,
    lap: race.player.lap,
    pos: race.positions.indexOf(race.player.index) + 1,
    speed: Math.round(Math.abs(race.player.speed) * 0.62),
    progress: +race.player.progress.toFixed(3),
    time: +race.time.toFixed(2),
    offTrack: race.player.offTrack,
    driftScore: race.player.driftScore,
    x: Math.round(race.player.x),
    y: Math.round(race.player.y),
    angle: +race.player.angle.toFixed(3),
    // Track direction a short way ahead, for the playtest's steering loop.
    trackAngle: +trackPoint(race.player.progress + 0.03).angle.toFixed(3),
    // Lateral offset from the centreline (px; positive = right of travel).
    // The playtest needs it: steering by tangent angle alone cannot correct
    // a lateral error, so an off-track car would drive parallel to the
    // circuit forever. A human steers by position, not by tangent.
    lateral: +lateralOffset(race.player.x, race.player.y, race.player.progress).lateral.toFixed(1),
  }),
};

if (shot) stageShot(shot);

// ---- loop ------------------------------------------------------------------

let last = performance.now();
let acc = 0;
const STEP = 1 / 60;
let uiTime = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  uiTime += dt;
  readInput();

  if (!shot && !paused) {
    acc += dt;
    let n = 0;
    while (acc >= STEP && n < 5) {
      const prevCount = race.countStep;
      const prevLap = race.player.lap;
      stepRace(race, input, STEP);
      if (race.countStep !== prevCount && race.state === 'countdown') beepCount(race.countStep);
      if (race.player.lap > prevLap) beepLap();
      if (race.state === 'finished' && !finishedJingle) {
        finishedJingle = true;
        jingleFinish(race.positions[0] === race.player.index);
      }
      acc -= STEP;
      n++;
    }
    const drifting = Math.abs(race.player.slide) > 40 && Math.abs(race.player.speed) > 150;
    updateEngine(race.player.speed, drifting, race.state === 'racing');
  }

  // Render.
  const cam = cameraFor(race, W, H);
  ctx.fillStyle = '#3b7a57';
  ctx.fillRect(0, 0, W, H);
  drawTrack(ctx, cam);
  drawRaceWorld(ctx, race, cam, uiTime);
  // Cars back-to-front by position so the leader never hides the player.
  const order = [...race.cars].sort((a, b) => {
    const pa = (a.lap - 1) + a.progress;
    const pb = (b.lap - 1) + b.progress;
    return pa - pb;
  });
  for (const car of order) drawCar(ctx, car, cam, uiTime);

  if (race.state === 'title') drawTitle(ctx, race, uiTime);
  else if (race.state === 'finished') { drawHUD(ctx, race, uiTime); drawFinish(ctx, race, uiTime); }
  else {
    drawHUD(ctx, race, uiTime);
    if (paused) drawPaused(ctx);
  }

  // Status line for screen readers (never shown).
  const status = document.getElementById('status');
  if (status) {
    status.textContent = race.state === 'racing'
      ? `Lap ${race.player.lap} of 3, position ${race.positions.indexOf(race.player.index) + 1} of 8, ${Math.round(Math.abs(race.player.speed) * 0.62)} kilometres per hour.`
      : race.state === 'title' ? 'Apex Drift title screen. Press Enter to start.'
        : 'Race finished.';
  }
}
requestAnimationFrame(frame);
