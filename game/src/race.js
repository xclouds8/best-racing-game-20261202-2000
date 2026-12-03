// race.js — the race itself: states, positions, skid marks, smoke, camera.
//
// States: title -> countdown -> racing -> finished. The camera follows the
// player with a look-ahead so the road ahead (and the next corner) is always
// in frame. Skid marks and smoke are stored as fading world-space marks so a
// drift stays visible in a still screenshot after the car has passed.

import { makeCar, stepCar, checkLap, collideCars, aiInput, AI_COLORS, AI_NAMES, CLASS_KEYS, toKmh } from './car.js';
import { trackPoint, TRACK_HALF_WIDTH } from './track.js';

export const TOTAL_LAPS = 3;
export const FIELD_SIZE = 8;

export function newRace(seed = 1) {
  const cars = [];
  // Grid: two columns, player at the back (P8) so the race is a fight
  // forward — and so the cover shot can show the whole field ahead.
  // The grid sits just PAST the start/finish line (progress 0.030..0.066),
  // clear of the line furniture (checkers, FINISH paint, gantry beam occupy
  // ~0.0..0.025): rows 0.012 apart on the straight, so the cars read as a
  // straight two-column grid with the checkered line + gantry visible just
  // behind them. The bottom-left corner is too sharp for a grid wholly
  // before the line (rows at 0.970..0.994 point 160° apart and pile into a
  // fan). The first crossing is a full lap: checkLap needs the half-way
  // checkpoint before any crossing counts, so the GO crossing is not a stub
  // lap (verified in the Node sim, T4).
  const GRID_ROWS = [0.066, 0.054, 0.042, 0.030];
  for (let i = 0; i < FIELD_SIZE; i++) {
    const isPlayer = i === FIELD_SIZE - 1;
    const row = Math.floor(i / 2);
    const col = i % 2;
    const progress = GRID_ROWS[row];
    const lateral = col === 0 ? -26 : 26;
    // The player drives a NEEDLE (long, fast); the 7 rivals cycle through
    // the three classes so the field reads as three different silhouettes.
    const carClass = isPlayer ? 'NEEDLE' : CLASS_KEYS[i % CLASS_KEYS.length];
    cars.push(makeCar({
      isPlayer,
      index: i,
      color: isPlayer ? '#a6ff00' : AI_COLORS[i % AI_COLORS.length],
      name: isPlayer ? 'YOU' : AI_NAMES[i % AI_NAMES.length],
      progress,
      lateral,
      carClass,
    }));
  }
  return {
    state: 'title', // title | countdown | racing | finished
    cars,
    player: cars[cars.length - 1],
    time: 0, // race clock (runs only while racing)
    countTime: 0,
    countStep: -1, // 3, 2, 1, 0=GO
    positions: cars.map((c) => c.index),
    skids: [], // {x,y,angle,life} rear-tyre marks
    smoke: [], // {x,y,vx,vy,life,size}
    floaters: [], // {x,y,text,life,color} score popups
    finishOrder: [],
    message: null,
    messageUntil: 0,
    toast: null, // {text, color, until} — corner-mastery callout, drawn by the HUD
    seed,
    events: [], // playtest log: {t, what}
  };
}

export function setToast(race, text, color, dur = 2.4) {
  race.toast = { text, color, until: race.time + dur };
}

export function startCountdown(race) {
  race.state = 'countdown';
  race.countTime = 0;
  race.countStep = -1;
  race.time = 0;
  race.toast = null; // a toast from the previous race must not leak into this one
  for (const car of race.cars) {
    car.speed = 0;
    car.lap = 1;
    car.lapStart = 0;
    car.passedHalf = false;
    car._prevProgress = car.progress;
  }
}

export function raceProgress(car) {
  // Sort key. Finished cars rank by the order they crossed the line (the
  // first finisher is ahead, whatever their progress says — a finisher
  // parked just past the line must not rank behind a finisher further
  // along it). Unfinished cars rank by laps done, then distance travelled
  // from just before the start line, wrapping at the line (so a car at
  // 0.998, about to cross, does not rank ahead of a car at 0.02 that
  // already crossed).
  if (car.finished) return 1000 - (car.finishRank ?? 99);
  const rel = ((car.progress - 0.998 + 1) % 1 + 1) % 1;
  return (car.lap - 1) + rel;
}

export function updatePositions(race) {
  const order = [...race.cars].sort((a, b) => raceProgress(b) - raceProgress(a));
  race.positions = order.map((c) => c.index);
  return order;
}

export function playerPosition(race) {
  return race.positions.indexOf(race.player.index) + 1;
}

