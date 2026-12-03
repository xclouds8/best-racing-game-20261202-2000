// track.js — the Mirage Loop circuit: shape, sampling, kerbs, finish line.
//
// The track is one closed Catmull-Rom spline through hand-placed control
// points. Its identity is the shape itself: a long start straight, a sweeping
// right-hander, a tight hairpin, an S-chicane, then a fast back straight onto
// the start line. Everything else (cars, laps, minimap, kerbs) reads its
// position off the dense sample table built here, so a lap is one clean number
// (progress 0..1 around the loop) and no car can ever cut a corner to cheat.

export const TRACK_HALF_WIDTH = 58; // asphalt half-width in world px
export const TRACK_NAME = 'MIRAGE LOOP';
export const TRACK_LENGTH_M = 4120; // display length, metres

// Corner-mastery zones: the two corners that reward an early brake. `entry`
// is where the corner bites (severity peak just past it); `target` is the
// entry speed (world px/s) a clean apex needs. Brake boards sit 3-2-1 ahead
// of each entry. Entries measured from the curvature scan (3 Des 2026):
// hairpin peak 0.628, chicane S peak 0.809.
export const CORNER_ZONES = [
  { name: 'HAIRPIN', entry: 0.557, target: 260 },
  { name: 'CHICANE', entry: 0.795, target: 260 },
];

// Control points (world px). World is about 2600 x 1700; y grows downwards.
// The loop runs clockwise: start/finish at the bottom straight, heading right.
const CONTROL = [
  [360, 1290],
  [760, 1290],
  [1180, 1270],
  [1560, 1240],
  [1900, 1150],
  [2140, 960],
  [2220, 720],
  [2100, 480],
  [1840, 330],
  [1520, 300],
  [1260, 380],
  [1080, 560],
  [980, 760],
  [900, 980],
  [760, 1150],
  [520, 1230],
];

const SAMPLES = 720; // dense samples around the loop

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

// Build the dense sample table: centre point, tangent angle, curvature.
const pts = [];
{
  const n = CONTROL.length;
  for (let i = 0; i < SAMPLES; i++) {
    const seg = (i / SAMPLES) * n;
    const s = Math.floor(seg) % n;
    const t = seg - Math.floor(seg);
    const p = catmullRom(CONTROL[(s - 1 + n) % n], CONTROL[s], CONTROL[(s + 1) % n], CONTROL[(s + 2) % n], t);
    pts.push(p);
  }
  for (let i = 0; i < SAMPLES; i++) {
    const a = pts[(i - 1 + SAMPLES) % SAMPLES];
    const b = pts[(i + 1) % SAMPLES];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    pts[i].angle = Math.atan2(dy, dx);
  }
  // Curvature: angle change per sample, smoothed. Positive = left turn.
  for (let i = 0; i < SAMPLES; i++) {
    let d = pts[(i + 2) % SAMPLES].angle - pts[(i - 2 + SAMPLES) % SAMPLES].angle;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    pts[i].curve = d;
  }
}

export const SAMPLE_COUNT = SAMPLES;

// World bounds (for camera clamp + grass decoration).
export const WORLD = { x: 0, y: 0, w: 2600, h: 1700 };

export function trackPoint(progress) {
  const f = ((progress % 1) + 1) % 1 * SAMPLES;
  const i = Math.floor(f) % SAMPLES;
  const t = f - Math.floor(f);
  const a = pts[i];
  const b = pts[(i + 1) % SAMPLES];
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    angle: a.angle,
    curve: a.curve,
    index: i,
  };
}

