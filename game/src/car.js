// car.js — one racing car: arcade physics, drift, skid marks, drawing.
//
// Physics are deliberately simple and readable: a car has a speed along its
// heading plus a sideways slide. Steering grips at low speed and slides at
// high speed; the handbrake (or a hard steer at speed) breaks traction and
// the car drifts — skid marks and smoke prove it, and a drift chain pays
// bonus points. Off the asphalt the car bogs down in the grass.

import { trackPoint, lateralOffset, cornerSeverity, isOffTrack, nearestProgress, TRACK_HALF_WIDTH, CORNER_ZONES } from './track.js';

export const CAR_LENGTH = 44;
export const CAR_WIDTH = 22;
export const MAX_SPEED = 340; // world px/s at full throttle (~210 km/h display)
export const SURGE_BONUS = 50; // extra top speed (world px/s) while the exit surge runs
export const SURGE_TIME = 1.6; // seconds of exit surge after a clean apex
export const AI_COLORS = ['#ff2e4d', '#2e7dff', '#ffb400', '#ff7a1a', '#9b4dff', '#00c2a8', '#f2f2f2'];
export const AI_NAMES = ['VEX', 'NOVA', 'JOLT', 'PIXI', 'ORBIT', 'DUSK', 'BLITZ'];
// Three car classes: same 8-car field, but the cars play differently and
// read differently. NEEDLE is long/narrow and fastest; BRICK is wide/square
// and grippiest off the line; WASP is short with exposed wheels and the
// quickest acceleration. The silhouettes are the point: a NEEDLE, a BRICK
// and a WASP are tellable apart at a glance on track. v2.1 exaggerates the
// size gaps (NEEDLE 56x16, BRICK 44x30, WASP 34x20 — was 52x18 / 44x26 /
// 36x20) so the three shapes still read as different at 300 px wide, where
// the v2 sizes blurred into one body shape.
export const CAR_CLASSES = {
  NEEDLE: { key: 'NEEDLE', len: 56, wid: 16, top: 360, accel: 300 },
  BRICK: { key: 'BRICK', len: 44, wid: 30, top: 330, accel: 320 },
  WASP: { key: 'WASP', len: 34, wid: 20, top: 350, accel: 330 },
};
export const CLASS_KEYS = ['NEEDLE', 'BRICK', 'WASP'];
// Drift-chain tier colours, intensifying with the tier: white -> yellow ->
// orange -> red -> magenta. The chain caps at x5 (see stepCar).
export const DRIFT_TIER_COLORS = ['#ffffff', '#ffe600', '#ff9d00', '#ff5a3c', '#ff2e9d'];

export function makeCar({ isPlayer, index, color, name, progress, lateral, carClass }) {
  const p = trackPoint(progress);
  const nx = -Math.sin(p.angle);
  const ny = Math.cos(p.angle);
  const cls = CAR_CLASSES[carClass] || CAR_CLASSES.BRICK;
  return {
    isPlayer,
    index,
    color,
    name,
    cls: cls.key,
    len: cls.len, // silhouette length (world px) — differs by class
    wid: cls.wid, // silhouette width (world px) — differs by class
    topSpeed: cls.top,
    accel: cls.accel,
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
    finishRank: null, // order across the line (0 = first); raceProgress sorts by it
    passedHalf: false, // checkpoint: crossed progress 0.5 this lap
    drift: 0, // current drift chain seconds
    driftScore: 0,
    driftChain: 0,
    offTrack: false,
    spin: 0, // spin-out timer after a hard hit
    surge: 0, // exit-surge seconds left (clean apex reward)
    understeer: 0, // seconds left of the too-fast-entry penalty
    brakedEarly: false, // braked in a corner approach window this lap
    ai: isPlayer ? null : {
      skill: 0.96 + index * 0.006, // per-car pace spread (tight: the field must stay close — a 4% spread keeps the pack within ~3 s over 3 laps; 0.86 was a full lap adrift)
      lane: (index % 3 - 1) * 26, // preferred lateral offset
      targetSpeed: 0,
      wobble: index * 1.7,
    },
  };
}

