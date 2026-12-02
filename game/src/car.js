// car.js — one racing car: arcade physics, drift, skid marks, drawing.
//
// Physics are deliberately simple and readable: a car has a speed along its
// heading plus a sideways slide. Steering grips at low speed and slides at
// high speed; the handbrake (or a hard steer at speed) breaks traction and
// the car drifts — skid marks and smoke prove it, and a drift chain pays
// bonus points. Off the asphalt the car bogs down in the grass.

import { trackPoint, lateralOffset, cornerSeverity, isOffTrack, nearestProgress, TRACK_HALF_WIDTH } from './track.js';

export const CAR_LENGTH = 44;
export const CAR_WIDTH = 22;
export const MAX_SPEED = 340; // world px/s at full throttle (~210 km/h display)
export const AI_COLORS = ['#ff2e4d', '#2e7dff', '#ffb400', '#ff7a1a', '#9b4dff', '#00c2a8', '#f2f2f2'];
export const AI_NAMES = ['VEX', 'NOVA', 'JOLT', 'PIXI', 'ORBIT', 'DUSK', 'BLITZ'];

export function makeCar({ isPlayer, index, color, name, progress, lateral }) {
  const p = trackPoint(progress);
  const nx = -Math.sin(p.angle);
  const ny = Math.cos(p.angle);
  return {
    isPlayer,
    index,
    color,
    name,
    x: p.x + nx * lateral,
    y: p.y + ny * lateral,
    angle: p.angle,
    speed: 0,
    slide: 0, // sideways velocity (drift)
    progress,
    lateral,
    lap: 1,
    lapStart: 0, // race time when this lap began
    lastLap: null,
    bestLap: null,
    lapTimes: [],
    finished: false,
    finishTime: null,
    passedHalf: false, // checkpoint: crossed progress 0.5 this lap
    drift: 0, // current drift chain seconds
    driftScore: 0,
    driftChain: 0,
    offTrack: false,
    spin: 0, // spin-out timer after a hard hit
    ai: isPlayer ? null : {
      skill: 0.93 + index * 0.012, // per-car pace spread (tuned: the field must stay within ~10s of a good player over 3 laps; 0.86 was a full lap adrift)
      lane: (index % 3 - 1) * 26, // preferred lateral offset
      targetSpeed: 0,
      wobble: index * 1.7,
    },
  };
}

