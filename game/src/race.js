// race.js — the race itself: states, positions, skid marks, smoke, camera.
//
// States: title -> countdown -> racing -> finished. The camera follows the
// player with a look-ahead so the road ahead (and the next corner) is always
// in frame. Skid marks and smoke are stored as fading world-space marks so a
// drift stays visible in a still screenshot after the car has passed.

import { makeCar, stepCar, checkLap, collideCars, aiInput, AI_COLORS, AI_NAMES, toKmh } from './car.js';
import { trackPoint, TRACK_HALF_WIDTH } from './track.js';

export const TOTAL_LAPS = 3;
export const FIELD_SIZE = 8;

export function newRace(seed = 1) {
  const cars = [];
  // Grid: two columns, player at the back (P8) so the race is a fight
  // forward — and so the cover shot can show the whole field ahead.
  // The grid sits just PAST the start/finish line (progress 0.005..0.029),
  // so the first crossing is a full lap: starting just BEFORE the line
  // (0.985) counted a 1-second stub as lap 1 and showed LAP 2/3 at GO.
  for (let i = 0; i < FIELD_SIZE; i++) {
    const isPlayer = i === FIELD_SIZE - 1;
    const row = Math.floor(i / 2);
    const col = i % 2;
    const progress = 0.005 + (3 - row) * 0.008;
    const lateral = col === 0 ? -26 : 26;
    cars.push(makeCar({
      isPlayer,
      index: i,
      color: isPlayer ? '#a6ff00' : AI_COLORS[i % AI_COLORS.length],
      name: isPlayer ? 'YOU' : AI_NAMES[i % AI_NAMES.length],
      progress,
      lateral,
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
    seed,
    events: [], // playtest log: {t, what}
  };
}

export function startCountdown(race) {
  race.state = 'countdown';
  race.countTime = 0;
  race.countStep = -1;
  race.time = 0;
  for (const car of race.cars) {
    car.speed = 0;
    car.lap = 1;
    car.lapStart = 0;
    car.passedHalf = false;
    car._prevProgress = car.progress;
  }
}

function raceProgress(car) {
  // Sort key: laps done, then progress. Finished cars keep their order.
  return (car.lap - 1) + car.progress + (car.finished ? 100 : 0);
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
    const { drifting } = stepCar(car, inp, dt, race.time);
    // Skid marks + smoke from the rear tyres while drifting or braking hard.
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
            size: 7 + Math.random() * 8,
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
// the world so the view never shows void.
export function cameraFor(race, viewW = 1280, viewH = 720) {
  const p = race.player;
  const look = 130;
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
  // Smoke puffs.
  for (const s of race.smoke) {
    ctx.fillStyle = `rgba(235,235,235,${0.4 * s.life})`;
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
