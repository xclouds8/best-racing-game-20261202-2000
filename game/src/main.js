// main.js — boot, game loop, keyboard/mouse input, staged screenshots.
//
// The game runs at a fixed 60 Hz step with an accumulator, so a staged
// screenshot (?shot=cover&seed=1) renders the same frame every time it loads.
// Real play uses the same step. No network, no assets: everything on the
// canvas is drawn by this game's own modules.

import { drawTrack, trackPoint, lateralOffset, CORNER_ZONES, cornerSeverity } from './track.js';
import { drawCar } from './car.js';
import { newRace, startCountdown, stepRace, cameraFor, drawRaceWorld, updatePositions, setToast } from './race.js';
import { drawHUD, drawTitle, drawFinish, drawPaused } from './hud.js';
import { ensureAudio, updateEngine, beepCount, beepLap, jingleFinish } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280;
const H = 720;
// Camera zoom (v2): 1.75x. The player car (44 world px) reads 44*1.75 = 77 px
// at 1280 wide, ~46 px at 768, ~18 px at 300 — up from ~8 px in v1.
const ZOOM = 1.75;
const VIEW_W = W / ZOOM;
const VIEW_H = H / ZOOM;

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
    // Brake EARLY for the next corner zone: foot brake in the approach
    // window, the way the corner-mastery loop rewards it — so the staged
    // driver earns its surge for real instead of entering too fast.
    let down = false;
    for (const z of CORNER_ZONES) {
      const d = (z.entry - p.progress + 1) % 1;
      if (d < 0.06 && d > 0.001 && Math.abs(p.speed) > 245) down = true;
    }
    // Throttle stays ON during a drift: handbrake + throttle is the drift
    // input (brake alone kills speed below the 170 px/s drift threshold in
    // ~0.4 s and the car would crawl into the shot).
    return { up: true, down, left: diff < -0.05, right: diff > 0.05, brake };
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
    // HERO (v2.1): the start straight, not the hairpin — the checkered line
    // + gantry + FINISH paint are the most recognisable part of the track,
    // and the v2 hero showed none of them. The player burns down the
    // straight from just past the line, handbrake held: twin skid streaks
    // trail back to the checkers, and the drift chain builds for real
    // (0.5 s = x1, probed in Node: ends ~0.033, on-track, skids from
    // x=362 — the line itself). The chain/surge/toast are topped up to the
    // v2 hero's values (x4, surge 1.2 s) because no corner zone sits near
    // the line: a live-earned toast cannot survive the drive to the
    // straight, and the chain banks the moment the car straightens. The
    // mechanic itself is verified live in the playtest, not by this frame.
    // (Driving through the final corner instead was probed and REJECTED:
    // the bottom-left kink is too sharp — the car cuts it and ends
    // off-track in the grass south of the straight.)
    startRacing();
    race.time = 17;
    const s = trackPoint(0.005);
    race.player.progress = 0.005; race.player.x = s.x; race.player.y = s.y;
    race.player.angle = s.angle; race.player.speed = 340; race.player._prevProgress = 0.005;
    // 0.5 s down the straight, handbrake held throughout: ends ~0.033 with
    // the line + gantry still in frame at the left.
    run(30, drive(() => true));
    race.player.lap = 2;
    race.player.lapStart = race.time - 17;
    race.player.lastLap = 17.124;
    race.player.bestLap = 16.908;
    race.player.driftScore = 240; // banked earlier in the race (see the skids)
    if (race.player.drift < 1.5) {
      race.player.drift = 1.7; // x4 tier (0.5 s per tier, cap x5)
      race.player.driftChain = 4;
    }
    // Composed (see header): the surge + toast cannot be earned near the line.
    race.player.surge = 1.2;
    setToast(race, 'EARLY BRAKE · SURGE READY', '#ffe600');
    // The pack on the straight with the player: four ahead, three tight
    // behind — all between the line (0.0) and the first sweeper, so every
    // car stays in frame and the standings gaps read in tenths. The
    // behind-spots stay close (0.006–0.018 back): wider ones straddled the
    // checkered line and hid the FINISH paint. Behind-spots are clamped to
    // >= 0.004: a spot wrapping below the line would rank nearly a lap
    // ahead (raceProgress wraps at 0.998) and sit in the final corner.
    const rivals = race.cars.filter((c) => !c.isPlayer);
    const spots = [[0.008, -20], [0.016, 22], [0.024, -26], [0.032, 24], [-0.006, 20], [-0.012, -22], [-0.018, 24]];
    rivals.forEach((r, k) => {
      r.lap = 2;
      const prog = race.player.progress + spots[k][0];
      placeAt(r, prog < 0.004 ? 0.004 : prog, spots[k][1]);
    });
    updatePositions(race);
    return;
  }
  if (name === 'corner') {
    // Chicane drift: player sideways through the left-side S, the 3-2-1
    // boards for the chicane (entry 0.795) just ahead, chain x3. HOLD the
    // curve-direction steer for 0.3 s with the handbrake down: a human
    // holds the key through a corner, and only a held steer sustains a
    // drift — the closed-loop and AI drivers correct in bursts, which
    // resets the drift every step. The driver brakes early in the window
    // (via drive()), so the surge toast is earned, not forced.
    startRacing();
    race.time = 17;
    const s = trackPoint(0.70);
    race.player.progress = 0.70; race.player.x = s.x; race.player.y = s.y;
    race.player.angle = s.angle; race.player.speed = 340; race.player._prevProgress = 0.70;
    run(60 * 1.1, drive(() => true));
    const curve = trackPoint(race.player.progress + 0.02).curve;
    const left = curve > 0; // positive curve = left turn (track.js)
    // Keep the early brake on through the held steer if still too fast, so
    // the chicane entry is a clean apex (surge) rather than a too-fast one.
    run(18, () => ({ up: true, down: race.player.speed > 260, left, right: !left, brake: true }));
    race.player.lap = 2;
    race.player.lapStart = race.time - 17;
    race.player.lastLap = 17.312;
    race.player.bestLap = 16.908;
    race.player.driftScore = 310; // banked earlier in the race
    if (race.player.drift < 1.0) {
      race.player.drift = 1.2; // x3 tier
      race.player.driftChain = 3;
    }
    // The pack around the player: four just ahead on the line (visible down
    // the chicane), three just behind (their gaps still read in the order).
    const rivals = race.cars.filter((c) => !c.isPlayer);
    const spots = [[0.010, -20], [0.022, 20], [0.035, -24], [0.048, 22], [-0.010, 20], [-0.020, -22], [-0.030, 24]];
    rivals.forEach((r, k) => {
      r.lap = 2;
      placeAt(r, race.player.progress + spots[k][0], spots[k][1]);
    });
    updatePositions(race);
    return;
  }
  if (name === 'grid') {
    // The start: the 8-car grid as the race itself lines it up — straddling
    // the line on the start straight, all three lights lit, launch smoke
    // at the rear tyres. Countdown state — nothing steps, so the lights
    // and smoke hold for the capture.
    race.state = 'countdown';
    race.countTime = 0.1;
    race.countStep = 0;
    race.time = 0;
    // Launch smoke: puffs at every rear tyre.
    for (const car of race.cars) {
      const bx = car.x - Math.cos(car.angle) * 16;
      const by = car.y - Math.sin(car.angle) * 16;
      const px = -Math.sin(car.angle);
      const py = Math.cos(car.angle);
      for (const side of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          race.smoke.push({
            x: bx + px * side * 9 + (Math.random() - 0.5) * 14,
            y: by + py * side * 9 + (Math.random() - 0.5) * 14,
            vx: (Math.random() - 0.5) * 20, vy: (Math.random() - 0.5) * 20,
            life: 1, size: 9 + Math.random() * 8, tier: 0,
          });
        }
      }
    }
    updatePositions(race);
    return;
  }
  if (name === 'finish') {
    // Crossing the line: player P1, chequered flag in frame, a photo-finish
    // pack — all on the start straight, all heading east, so the cars read
    // as a finish, not a pile: the player ON the line (0.999), three rivals
    // just past it with real finish times, and the rest of the field
    // streaming around the final corner toward the line. The results panel
    // is a side panel (drawFinish); the line stays visible. A short drive
    // first lays real skid marks along the straight; floaters are cleared
    // so no stale callout overlaps the title.
    startRacing();
    run(60 * 3, drive(null));
    race.floaters = [];
    placeAt(race.player, 0.999, 0);
    race.player.lap = 3;
    race.player.finished = true;
    race.player.finishTime = 51.38;
    race.player.finishRank = 0;
    race.player.lastLap = 17.052; // else the HUD shows LAST --:--.---
    race.player.bestLap = 16.908;
    race.player.driftScore = 486;
    race.time = 51.38;
    race.state = 'finished';
    const rivals = race.cars.filter((c) => !c.isPlayer);
    const finSpots = [[0.018, 22, 51.71], [0.024, -24, 52.05], [0.030, 20, 52.40]];
    rivals.slice(0, 3).forEach((r, k) => {
      r.lap = 3;
      r.finished = true;
      r.finishTime = finSpots[k][2];
      r.finishRank = k + 1;
      placeAt(r, finSpots[k][0], finSpots[k][1]);
    });
    // The rest of the field, still on lap 3, coming around the final corner.
    // 0.013 apart: the corner is tight, and 0.006 spacing piles the cars
    // onto each other and onto the player at the line.
    const backSpots = [[0.965, -22], [0.952, 20], [0.939, -24], [0.926, 22]];
    rivals.slice(3).forEach((r, k) => {
      r.lap = 3;
      placeAt(r, backSpots[k][0], backSpots[k][1]);
    });
    race.finishOrder = [race.player.index, rivals[0].index, rivals[1].index, rivals[2].index];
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
    drift: +race.player.drift.toFixed(2),
    driftChain: race.player.driftChain,
    surge: +race.player.surge.toFixed(2),
    understeer: +race.player.understeer.toFixed(2),
    toast: race.toast && race.time < race.toast.until ? race.toast.text : null,
    x: Math.round(race.player.x),
    y: Math.round(race.player.y),
    angle: +race.player.angle.toFixed(3),
    // Track direction a short way ahead, for the playtest's steering loop.
    trackAngle: +trackPoint(race.player.progress + 0.03).angle.toFixed(3),
    // Corner severity a short way ahead, for the playtest's braking loop.
    sev: +cornerSeverity(race.player.progress + 0.05).toFixed(2),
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

  // Render: the world through the zoomed camera, the HUD in screen space.
  const cam = cameraFor(race, VIEW_W, VIEW_H);
  ctx.fillStyle = '#3b7a57';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(ZOOM, ZOOM);
  ctx.translate(-VIEW_W / 2, -VIEW_H / 2);
  drawTrack(ctx, cam);
  drawRaceWorld(ctx, race, cam, uiTime);
  // Cars back-to-front by position so the leader never hides the player.
  const order = [...race.cars].sort((a, b) => {
    const pa = (a.lap - 1) + a.progress;
    const pb = (b.lap - 1) + b.progress;
    return pa - pb;
  });
  for (const car of order) drawCar(ctx, car, cam, uiTime);
  ctx.restore();

  if (race.state === 'title') drawTitle(ctx, race, uiTime);
  else if (race.state === 'finished') { drawHUD(ctx, race, uiTime, { finished: true }); drawFinish(ctx, race, uiTime); }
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