// One physics step (dt seconds). `input` for the player: {up, down, left,
// right, brake}. AI cars compute their own input from the racing line.
export function stepCar(car, input, dt, raceTime) {
  if (car.finished) {
    // Coast down after the flag.
    car.speed = Math.max(0, car.speed - 160 * dt);
  } else if (car.spin > 0) {
    car.spin -= dt;
    car.speed = Math.max(0, car.speed - 260 * dt);
  } else {
    const accel = 300;
    const brakePower = 520;
    if (input.up) car.speed += accel * dt;
    if (input.down) car.speed -= brakePower * dt * 0.7;
    if (input.brake) car.speed -= brakePower * dt;
    // Drag + rolling resistance.
    car.speed -= car.speed * 0.22 * dt;
    if (!input.up && car.speed > 0) car.speed -= 60 * dt;
    if (car.speed < 0) car.speed = Math.max(car.speed, -90);
    if (car.speed > MAX_SPEED) car.speed = MAX_SPEED;
  }

  const spd = Math.abs(car.speed);
  const dir = car.speed >= 0 ? 1 : -1;

  // Steering: grips at low speed, slides at high speed. The handbrake (or a
  // hard steer above 200 px/s) breaks rear traction: the car keeps sliding
  // sideways while the nose turns — that is the drift.
  const steerInput = (input.left ? -1 : 0) + (input.right ? 1 : 0);
  const grip = spd < 120 ? 1 : spd < 220 ? 0.82 : 0.62;
  const wantDrift = input.brake && spd > 170;
  const drifting = wantDrift || (Math.abs(steerInput) > 0 && spd > 250);
  const turnRate = 2.6 * (drifting ? 1.35 : 1) * grip * Math.min(1, spd / 90);
  car.angle += steerInput * turnRate * dt * dir;

  // Velocity: forward along the heading plus a sideways slide that decays
  // with grip. Drifting keeps the slide alive longer.
  const slideDecay = drifting ? 1.4 : 4.5;
  const targetSlide = drifting ? steerInput * spd * 0.42 : 0;
  car.slide += (targetSlide - car.slide) * Math.min(1, slideDecay * dt);
  const vx = Math.cos(car.angle) * car.speed - Math.sin(car.angle) * car.slide;
  const vy = Math.sin(car.angle) * car.speed + Math.cos(car.angle) * car.slide;
  car.x += vx * dt;
  car.y += vy * dt;

  // Off-track: grass drags the car toward a ~90 px/s crawl and kills the
  // drift — sign-safe, so a car in the grass can always drive back out.
  car.progress = nearestProgressWrapped(car);
  car.offTrack = isOffTrack(car.x, car.y, car.progress);
  if (car.offTrack) {
    if (car.speed > 95) car.speed -= 500 * dt;
    car.speed -= car.speed * 1.2 * dt;
    car.slide *= 0.9;
  }
  car.lateral = lateralOffset(car.x, car.y, car.progress).lateral;

  // Drift scoring: sliding sideways at speed chains points; straightening
  // out or slowing banks them.
  if (drifting && spd > 150 && !car.offTrack) {
    car.drift += dt;
    car.driftChain = Math.min(9, 1 + Math.floor(car.drift / 0.6));
  } else if (car.drift > 0.35) {
    car.driftScore += Math.round(car.drift * 100) * car.driftChain;
    car.drift = 0;
    car.driftChain = 0;
  } else {
    car.drift = 0;
    car.driftChain = 0;
  }
  return { drifting, speed: car.speed };
}

let lastHint = 0;
function nearestProgressWrapped(car) {
  // Keep a per-car hint via the car's own progress: nearestProgress searches
  // a window around the hint, so pass the car's last known sample.
  const hint = Math.floor(car.progress * 720);
  const p = nearestProgress(car.x, car.y, hint);
  lastHint = p;
  return p;
}

// Lap bookkeeping: call after stepCar. Returns 'lap' when a lap completes,
// 'finish' when the race distance is done, else null.
export function checkLap(car, totalLaps, raceTime) {
  if (car.progress > 0.45 && car.progress < 0.55) car.passedHalf = true;
  // Start/finish crossing: progress wrapped from ~1 to ~0.
  if (car.progress < 0.06 && car._prevProgress > 0.94 && car.passedHalf) {
    car.passedHalf = false;
    const lapTime = raceTime - car.lapStart;
    car.lapStart = raceTime;
    if (car.lap > 1 || raceTime > 5) {
      car.lastLap = lapTime;
      car.lapTimes.push(lapTime);
      if (!car.bestLap || lapTime < car.bestLap) car.bestLap = lapTime;
    }
    car.lap += 1;
    if (car.lap > totalLaps) {
      car.finished = true;
      car.finishTime = raceTime;
      return 'finish';
    }
    return 'lap';
  }
  car._prevProgress = car.progress;
  return null;
}

// Simple circle push-apart between cars, plus a spin-out on a hard hit.
export function collideCars(cars) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = 40;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const closing = Math.abs(a.speed - b.speed);
        if (closing > 130) {
          const slower = a.speed < b.speed ? a : b;
          if (slower.spin <= 0 && Math.random() < 0.5) slower.spin = 0.55;
        }
        // Scrub a little speed off both.
        a.speed *= 0.985;
        b.speed *= 0.985;
      }
    }
  }
}

// ---- AI --------------------------------------------------------------------