// One physics step (dt seconds). `input` for the player: {up, down, left,
// right, brake}. AI cars compute their own input from the racing line.
// Returns {drifting, speed, surgeGranted, tooFast}: the last two fire once,
// on the frame the car crosses a corner-zone entry.
export function stepCar(car, input, dt, raceTime) {
  if (car.surge > 0) car.surge = Math.max(0, car.surge - dt);
  if (car.understeer > 0) car.understeer = Math.max(0, car.understeer - dt);
  if (car.finished) {
    // Coast down after the flag.
    car.speed = Math.max(0, car.speed - 160 * dt);
  } else if (car.spin > 0) {
    car.spin -= dt;
    car.speed = Math.max(0, car.speed - 260 * dt);
  } else {
    const accel = car.accel + (car.surge > 0 && input.up ? 260 : 0); // surge push
    // Two brakes, two jobs: ↓/S is the real brake (364 px/s²); SPACE is the
    // handbrake — it breaks traction to start a drift, so it only scrubs
    // 150 px/s². A handbrake as strong as the foot brake would kill the
    // drift in ~0.4 s and make a chain past x1 unreachable on the game's
    // own primary drift input.
    if (input.up) car.speed += accel * dt;
    if (input.down) car.speed -= 520 * 0.7 * dt;
    if (input.brake) car.speed -= 150 * dt;
    // Drag + rolling resistance.
    car.speed -= car.speed * 0.22 * dt;
    if (!input.up && car.speed > 0) car.speed -= 60 * dt;
    if (car.speed < 0) car.speed = Math.max(car.speed, -90);
    const topSpeed = car.topSpeed + (car.surge > 0 ? SURGE_BONUS : 0);
    if (car.speed > topSpeed) car.speed = topSpeed;
  }

  const spd = Math.abs(car.speed);
  const dir = car.speed >= 0 ? 1 : -1;

  // Steering: grips at low speed, slides at high speed. The handbrake (or a
  // hard steer above 200 px/s) breaks rear traction: the car keeps sliding
  // sideways while the nose turns — that is the drift. A too-fast corner
  // entry leaves the car understeering: the nose barely turns and the car
  // runs wide off the racing line.
  const steerInput = (input.left ? -1 : 0) + (input.right ? 1 : 0);
  const grip = spd < 120 ? 1 : spd < 220 ? 0.82 : 0.62;
  const wantDrift = input.brake && spd > 170;
  const drifting = wantDrift || (Math.abs(steerInput) > 0 && spd > 250);
  const turnRate = 2.6 * (drifting ? 1.35 : 1) * grip * (car.understeer > 0 ? 0.45 : 1) * Math.min(1, spd / 90);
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
  // out or slowing banks them. Chain tiers every 0.5 s, capped at x5.
  if (drifting && spd > 150 && !car.offTrack) {
    car.drift += dt;
    car.driftChain = Math.min(5, 1 + Math.floor(car.drift / 0.5));
  } else if (car.drift > 0.35) {
    car.driftScore += Math.round(car.drift * 100) * car.driftChain;
    car.drift = 0;
    car.driftChain = 0;
  } else {
    car.drift = 0;
    car.driftChain = 0;
  }

  // Corner-mastery loop: braking in the approach window (the 0.05 of track
  // before a zone entry, at speed) arms the early brake; crossing the entry
  // at or under the zone target pays a clean apex — a short exit surge.
  // Entering more than 40 px/s over the target is too fast: visible
  // understeer, and the car runs wide.
  const zoneRes = { surgeGranted: false, tooFast: false };
  for (const z of CORNER_ZONES) {
    const dAhead = (z.entry - car.progress + 1) % 1;
    if (dAhead < 0.06 && dAhead > 0.001 && (input.brake || input.down) && spd > 240) {
      car.brakedEarly = true;
    }
    const prev = car._prevProgress ?? car.progress;
    const crossed = prev < z.entry && car.progress >= z.entry && (car.progress - prev) < 0.5;
    if (crossed) {
      if (car.brakedEarly && spd <= z.target) {
        car.surge = SURGE_TIME;
        zoneRes.surgeGranted = true;
      } else if (spd > z.target + 40) {
        car.understeer = 0.9;
        zoneRes.tooFast = true;
      }
      car.brakedEarly = false;
    }
  }
  return { drifting, speed: car.speed, ...zoneRes };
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
      const min = (a.len + b.len) * 0.45; // contact distance scales with the two silhouettes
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
  let targetSpeed = car.topSpeed * ai.skill * (1 - sev * 0.5);
  // Rubber-band: keep the field close — a straggler gains, a runaway eases.
  const gap = playerProgress - car.progress;
  const wrappedGap = ((gap % 1) + 1.5) % 1 - 0.5; // -0.5..0.5
  if (wrappedGap > 0.06) targetSpeed *= 1.11; // behind the player: push
  if (wrappedGap < -0.06) targetSpeed *= 0.94; // ahead of the player: ease
  const brake = car.speed > targetSpeed + 12;
  return {
    up: !brake && car.speed < targetSpeed,
    down: brake, // AI slows for corners with the foot brake, not the handbrake
    left: diff < -0.06,
    right: diff > 0.06,
    brake: Math.abs(diff) > 0.9 && car.speed > 190, // emergency: handbrake to turn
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
  const L = car.len; // class silhouette length (NEEDLE 56 / BRICK 44 / WASP 34)
  const W = car.wid; // class silhouette width (NEEDLE 16 / BRICK 30 / WASP 20)
  // WASP: exposed wheels — four black stubs sticking out past the body
  // sides, drawn under the body so they read as wheels, not paint. v2.1:
  // bigger (10x8, out 6 px — was 8x6, out 4) so they read at 300 px.
  if (car.cls === 'WASP') {
    ctx.fillStyle = '#111';
    for (const fx of [L / 2 - 10, -L / 2 + 2]) {
      ctx.fillRect(fx, -W / 2 - 6, 10, 8);
      ctx.fillRect(fx, W / 2 - 2, 10, 8);
    }
  }
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(2, 4, L / 2 + 2, W / 2 + 2, 0, 0, Math.PI * 2);
  ctx.fill();
  // Body: rounded rectangle, white outline so it pops on asphalt.
  ctx.fillStyle = car.color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  roundRect(ctx, -L / 2, -W / 2, L, W, 7);
  ctx.fill();
  ctx.stroke();
  // NEEDLE: pointed nose — a triangle past the front edge. v2.1: longer
  // (+9 px, was +5) so the dart shape reads at 300 px.
  if (car.cls === 'NEEDLE') {
    ctx.fillStyle = car.color;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(L / 2 + 9, 0);
    ctx.lineTo(L / 2 - 7, -W / 2 + 3);
    ctx.lineTo(L / 2 - 7, W / 2 - 3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // Nose stripe.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(L / 2 - 8, -W / 2 + 3, 4, W - 6);
  // Windshield (cyan) + rear window.
  ctx.fillStyle = '#bff4ff';
  roundRect(ctx, 2, -W / 2 + 3, 12, W - 6, 3);
  ctx.fill();
  ctx.fillStyle = '#1c2733';
  roundRect(ctx, -14, -W / 2 + 3, 9, W - 6, 3);
  ctx.fill();
  // BRICK: darker square roof box — the wide, flat cabin that makes it a
  // brick. v2.1: darker + fuller (was 0.22 alpha, 18 wide) to match the
  // wider 30 px body.
  if (car.cls === 'BRICK') {
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.fillRect(-10, -W / 2 + 3, 20, W - 6);
  }
  // Headlights (yellow) + taillights (red).
  ctx.fillStyle = '#ffe600';
  ctx.fillRect(L / 2 - 2, -W / 2 + 2, 3, 5);
  ctx.fillRect(L / 2 - 2, W / 2 - 7, 3, 5);
  ctx.fillStyle = '#ff1a1a';
  ctx.fillRect(-L / 2 - 1, -W / 2 + 2, 3, 5);
  ctx.fillRect(-L / 2 - 1, W / 2 - 7, 3, 5);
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
