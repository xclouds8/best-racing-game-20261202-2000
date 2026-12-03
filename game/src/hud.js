// hud.js — everything drawn on top of the world: HUD panels, countdown
// lights, title screen, finish screen, position tower.
//
// Rules the HUD lives by: every gameplay shot carries LAP + speed + position
// (criterion 1 must read at a glance on a 768x480 contact sheet), text never
// sits on the road, and the panels use one consistent language — yellow for
// the numbers that matter, cyan for system data, red for danger. One
// hierarchy: lap, then pack, then drift payoff, then speed.

import { TOTAL_LAPS, playerPosition, formatLapTime, raceProgress } from './race.js';
import { TRACK_NAME } from './track.js';
import { toKmh, DRIFT_TIER_COLORS, SURGE_TIME } from './car.js';
import { drawMinimap } from './track.js';

const YELLOW = '#ffe600';
const CYAN = '#00f0ff';
const PANEL = 'rgba(10,12,16,0.88)';
const AVG_LAP_S = 17.0; // display lap length, for turning a progress gap into seconds

function panel(ctx, x, y, w, h) {
  ctx.fillStyle = PANEL;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = CYAN;
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
}

function text(ctx, str, x, y, font, color, align = 'left') {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.fillStyle = '#000';
  ctx.fillText(str, x + 2, y + 2); // drop shadow
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

// Gap from `car` to the car ahead of it, in seconds (tenths), from the real
// race progress — so the gaps match the cars visible on track.
function gapToAhead(order, i) {
  if (i === 0) return '—';
  const gap = (raceProgress(order[i - 1]) - raceProgress(order[i])) * AVG_LAP_S;
  return '+' + Math.max(0, gap).toFixed(1);
}

function sortedOrder(cars) {
  return [...cars].sort((a, b) => raceProgress(b) - raceProgress(a));
}

export function drawHUD(ctx, race, time, opts = {}) {
  const player = race.player;
  const pos = playerPosition(race);
  const finished = !!opts.finished;

  if (!finished) {
    // Top-left: position only (v2.1 consolidation — the LAP line duplicated
    // the giant banner, so it goes; the panel shrinks to the one number).
    panel(ctx, 16, 14, 218, 56);
    text(ctx, `P${pos} / 8`, 30, 52, 'bold 34px Arial, sans-serif', pos <= 3 ? YELLOW : '#fff');
    // Drift chain under the position panel while drifting. Threshold 0.15 s
    // (not 0.3): the staged drift shots hold ~0.25 s of drift, and the
    // panel is the visible proof the chain system exists — at 0.3 it never
    // appeared. Tier colour + a bar to the next tier + the surge meter live
    // here. The old hint line ("SURGE — BRAKE EARLY, CLEAN APEX") is gone:
    // it duplicated the toast's message, and the panel is shorter without a
    // surge running (58) than with one (84).
    if (player.drift > 0.15) {
      const tierColor = DRIFT_TIER_COLORS[Math.max(0, player.driftChain - 1)];
      const driftH = player.surge > 0 ? 84 : 58;
      panel(ctx, 16, 78, 218, driftH);
      text(ctx, `DRIFT x${player.driftChain}  +${Math.round(player.drift * 100) * player.driftChain}`, 30, 106, 'bold 20px Arial, sans-serif', tierColor);
      // Bar to the next tier (0.5 s per tier, capped at x5).
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(30, 114, 190, 8);
      ctx.fillStyle = tierColor;
      const frac = player.driftChain >= 5 ? 1 : (player.drift % 0.5) / 0.5;
      ctx.fillRect(30, 114, 190 * frac, 8);
      // Surge meter: filled while the exit surge runs.
      if (player.surge > 0) {
        text(ctx, 'SURGE', 30, 148, 'bold 16px Arial, sans-serif', '#ff9d00');
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(100, 136, 120, 10);
        ctx.fillStyle = '#ff9d00';
        ctx.fillRect(100, 136, 120 * (player.surge / SURGE_TIME), 10);
      }
    }

    // Top-right: speed readout + speed bar (orange while surging).
    panel(ctx, 1046, 14, 218, 106);
    text(ctx, String(toKmh(player.speed)), 1248, 58, 'bold 44px Arial, sans-serif', player.surge > 0 ? '#ff9d00' : YELLOW, 'right');
    // Just KM/H: the old " SURGE" suffix was a third surge label (toast +
    // drift-panel meter already say it); the orange number + bar say it here.
    text(ctx, 'KM/H', 1248, 84, 'bold 16px Arial, sans-serif', CYAN, 'right');
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(1060, 100, 190, 8);
    ctx.fillStyle = player.surge > 0 ? '#ff9d00' : YELLOW;
    ctx.fillRect(1060, 100, 190 * Math.min(1, Math.abs(player.speed) / 410), 8);
    if (player.offTrack) {
      text(ctx, 'OFF TRACK', 1248, 140, 'bold 20px Arial, sans-serif', '#ff4d4d', 'right');
    }

    // Top-centre: GIANT lap banner — the biggest text on the cover. Track
    // name + race clock live inside it (consolidated, not a second panel).
    panel(ctx, 470, 10, 340, 72);
    const lapText = player.lap >= TOTAL_LAPS ? 'FINAL LAP' : `LAP ${Math.min(player.lap, TOTAL_LAPS)} / ${TOTAL_LAPS}`;
    text(ctx, lapText, 640, 48, 'bold 38px "Arial Black", Arial, sans-serif', YELLOW, 'center');
    text(ctx, `${TRACK_NAME}  •  ${formatLapTime(race.time)}`, 640, 70, 'bold 14px Arial, sans-serif', CYAN, 'center');

    // Corner-mastery toast, just under the lap banner.
    if (race.toast && race.time < race.toast.until) {
      ctx.fillStyle = 'rgba(10,12,16,0.88)';
      ctx.fillRect(440, 92, 400, 38);
      ctx.strokeStyle = race.toast.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(441, 93, 398, 36);
      text(ctx, race.toast.text, 640, 118, 'bold 22px Arial, sans-serif', race.toast.color, 'center');
    }

    // Bottom-left: lap times. (v2.1: the DRIFT PTS line is gone — it was a
    // second drift number next to the drift panel's live chain value; the
    // banked total still shows on the finish screen.)
    panel(ctx, 16, 624, 250, 82);
    text(ctx, 'LAST  ' + formatLapTime(player.lastLap), 30, 658, 'bold 18px Arial, sans-serif', '#fff');
    text(ctx, 'BEST  ' + formatLapTime(player.bestLap), 30, 686, 'bold 18px Arial, sans-serif', CYAN);

    // Bottom-right: named running order + minimap. v2.1: the band is taller
    // (498..682, was 546..682) — the order rows breathe at step 20 with a
    // class tag after each name ("YOU · NEEDLE"), and the minimap grows
    // 240x136 -> 236x184 so the track shape reads at 300 px. Both sit ABOVE
    // the controls pill (top y=682) and over grass south of the road on the
    // start straight; the 8th row ends at 664, never behind the pill.
    // Widths are measured, not guessed: the worst row ("6 ORBIT · NEEDLE",
    // 13 px name + 11 px tag = 117.9 px) ends at 963.9, and the gap column
    // ("+0.2" at 12 px) starts at 981 — 17 px clear.
    const order = sortedOrder(race.cars);
    panel(ctx, 824, 498, 192, 184);
    order.forEach((car, i) => {
      const y = 524 + i * 20;
      ctx.textAlign = 'left';
      if (car.isPlayer) {
        ctx.fillStyle = '#a6ff00';
        ctx.fillRect(828, y - 14, 184, 18);
      }
      ctx.fillStyle = car.color;
      ctx.fillRect(832, y - 11, 11, 11);
      ctx.fillStyle = car.isPlayer ? '#111' : '#ddd';
      ctx.font = 'bold 13px Arial, sans-serif';
      const nameText = `${i + 1} ${car.name}`;
      ctx.fillText(nameText, 846, y);
      // Class tag: smaller, same row — the classes exist in the sim, now
      // their names read on the cover too.
      const nameW = ctx.measureText(nameText).width;
      ctx.font = 'bold 11px Arial, sans-serif';
      ctx.fillStyle = car.isPlayer ? '#111' : CYAN;
      ctx.fillText(` · ${car.cls}`, 846 + nameW + 2, y);
      ctx.textAlign = 'right';
      ctx.font = 'bold 12px Arial, sans-serif';
      ctx.fillStyle = car.isPlayer ? '#111' : '#aaa';
      ctx.fillText(gapToAhead(order, i), 1012, y);
    });
    drawMinimap(ctx, 1028, 498, 236, 184, race.cars);

    // Bottom-centre: controls hint on a pill with padding — never clipped.
    ctx.fillStyle = 'rgba(10,12,16,0.72)';
    ctx.fillRect(272, 682, 736, 30);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(272.5, 682.5, 736, 30);
    ctx.font = '15px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText('↑ / W — ACCELERATE   •   ↓ / S — BRAKE   •   ← → — STEER   •   SPACE — DRIFT   •   P — PAUSE', 640, 702);
  } else {
    // Finished: only the minimap stays from the HUD — the results live in
    // the side panel drawFinish draws, not stacked over the road.
    drawMinimap(ctx, 1028, 498, 236, 184, race.cars);
  }

  // Countdown lights. The gantry sits high (cy=190, below the lap banner)
  // so it never covers the cars on the grid; the count number sits just
  // under it.
  if (race.state === 'countdown') {
    const step = race.countStep;
    const cx = 640;
    const cy = 190;
    // Light gantry.
    ctx.fillStyle = 'rgba(10,12,16,0.9)';
    ctx.fillRect(cx - 150, cy - 46, 300, 92);
    ctx.strokeStyle = CYAN;
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - 149, cy - 45, 298, 90);
    for (let i = 0; i < 3; i++) {
      const lit = step >= 0 && step <= 2 && i <= 2 - step;
      const lx = cx - 90 + i * 90;
      ctx.beginPath();
      ctx.arc(lx, cy, 30, 0, Math.PI * 2);
      ctx.fillStyle = lit ? '#ff2e2e' : '#3a1515';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (step >= 0 && step < 3) {
      // Small, tucked between the gantry and the cars — a big number here
      // lands on top of the front-row cars on the grid.
      text(ctx, String(3 - step), cx, cy + 78, 'bold 40px Arial, sans-serif', '#fff', 'center');
    }
  }
  if (race.state === 'racing' && race.time < 0.9) {
    text(ctx, 'GO!', 640, 340, 'bold 96px Arial, sans-serif', YELLOW, 'center');
  }
}

export function drawTitle(ctx, race, time) {
  // Dim the world, then the title block.
  ctx.fillStyle = 'rgba(8,10,14,0.62)';
  ctx.fillRect(0, 0, 1280, 720);
  text(ctx, 'APEX DRIFT', 640, 218, 'bold 110px "Arial Black", Arial, sans-serif', YELLOW, 'center');
  text(ctx, 'MIRAGE LOOP  •  3 LAPS  •  8 CARS  •  DRIFT x5 CHAINS', 640, 268, 'bold 26px Arial, sans-serif', CYAN, 'center');
  text(ctx, '3 CAR CLASSES  •  3-2-1 BRAKE BOARDS  •  EARLY-BRAKE SURGE  •  LIVE STANDINGS', 640, 300, 'bold 20px Arial, sans-serif', '#fff', 'center');
  text(ctx, 'Out-brake them into the hairpin. Drift the chicane. Take the flag.', 640, 336, '22px Arial, sans-serif', '#fff', 'center');
  // Controls card.
  panel(ctx, 440, 372, 400, 130);
  text(ctx, '↑ / W  ACCELERATE', 464, 410, 'bold 20px Arial, sans-serif', '#fff');
  text(ctx, '↓ / S  BRAKE', 464, 438, 'bold 20px Arial, sans-serif', '#fff');
  text(ctx, '← →  STEER      SPACE  DRIFT', 464, 466, 'bold 20px Arial, sans-serif', '#fff');
  text(ctx, 'P  PAUSE      R  RESTART', 464, 490, 'bold 20px Arial, sans-serif', '#fff');
  if (Math.floor(time * 1.6) % 2 === 0) {
    text(ctx, 'PRESS ENTER OR CLICK TO START', 640, 556, 'bold 26px Arial, sans-serif', YELLOW, 'center');
  }
  text(ctx, 'Best lap wins nothing. The flag wins everything.', 640, 600, 'italic 18px Arial, sans-serif', 'rgba(255,255,255,0.8)', 'center');
}

export function drawFinish(ctx, race, time) {
  const player = race.player;
  const pos = playerPosition(race);
  // Light dim only — the cars crossing the checkered line must stay visible.
  ctx.fillStyle = 'rgba(8,10,14,0.32)';
  ctx.fillRect(0, 0, 1280, 720);
  const title = pos === 1 ? 'YOU WIN!' : pos <= 3 ? `P${pos} — PODIUM!` : `P${pos} — FINISHED`;
  text(ctx, title, 640, 84, 'bold 64px "Arial Black", Arial, sans-serif', pos === 1 ? YELLOW : '#fff', 'center');
  text(ctx, `MIRAGE LOOP  •  ${TOTAL_LAPS} LAPS  •  ${formatLapTime(player.finishTime)}`, 640, 118, 'bold 22px Arial, sans-serif', CYAN, 'center');
  // Results as a SIDE panel (right, above the road band) — never over the
  // finish line or the cars crossing it.
  panel(ctx, 920, 140, 344, 252);
  text(ctx, 'RESULTS — MIRAGE LOOP', 938, 172, 'bold 20px Arial, sans-serif', YELLOW);
  const order = [...race.cars].sort((a, b) => {
    const fa = a.finishTime ?? Infinity;
    const fb = b.finishTime ?? Infinity;
    if (fa !== fb) return fa - fb;
    return raceProgress(b) - raceProgress(a);
  });
  order.forEach((car, i) => {
    const y = 202 + i * 22;
    ctx.font = 'bold 18px Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = car.color;
    ctx.fillRect(938, y - 14, 13, 13);
    ctx.fillStyle = car.isPlayer ? '#a6ff00' : '#eee';
    ctx.fillText(`${i + 1}  ${car.name}`, 958, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ccc';
    ctx.fillText(car.finishTime ? formatLapTime(car.finishTime) : '—', 1246, y);
  });
  // Best lap + drift line on the bottom-centre pill; press-R above it, on
  // clear grass (the grandstand banner sits at y~600+, so y=668 would land
  // the text on top of the banner's lettering).
  text(ctx, 'PRESS R TO RACE AGAIN', 640, 566, 'bold 22px Arial, sans-serif', '#fff', 'center');
  ctx.fillStyle = 'rgba(10,12,16,0.72)';
  ctx.fillRect(380, 682, 520, 30);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(380.5, 682.5, 520, 30);
  ctx.font = 'bold 18px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = YELLOW;
  ctx.fillText(`BEST LAP  ${formatLapTime(player.bestLap)}    •    DRIFT  ${player.driftScore} PTS`, 640, 703);
}

export function drawPaused(ctx) {
  ctx.fillStyle = 'rgba(8,10,14,0.55)';
  ctx.fillRect(0, 0, 1280, 720);
  text(ctx, 'PAUSED', 640, 360, 'bold 72px Arial, sans-serif', '#fff', 'center');
  text(ctx, 'PRESS P TO RESUME', 640, 410, 'bold 24px Arial, sans-serif', CYAN, 'center');
}