export function aiInput(car, raceTime, playerProgress) {
  const ai = car.ai;
  const ahead = 0.028 + Math.min(0.02, Math.abs(car.speed) / 9000);
  const target = trackPoint(car.progress + ahead);
  // Preferred lane + a slow sinusoidal weave so the field never looks parked.
  const lane = ai.lane + Math.sin(raceTime * 0.5 + ai.wobble) * 12;
  const nx = -Math.sin(target.angle);
  const ny = Math.cos(target.angle);
  const tx = target.x + nx * lane;
  const ty = target.y + ny * lane;
  const dx = tx - car.x;
  const dy = ty - car.y;
  const want = Math.atan2(dy, dx);
  let diff = want - car.angle;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;

  // Target speed: brake for corners ahead, full throttle on straights.
  // Look far enough ahead that a hairpin is caught while still braking.
  const sev = cornerSeverity(car.progress + 0.05);
  let targetSpeed = MAX_SPEED * ai.skill * (1 - sev * 0.5);
  // Rubber-band: keep the field close — a straggler gains, a runaway eases.
  const gap = playerProgress - car.progress;
  const wrappedGap = ((gap % 1) + 1.5) % 1 - 0.5; // -0.5..0.5
  if (wrappedGap > 0.06) targetSpeed *= 1.1; // behind the player: push
  if (wrappedGap < -0.06) targetSpeed *= 0.93; // ahead of the player: ease
  const brake = car.speed > targetSpeed + 12;
  return {
    up: !brake && car.speed < targetSpeed,
    down: false,
    left: diff < -0.06,
    right: diff > 0.06,
    brake: brake || (Math.abs(diff) > 0.9 && car.speed > 190),
  };
}

// ---- drawing ---------------------------------------------------------------

export function drawCar(ctx, car, cam, time) {
  const sx = car.x - cam.x;
  const sy = car.y - cam.y;
  if (sx < -60 || sx > 1340 || sy < -60 || sy > 780) return;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(car.angle);
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(2, 4, CAR_LENGTH / 2 + 2, CAR_WIDTH / 2 + 2, 0, 0, Math.PI * 2);
  ctx.fill();
  // Body: rounded rectangle, white outline so it pops on asphalt.
  ctx.fillStyle = car.color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  roundRect(ctx, -CAR_LENGTH / 2, -CAR_WIDTH / 2, CAR_LENGTH, CAR_WIDTH, 7);
  ctx.fill();
  ctx.stroke();
  // Nose stripe.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(CAR_LENGTH / 2 - 8, -CAR_WIDTH / 2 + 3, 4, CAR_WIDTH - 6);
  // Windshield (cyan) + rear window.
  ctx.fillStyle = '#bff4ff';
  roundRect(ctx, 2, -CAR_WIDTH / 2 + 3, 12, CAR_WIDTH - 6, 3);
  ctx.fill();
  ctx.fillStyle = '#1c2733';
  roundRect(ctx, -14, -CAR_WIDTH / 2 + 3, 9, CAR_WIDTH - 6, 3);
  ctx.fill();
  // Headlights (yellow) + taillights (red).
  ctx.fillStyle = '#ffe600';
  ctx.fillRect(CAR_LENGTH / 2 - 2, -CAR_WIDTH / 2 + 2, 3, 5);
  ctx.fillRect(CAR_LENGTH / 2 - 2, CAR_WIDTH / 2 - 7, 3, 5);
  ctx.fillStyle = '#ff1a1a';
  ctx.fillRect(-CAR_LENGTH / 2 - 1, -CAR_WIDTH / 2 + 2, 3, 5);
  ctx.fillRect(-CAR_LENGTH / 2 - 1, CAR_WIDTH / 2 - 7, 3, 5);
  // Number on the roof.
  ctx.fillStyle = '#111';
  ctx.font = 'bold 11px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(String(car.index + 1), -2, 4);
  ctx.restore();
  // Player marker: small chevron above the car so the eye finds it first.
  if (car.isPlayer) {
    const bob = Math.sin(time * 6) * 2;
    ctx.fillStyle = '#a6ff00';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 34 + bob);
    ctx.lineTo(sx - 8, sy - 44 + bob);
    ctx.lineTo(sx + 8, sy - 44 + bob);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Speed readout: world px/s -> display km/h.
export function toKmh(speedPx) {
  return Math.round(Math.abs(speedPx) * 0.62);
}