// Nearest sample index to a world point (brute force is fine at 720 samples,
// called a few times per car per frame).
export function nearestProgress(x, y, hint = 0) {
  let best = hint;
  let bestD = Infinity;
  // Search a window around the hint first (cars move continuously), fall back
  // to a full scan when the hint is stale (respawns, staged shots).
  for (let k = -40; k <= 40; k++) {
    const i = (((hint + k) % SAMPLES) + SAMPLES) % SAMPLES;
    const dx = pts[i][0] - x;
    const dy = pts[i][1] - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  if (bestD > 120 * 120) {
    for (let i = 0; i < SAMPLES; i++) {
      const dx = pts[i][0] - x;
      const dy = pts[i][1] - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  return best / SAMPLES;
}

// Lateral offset from the centreline (positive = left of travel direction)
// and distance from the centre, for off-track checks.
export function lateralOffset(x, y, progress) {
  const p = trackPoint(progress);
  const dx = x - p.x;
  const dy = y - p.y;
  const nx = -Math.sin(p.angle);
  const ny = Math.cos(p.angle);
  return { lateral: dx * nx + dy * ny, along: dx * Math.cos(p.angle) + dy * Math.sin(p.angle) };
}

export function isOffTrack(x, y, progress) {
  const { lateral } = lateralOffset(x, y, progress);
  return Math.abs(lateral) > TRACK_HALF_WIDTH + 6;
}

// Corner severity at a progress, 0 (straight) .. 1 (hairpin). AI brakes by it.
export function cornerSeverity(progress) {
  const p = trackPoint(progress);
  return Math.min(1, Math.abs(p.curve) * 14);
}

// ---- drawing ---------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Deterministic grass decoration: tufts, tyre stacks, trees.
// Seeded so every run and every screenshot draws the same scenery.
const DECOR = (() => {
  const rnd = mulberry32(20261202);
  const tufts = [];
  const trees = [];
  const stacks = [];
  for (let i = 0; i < 260; i++) {
    const x = rnd() * WORLD.w;
    const y = rnd() * WORLD.h;
    tufts.push([x, y, 2 + rnd() * 4]);
  }
  for (let i = 0; i < 26; i++) {
    const x = 60 + rnd() * (WORLD.w - 120);
    const y = 60 + rnd() * (WORLD.h - 120);
    trees.push([x, y, 14 + rnd() * 12]);
  }
  // Tyre stacks guard the outside of the hairpin and chicane.
  for (const prog of [0.42, 0.44, 0.46, 0.62, 0.64, 0.66]) {
    const p = trackPoint(prog);
    const nx = -Math.sin(p.angle);
    const ny = Math.cos(p.angle);
    stacks.push([p.x + nx * (TRACK_HALF_WIDTH + 26), p.y + ny * (TRACK_HALF_WIDTH + 26)]);
    stacks.push([p.x - nx * (TRACK_HALF_WIDTH + 26), p.y - ny * (TRACK_HALF_WIDTH + 26)]);
  }
  return { tufts, trees, stacks };
})();

export function drawTrack(ctx, cam) {
  const { x: cx, y: cy } = cam;
  // Grass.
  ctx.fillStyle = '#3b7a57';
  ctx.fillRect(cx - 20, cy - 20, 1320, 760);
  // Mown stripes: alternating light/dark bands across the world.
  // Screen-space rect: the bands are horizontal in world space, so the
  // screen x starts off-canvas (-20) and only y is camera-relative.
  ctx.fillStyle = 'rgba(255,255,255,0.045)';
  for (let y = 0; y < WORLD.h; y += 160) {
    ctx.fillRect(-20, y - cy, 1320, 80);
  }
  // Grass tufts (only those on screen).
  ctx.fillStyle = '#2f6b49';
  for (const [x, y, r] of DECOR.tufts) {
    const sx = x - cx;
    const sy = y - cy;
    if (sx < -10 || sx > 1290 || sy < -10 || sy > 730) continue;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Track ribbon: asphalt, drawn as a thick stroked path through the samples.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const p = pts[i % SAMPLES];
    const sx = p[0] - cx;
    const sy = p[1] - cy;
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.closePath();
  ctx.strokeStyle = '#2b2b2b';
  ctx.lineWidth = TRACK_HALF_WIDTH * 2;
  ctx.stroke();

  // Asphalt centre shading + edge lines.
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = TRACK_HALF_WIDTH * 2 - 14;
  ctx.stroke();
  ctx.strokeStyle = '#e8e8e8';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Red/white kerbs on both edges: alternating dashes along the spline.
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < SAMPLES; i += 2) {
      const p = pts[i];
      const nx = -Math.sin(p.angle) * side;
      const ny = Math.cos(p.angle) * side;
      const q = pts[(i + 1) % SAMPLES];
      const qnx = -Math.sin(q.angle) * side;
      const qny = Math.cos(q.angle) * side;
      const red = Math.floor(i / 6) % 2 === 0;
      ctx.strokeStyle = red ? '#d8232a' : '#f2f2f2';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(p[0] + nx * (TRACK_HALF_WIDTH - 2) - cx, p[1] + ny * (TRACK_HALF_WIDTH - 2) - cy);
      ctx.lineTo(q[0] + qnx * (TRACK_HALF_WIDTH - 2) - cx, q[1] + qny * (TRACK_HALF_WIDTH - 2) - cy);
      ctx.stroke();
    }
  }

  // Centre dashed line.
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 3;
  ctx.setLineDash([26, 30]);
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const p = pts[i % SAMPLES];
    if (i === 0) ctx.moveTo(p[0] - cx, p[1] - cy);
    else ctx.lineTo(p[0] - cx, p[1] - cy);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);

  // Start/finish: checkered band across the asphalt + FINISH painted on it.
  drawFinishLine(ctx, cam);
  // 3-2-1 brake boards before the hairpin and the chicane.
  drawBrakeBoards(ctx, cam);

  // Tyre stacks.
  for (const [x, y] of DECOR.stacks) {
    const sx = x - cx;
    const sy = y - cy;
    if (sx < -30 || sx > 1310 || sy < -30 || sy > 750) continue;
    ctx.fillStyle = '#1c1c1c';
    ctx.beginPath(); ctx.arc(sx, sy, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#333';
    ctx.beginPath(); ctx.arc(sx, sy, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#111';
    ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.fill();
  }

  // Trees (dark green canopy + trunk), kept off the asphalt by construction
  // (they were scattered, so skip any that land on the track).
  for (const [x, y, r] of DECOR.trees) {
    const prog = nearestProgress(x, y, 0);
    if (Math.abs(lateralOffset(x, y, prog).lateral) < TRACK_HALF_WIDTH + 40) continue;
    const sx = x - cx;
    const sy = y - cy;
    if (sx < -30 || sx > 1310 || sy < -30 || sy > 750) continue;
    ctx.fillStyle = '#5a3a22';
    ctx.fillRect(sx - 3, sy - 2, 6, 12);
    ctx.fillStyle = '#256b3a';
    ctx.beginPath(); ctx.arc(sx, sy - 8, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2f7d46';
    ctx.beginPath(); ctx.arc(sx - r * 0.3, sy - 8 - r * 0.3, r * 0.6, 0, Math.PI * 2); ctx.fill();
  }

  // v2.2: the grandstand banner that used to sit along the start straight
  // ("MIRAGE LOOP  •  APEX DRIFT GP" strip) is REMOVED entirely. It was a
  // world-space strip, so in any shot near the line it landed at the bottom
  // of the frame — clipped at the left edge ("IRAGE LOOP"), colliding with
  // the lap-time panel, and sitting behind the HUD. Cited in ALL 6 v2.1
  // duels. The LAP banner already says the track name; the strip added
  // nothing. Grass stays clean there now.
}

function drawFinishLine(ctx, cam) {
  const p = trackPoint(0);
  const nx = -Math.sin(p.angle);
  const ny = Math.cos(p.angle);
  const tx = Math.cos(p.angle);
  const ty = Math.sin(p.angle);
  // Checkered band: 2 rows of 8 squares across the track width.
  const rows = 2;
  const cols = 10;
  const w = (TRACK_HALF_WIDTH * 2) / cols;
  const d = 14; // band depth along the track
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const lx = -TRACK_HALF_WIDTH + c * w;
      const ax = p.x + nx * lx + tx * (r * d - d);
      const ay = p.y + ny * lx + ty * (r * d - d);
      ctx.fillStyle = (r + c) % 2 === 0 ? '#111' : '#f8f8f8';
      ctx.save();
      ctx.translate(ax - cam.x, ay - cam.y);
      ctx.rotate(p.angle);
      ctx.fillRect(0, 0, d, w + 1);
      ctx.restore();
    }
  }
  // FINISH painted on the asphalt just after the line.
  ctx.save();
  ctx.translate(p.x + tx * 44 - cam.x, p.y + ty * 44 - cam.y);
  ctx.rotate(p.angle);
  ctx.fillStyle = '#f8f8f8';
  ctx.font = 'bold 30px "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('FINISH', 0, 10);
  ctx.restore();
  // Gantry beam across the track just PAST the line — v2.2: at progress
  // 0.022 (~165 world px past the line), not 0.010. At 0.010 the beam sat
  // ~25 px past the FINISH paint and its "APEX DRIFT" lettering crossed
  // the paint (cited in the v2.1 duels: the vertical text muddied the
  // checkered line). Now there is clean asphalt between the paint and the
  // beam, and the beam still sits on the start straight. The line itself
  // sits in the bottom-left corner, where a beam would lie diagonally
  // across the cars: dark strip, yellow edge, APEX DRIFT lettered along
  // it, reading top-to-bottom.
  const gp = trackPoint(0.022);
  const gnx = -Math.sin(gp.angle);
  const gny = Math.cos(gp.angle);
  const gtx = Math.cos(gp.angle);
  const gty = Math.sin(gp.angle);
  ctx.save();
  ctx.translate(gp.x - cam.x, gp.y - cam.y);
  ctx.rotate(gp.angle);
  ctx.fillStyle = '#16181d';
  ctx.fillRect(-9, -TRACK_HALF_WIDTH - 14, 18, (TRACK_HALF_WIDTH + 14) * 2);
  ctx.fillStyle = '#ffe600';
  ctx.fillRect(-9, -TRACK_HALF_WIDTH - 14, 3, (TRACK_HALF_WIDTH + 14) * 2);
  ctx.fillRect(6, -TRACK_HALF_WIDTH - 14, 3, (TRACK_HALF_WIDTH + 14) * 2);
  ctx.rotate(Math.cos(gp.angle) >= 0 ? Math.PI / 2 : -Math.PI / 2);
  ctx.fillStyle = '#ffe600';
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('A P E X   D R I F T', 0, 5);
  ctx.restore();
  // Gantry posts at both edges.
  for (const side of [-1, 1]) {
    const px = p.x + nx * side * (TRACK_HALF_WIDTH + 14) - cam.x;
    const py = p.y + ny * side * (TRACK_HALF_WIDTH + 14) - cam.y;
    ctx.fillStyle = '#d8232a';
    ctx.fillRect(px - 5, py - 5, 10, 10);
  }
}

// Physical 3-2-1 brake boards beside the asphalt before each corner zone:
// yellow boards with a big black number, on the outside of the corner (left
// of the travel direction on this clockwise loop), with a post to the kerb.
function drawBrakeBoards(ctx, cam) {
  for (const zone of CORNER_ZONES) {
    for (let j = 3; j >= 1; j--) {
      const prog = zone.entry - (4 - j) * 0.012;
      const p = trackPoint(prog);
      const nx = -Math.sin(p.angle);
      const ny = Math.cos(p.angle);
      const bx = p.x + nx * (TRACK_HALF_WIDTH + 36);
      const by = p.y + ny * (TRACK_HALF_WIDTH + 36);
      const sx = bx - cam.x;
      const sy = by - cam.y;
      if (sx < -40 || sx > 1360 || sy < -40 || sy > 760) continue;
      // Post from the board down to the kerb.
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(p.x + nx * (TRACK_HALF_WIDTH + 4) - cam.x, p.y + ny * (TRACK_HALF_WIDTH + 4) - cam.y);
      ctx.stroke();
      // Board: yellow square, black border, number kept upright.
      let rot = p.angle;
      if (Math.cos(rot) < 0) rot += Math.PI;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(rot);
      ctx.fillStyle = '#ffe600';
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 3;
      ctx.fillRect(-14, -14, 28, 28);
      ctx.strokeRect(-14, -14, 28, 28);
      ctx.fillStyle = '#111';
      ctx.font = 'bold 22px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(j), 0, 1);
      ctx.restore();
      ctx.textBaseline = 'alphabetic';
    }
  }
}

// Minimap: track outline scaled into a box. Returns nothing; draws in place.
export function drawMinimap(ctx, x, y, w, h, cars) {
  const sx = w / WORLD.w;
  const sy = h / WORLD.h;
  const s = Math.min(sx, sy);
  const ox = x + (w - WORLD.w * s) / 2;
  const oy = y + (h - WORLD.h * s) / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(10,12,16,0.85)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 4) {
    const p = pts[i % SAMPLES];
    const px = ox + p[0] * s;
    const py = oy + p[1] * s;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.strokeStyle = '#9aa0aa';
  ctx.lineWidth = 4; // v2.1: was 3 — the outline must survive at 300 px
  ctx.stroke();
  // Finish tick.
  const f = pts[0];
  ctx.fillStyle = '#fff';
  ctx.fillRect(ox + f[0] * s - 3, oy + f[1] * s - 3, 6, 6);
  // Cars as dots; player larger with a white ring. v2.1: bigger dots (was
  // 3.5 / 5) so the pack reads at 300 px.
  for (const car of cars) {
    const px = ox + car.x * s;
    const py = oy + car.y * s;
    ctx.fillStyle = car.color;
    ctx.beginPath();
    ctx.arc(px, py, car.isPlayer ? 6 : 4.5, 0, Math.PI * 2);
    ctx.fill();
    if (car.isPlayer) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  ctx.restore();
}