export function stepRace(race, input, dt) {
  if (race.state === 'countdown') {
    race.countTime += dt;
    const step = Math.floor(race.countTime / 0.8);
    if (step !== race.countStep) {
      race.countStep = step;
      race.events.push({ t: race.countTime, what: step < 3 ? `count ${3 - step}` : 'GO' });
    }
    if (race.countTime >= 3 * 0.8 + 0.45) {
      race.state = 'racing';
      race.time = 0;
      race.countTime = 0;
    }
    return;
  }
  if (race.state !== 'racing') return;
  race.time += dt;

  const player = race.player;
  for (const car of race.cars) {
    const inp = car.isPlayer ? input : aiInput(car, race.time, player.progress);
    const { drifting, surgeGranted, tooFast } = stepCar(car, inp, dt, race.time);
    // Corner-mastery callouts: only the player's earn a toast. (No floater:
    // the toast is the single callout channel — a floater saying the same
    // thing over the road is clutter.)
    if (car.isPlayer && surgeGranted) {
      setToast(race, 'EARLY BRAKE · SURGE READY', '#ffe600');
    }
    if (car.isPlayer && tooFast) {
      setToast(race, 'TOO FAST — WIDE LINE', '#ff4d4d');
    }
    // Skid marks + smoke from the rear tyres while drifting or braking hard.
    // Smoke thickens and colours with the drift tier.
    if ((drifting && Math.abs(car.speed) > 150) || (inp.brake && Math.abs(car.speed) > 220)) {
      const back = -1;
      const bx = car.x + Math.cos(car.angle) * 16 * back;
      const by = car.y + Math.sin(car.angle) * 16 * back;
      const px = -Math.sin(car.angle);
      const py = Math.cos(car.angle);
      for (const side of [-1, 1]) {
        race.skids.push({
          x: bx + px * side * 9,
          y: by + py * side * 9,
          angle: car.angle,
          life: 1,
        });
        if (Math.random() < 0.5) {
          race.smoke.push({
            x: bx + px * side * 9,
            y: by + py * side * 9,
            vx: (Math.random() - 0.5) * 30,
            vy: (Math.random() - 0.5) * 30 - 12,
            life: 1,
            size: (7 + Math.random() * 8) * (1 + car.driftChain * 0.12),
            tier: car.driftChain,
          });
        }
      }
    }
    const res = checkLap(car, TOTAL_LAPS, race.time);
    if (res === 'lap' && car.isPlayer) {
      race.floaters.push({ x: car.x, y: car.y - 56, text: `LAP ${Math.min(car.lap, TOTAL_LAPS)}/${TOTAL_LAPS}`, life: 1, color: '#fff' });
    }
    if (res === 'finish') {
      race.finishOrder.push(car.index);
      car.finishRank = race.finishOrder.length - 1;
      if (car.isPlayer) {
        race.state = 'finished';
        race.events.push({ t: race.time, what: `player finished P${playerPosition(race)}` });
      }
    }
  }
  collideCars(race.cars);
  updatePositions(race);

  // Drift banked popups.
  for (const car of race.cars) {
    if (car._banked === undefined) car._banked = 0;
    if (car.driftScore > car._banked) {
      const gained = car.driftScore - car._banked;
      car._banked = car.driftScore;
      race.floaters.push({
        x: car.x, y: car.y - 56,
        text: `DRIFT +${gained}${car.driftChain > 1 ? ' x' + car.driftChain : ''}`,
        life: 1, color: '#ffe600',
      });
    }
  }

  // Fade marks, smoke, floaters.
  for (const s of race.skids) s.life -= dt * 0.12;
  race.skids = race.skids.filter((s) => s.life > 0).slice(-600);
  for (const s of race.smoke) {
    s.life -= dt * 1.4;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.size += 14 * dt;
  }
  race.smoke = race.smoke.filter((s) => s.life > 0);
  for (const f of race.floaters) { f.life -= dt * 0.8; f.y -= 26 * dt; }
  race.floaters = race.floaters.filter((f) => f.life > 0);
}

// Camera: follow the player with a look-ahead along its heading, clamped to
// the world so the view never shows void. Look-ahead is 70 world px: at the
// v2 zoom (1.75x) that is ~122 screen px, so the player sits near the centre
// of the frame instead of being pushed to an edge (130 pushed the player
// under the HUD on southbound corners).
export function cameraFor(race, viewW = 1280, viewH = 720) {
  const p = race.player;
  const look = 70;
  let cx = p.x + Math.cos(p.angle) * look - viewW / 2;
  let cy = p.y + Math.sin(p.angle) * look - viewH / 2;
  cx = Math.max(-40, Math.min(2600 - viewW + 40, cx));
  cy = Math.max(-40, Math.min(1700 - viewH + 40, cy));
  return { x: cx, y: cy };
}

export function drawRaceWorld(ctx, race, cam, time) {
  // Skid marks (dark, fading).
  for (const s of race.skids) {
    ctx.save();
    ctx.translate(s.x - cam.x, s.y - cam.y);
    ctx.rotate(s.angle);
    ctx.fillStyle = `rgba(12,12,12,${0.55 * s.life})`;
    ctx.fillRect(-7, -2.5, 14, 5);
    ctx.restore();
  }
  // Smoke puffs: white at tier 0, tinted toward the drift tier colour as
  // the chain climbs, and bigger with the tier.
  for (const s of race.smoke) {
    const tier = s.tier || 0;
    const alpha = Math.min(0.65, 0.32 + tier * 0.06) * s.life;
    ctx.fillStyle = tier >= 3
      ? `rgba(255,${Math.max(60, 200 - tier * 40)},${Math.max(40, 160 - tier * 30)},${alpha})`
      : `rgba(235,235,235,${alpha})`;
    ctx.beginPath();
    ctx.arc(s.x - cam.x, s.y - cam.y, s.size, 0, Math.PI * 2);
    ctx.fill();
  }
  // Floaters.
  ctx.textAlign = 'center';
  for (const f of race.floaters) {
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillStyle = f.color;
    ctx.globalAlpha = Math.min(1, f.life * 2);
    ctx.fillText(f.text, f.x - cam.x, f.y - cam.y);
    ctx.globalAlpha = 1;
  }
}

export function formatLapTime(t) {
  if (t === null || t === undefined) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export { toKmh };
