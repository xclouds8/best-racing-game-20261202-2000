# APEX DRIFT — Mirage Loop

[![make.fun](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/c/best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/xclouds8/best-racing-game-20261202-2000/rank.svg)](https://make.fun/c/best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/xclouds8/best-racing-game-20261202-2000/reward.svg)](https://make.fun/c/best-racing-game-20261202-2000)

A complete 2D top-down racing game for the [make.fun best-racing-game-20261202-2000 bounty](https://make.fun/c/best-racing-game-20261202-2000): 3 laps of the Mirage Loop against 7 AI rivals, with braking zones that reward early braking, drift chains through the hairpin and chicane, and a chequered finish that means something.

## Play

Open `game/index.html` in a desktop browser (or `node serve.ts` and visit http://localhost:8080). No build step, no network.

- **↑ / W** accelerate · **↓ / S** brake · **← →** steer · **SPACE** drift (handbrake) · **P** pause · **R** restart
- 8 cars, 3 laps, live positions, lap times, drift score, minimap
- Countdown lights, GO, chequered finish, results table

## Structure

- `game/src/track.js` — the Mirage Loop spline, kerbs, finish line, minimap
- `game/src/car.js` — car physics, drift, AI driving, car drawing, 3 car classes (NEEDLE/BRICK/WASP)
- `game/src/race.js` — race states, positions, skid marks, smoke, camera
- `game/src/hud.js` — HUD panels, countdown, title and finish screens
- `game/src/audio.js` — synthesised engine, skid and jingle (WebAudio, no files)
- `game/src/main.js` — boot, loop, input, staged screenshots (`?shot=`)
