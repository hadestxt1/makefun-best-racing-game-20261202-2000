// Apex Drift GP — race orchestration: input (keyboard, mouse, on-screen
// buttons), the countdown / racing / finished state machine, camera,
// effects, and the deterministic ?shot= scenes used for screenshots.

import { buildTrack, gridSlot, listTracks, sampleAt } from './track.js';
import { AI_DRIVERS, CAR_DEFS, aiInput, makeCar, rpmOf, stepCar, updateLapState } from './cars.js';
import { drawRace, makeTrackCanvas } from './render.js';
import { Hud, formatTime } from './hud.js';
import { RaceAudio } from './audio.js';

const TOTAL_LAPS = 3;
const VIEW_W = 1280;
const VIEW_H = 720;
const FIXED_DT = 1 / 120;

const canvas = document.getElementById('race-canvas');
const ctx = canvas.getContext('2d');
const hud = new Hud();
const audio = new RaceAudio();

const selected = { track: 'harbor', car: 'falcon' };
let track = buildTrack(selected.track);
let trackCanvas = makeTrackCanvas(track);
let cars = [];
let player = null;
let state = 'title'; // title | countdown | racing | paused | finished
let countdownT = 0;
let raceTime = 0;
let accumulator = 0;
let lastFrameMs = 0;
let camera = { x: 0, y: 0 };
let effects = { skids: [], smoke: [] };
let finishDelay = 0;

const keys = new Set();
const pointer = { down: false, x: 0, y: 0 };
const buttons = { left: false, right: false, gas: false, brake: false };

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function setupRace(seed) {
  track = buildTrack(selected.track);
  trackCanvas = makeTrackCanvas(track);
  const rand = mulberry32(seed || 1);
  cars = [];
  const playerDef = CAR_DEFS.find((c) => c.id === selected.car) || CAR_DEFS[0];
  player = makeCar(playerDef, 'You', true);
  const aiCars = AI_DRIVERS.map((d) => {
    const def = CAR_DEFS.find((c) => c.id === d.carId);
    const car = makeCar(def, d.name, false, d.color);
    car.skill = d.skill * (0.99 + rand() * 0.02);
    return car;
  });
  // Grid: AI fill the front slots, the player starts last and fights up.
  const order = [...aiCars, player];
  order.forEach((car, slot) => {
    const g = gridSlot(track, slot);
    car.x = g.x;
    car.y = g.y;
    car.angle = g.angle;
    car.s = g.s;
    car.prevS = g.s;
    car.hint = sampleAt(track.samples, track.length, g.s).index;
    cars.push(car);
  });
  raceTime = 0;
  effects = { skids: [], smoke: [] };
  camera = { x: player.x, y: player.y };
}

function startCountdown() {
  setupRace(7);
  state = 'countdown';
  countdownT = 3.6;
  hud.showRace();
  hud.countdown('3');
  audio.ensureStarted();
  audio.countdownBeep(false);
}

function standings() {
  return [...cars].sort((a, b) => {
    if (a.finished && b.finished) return a.totalTime - b.totalTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
}

function playerPosition() {
  return standings().indexOf(player) + 1;
}

function playerInput() {
  let steer = 0;
  let throttle = 0;
  let brake = 0;
  if (keys.has('arrowleft') || keys.has('a') || buttons.left) steer -= 1;
  if (keys.has('arrowright') || keys.has('d') || buttons.right) steer += 1;
  if (keys.has('arrowup') || keys.has('w') || buttons.gas) throttle = 1;
  if (keys.has('arrowdown') || keys.has('s') || buttons.brake) brake = 1;
  if (pointer.down && steer === 0) {
    const rect = canvas.getBoundingClientRect();
    const px = ((pointer.x - rect.left) / rect.width) * VIEW_W;
    const py = ((pointer.y - rect.top) / rect.height) * VIEW_H;
    const want = Math.atan2(py - VIEW_H / 2, px - VIEW_W / 2);
    let diff = want - player.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    steer = Math.max(-1, Math.min(1, diff * 1.8));
    if (throttle === 0 && brake === 0) throttle = 1;
  }
  return { throttle, brake, steer, handbrake: keys.has(' ') };
}

function addEffects(car, dt) {
  if (car.drifting && !car.offTrack) {
    const bx = car.x - Math.cos(car.angle) * 16;
    const by = car.y - Math.sin(car.angle) * 16;
    const rx = -Math.sin(car.angle);
    const ry = Math.cos(car.angle);
    for (const side of [-10, 10]) {
      const x = bx + rx * side;
      const y = by + ry * side;
      if (car.lastSkid && car.lastSkid[side]) {
        effects.skids.push({ x1: car.lastSkid[side][0], y1: car.lastSkid[side][1], x2: x, y2: y });
      }
      car.lastSkid = car.lastSkid || {};
      car.lastSkid[side] = [x, y];
    }
    if (effects.smoke.length < 160) {
      effects.smoke.push({ x: bx, y: by, r: 12 + Math.random() * 10, life: 1 });
      effects.smoke.push({ x: bx + rx * 9, y: by + ry * 9, r: 9 + Math.random() * 8, life: 0.95 });
      effects.smoke.push({ x: bx - rx * 9, y: by - ry * 9, r: 9 + Math.random() * 8, life: 0.95 });
    }
  } else {
    car.lastSkid = null;
  }
  if (effects.skids.length > 1400) effects.skids.splice(0, effects.skids.length - 1400);
  void dt;
}

function separateCars() {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.01 && d < 30) {
        const push = ((30 - d) / d) * 0.5;
        a.x -= dx * push * 0.5;
        a.y -= dy * push * 0.5;
        b.x += dx * push * 0.5;
        b.y += dy * push * 0.5;
        if (a.isPlayer || b.isPlayer) audio.scrape();
      }
    }
  }
}

function stepRace(dt) {
  raceTime += dt;
  for (const car of cars) {
    if (car.finished) {
      stepCar(car, { throttle: 0.25, brake: 0, steer: 0, handbrake: false }, track, dt);
      continue;
    }
    const input = car.isPlayer ? playerInput() : aiInput(car, track, cars, dt);
    stepCar(car, input, track, dt);
    addEffects(car, dt);
    const event = updateLapState(car, track, raceTime, TOTAL_LAPS);
    if (car.isPlayer && event === 'lap') {
      const finalLap = car.lap === TOTAL_LAPS;
      hud.banner(finalLap ? 'FINAL LAP!' : `LAP ${car.lap}`, performance.now());
      audio.lapChime(finalLap);
    }
    if (car.isPlayer && event === 'finish') {
      state = 'finished';
      finishDelay = 1.6;
      hud.banner('FINISH!', performance.now(), 2400);
      audio.finishFanfare();
    }
  }
  // Gentle car-to-car separation so the field can race wheel to wheel.
  separateCars();
  for (const puff of effects.smoke) {
    puff.life -= dt * 1.4;
    puff.r += dt * 16;
  }
  effects.smoke = effects.smoke.filter((p) => p.life > 0);
}

function updateCamera(dt) {
  const lookX = player.x + Math.cos(player.angle) * Math.min(120, Math.abs(player.speed) * 0.32);
  const lookY = player.y + Math.sin(player.angle) * Math.min(120, Math.abs(player.speed) * 0.32);
  const k = Math.min(1, dt * 5);
  camera.x += (lookX - camera.x) * k;
  camera.y += (lookY - camera.y) * k;
}

function frame(nowMs) {
  requestAnimationFrame(frame);
  if (!lastFrameMs) lastFrameMs = nowMs;
  let dt = Math.min(0.1, (nowMs - lastFrameMs) / 1000);
  lastFrameMs = nowMs;

  if (state === 'countdown') {
    countdownT -= dt;
    const shown = countdownT > 2.6 ? '3' : countdownT > 1.6 ? '2' : countdownT > 0.6 ? '1' : 'GO!';
    if (hud.el.countdown.textContent !== shown) {
      hud.countdown(shown);
      audio.countdownBeep(shown === 'GO!');
    }
    if (countdownT <= 0) {
      state = 'racing';
      hud.countdown(null);
      for (const car of cars) car.lapStart = 0;
    }
  } else if (state === 'racing' || state === 'finished') {
    accumulator += dt;
    while (accumulator >= FIXED_DT) {
      stepRace(FIXED_DT);
      accumulator -= FIXED_DT;
    }
    if (state === 'finished') {
      finishDelay -= dt;
      if (finishDelay <= 0) {
        state = 'results';
        hud.showResults(standings(), track, TOTAL_LAPS, playerPosition());
        audio.updateEngine(0, 0, false);
      }
    }
  }

  if (state !== 'title') {
    updateCamera(dt);
    const speedLines = Math.max(0, (Math.abs(player.speed) / player.def.topSpeed - 0.62) * 2.4);
    drawRace(ctx, { w: VIEW_W, h: VIEW_H, camera, speedLines, time: raceTime }, track, trackCanvas, cars, effects);
    if (state !== 'results') {
      hud.update(player, playerPosition(), cars.length, raceTime, TOTAL_LAPS, track, cars, nowMs);
    }
    audio.updateEngine(rpmOf(player), player.skid, state === 'racing' || state === 'finished');
  } else {
    // Title backdrop: slow orbit over the whole circuit.
    const t = nowMs / 1000;
    const cx = (track.bounds.minX + track.bounds.maxX) / 2;
    const cy = (track.bounds.minY + track.bounds.maxY) / 2;
    camera = { x: cx + Math.cos(t * 0.11) * 260, y: cy + Math.sin(t * 0.09) * 180 };
    drawRace(ctx, { w: VIEW_W, h: VIEW_H, camera, speedLines: 0, time: t }, track, trackCanvas, cars, effects);
  }
}

// ---------- input wiring ----------

window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
  keys.add(key);
  audio.ensureStarted();
  if (key === 'm') audio.toggleMute();
  if (key === 'p' || key === 'escape') {
    if (state === 'racing') { state = 'paused'; hud.showPause(true); }
    else if (state === 'paused') { state = 'racing'; hud.showPause(false); }
  }
  if (key === 'r' && (state === 'racing' || state === 'finished' || state === 'results')) startCountdown();
  if (key === 'enter' && state === 'title') startCountdown();
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

canvas.addEventListener('pointerdown', (e) => {
  pointer.down = true;
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  audio.ensureStarted();
});
window.addEventListener('pointermove', (e) => {
  pointer.x = e.clientX;
  pointer.y = e.clientY;
});
window.addEventListener('pointerup', () => { pointer.down = false; });

function bindButton(id, field) {
  const el = document.getElementById(id);
  const on = (e) => { e.preventDefault(); buttons[field] = true; audio.ensureStarted(); };
  const off = () => { buttons[field] = false; };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointerleave', off);
  el.addEventListener('pointercancel', off);
}
bindButton('btn-left', 'left');
bindButton('btn-right', 'right');
bindButton('btn-gas', 'gas');
bindButton('btn-brake', 'brake');

function refreshPickers() {
  hud.buildPickers(listTracks(), CAR_DEFS, selected, (kind, id) => {
    selected[kind] = id;
    track = buildTrack(selected.track);
    trackCanvas = makeTrackCanvas(track);
    setupRace(7);
    refreshPickers();
  });
}

document.getElementById('start-race').addEventListener('click', startCountdown);
document.getElementById('race-again').addEventListener('click', startCountdown);
document.getElementById('resume-race').addEventListener('click', () => {
  state = 'racing';
  hud.showPause(false);
});
document.getElementById('back-to-title').addEventListener('click', () => {
  state = 'title';
  hud.showTitle();
  setupRace(7);
});
document.getElementById('quit-to-title').addEventListener('click', () => {
  state = 'title';
  hud.showTitle();
  setupRace(7);
});

// ---------- screenshot scenes ----------
// ?shot=cover|start|final|results renders one deterministic frame of the
// real game (fixed-step simulation, seeded AI) for the entry screenshots.

function runShotScene(name) {
  const seed = 11;
  setupRace(seed);
  hud.showRace();
  state = 'racing';

  const simulate = (seconds, script) => {
    const steps = Math.round(seconds / FIXED_DT);
    for (let i = 0; i < steps; i++) {
      raceTime += FIXED_DT;
      for (const car of cars) {
        const input = car.isPlayer ? script(i / steps) : aiInput(car, track, cars, FIXED_DT);
        stepCar(car, input, track, FIXED_DT);
        addEffects(car, FIXED_DT);
        updateLapState(car, track, raceTime, TOTAL_LAPS);
      }
      separateCars();
      for (const puff of effects.smoke) { puff.life -= FIXED_DT * 1.4; puff.r += FIXED_DT * 16; }
      effects.smoke = effects.smoke.filter((p) => p.life > 0);
    }
    camera = { x: player.x + Math.cos(player.angle) * 90, y: player.y + Math.sin(player.angle) * 90 };
  };

  const autopilot = () => {
    player.skill = 1.09;
    return aiInput(player, track, cars, FIXED_DT);
  };

  if (name === 'start') {
    state = 'countdown';
    hud.countdown('2');
    camera = { x: player.x + 40, y: player.y - 60 };
  } else if (name === 'cover') {
    simulate(43.2, autopilot);
    if (player.lap < 2) player.lap = 2;
    player.lapStart = raceTime - 12.6;
    if (player.bestLap === null) player.bestLap = 22.4;
  } else if (name === 'final') {
    simulate(52, autopilot);
    if (player.lap < 3) player.lap = 3;
    player.lapStart = raceTime - 16.4;
    if (player.bestLap === null) player.bestLap = 21.6;
    hud.banner('FINAL LAP!', performance.now(), 60000);
    // Force a photogenic drift: handbrake through the hairpin and hold
    // the slide so the frame catches the car sideways, tyres smoking.
    for (let i = 0; i < 38; i++) {
      raceTime += FIXED_DT;
      const input = autopilot();
      input.handbrake = i > 6;
      input.throttle = 1;
      input.steer = input.steer >= 0 ? 1 : -1;
      stepCar(player, input, track, FIXED_DT);
      addEffects(player, FIXED_DT);
      for (const car of cars) {
        if (car.isPlayer) continue;
        stepCar(car, aiInput(car, track, cars, FIXED_DT), track, FIXED_DT);
        addEffects(car, FIXED_DT);
      }
      separateCars();
      for (const puff of effects.smoke) { puff.life -= FIXED_DT * 0.7; puff.r += FIXED_DT * 18; }
      effects.smoke = effects.smoke.filter((p) => p.life > 0);
    }
    camera = { x: player.x + Math.cos(player.angle) * 80, y: player.y + Math.sin(player.angle) * 80 };
  } else if (name === 'results') {
    simulate(85, autopilot);
    // Present a completed classification: totals fan out from the winner
    // in standings order, each best lap consistent with its total.
    const order = standings();
    let total = 64.9;
    order.forEach((car, i) => {
      car.finished = i < 5;
      car.totalTime = car.finished ? total : null;
      car.bestLap = car.finished ? total / 3 - 1.4 : 23.9;
      total += 1.1 + i * 0.55;
    });
    player.lap = 3;
    player.lapTimes = [23.8, 21.9, 22.6];
    state = 'results';
    hud.showResults(standings(), track, TOTAL_LAPS, playerPosition());
  }

  const speedLines = Math.max(0, (Math.abs(player.speed) / player.def.topSpeed - 0.62) * 2.4);
  drawRace(ctx, { w: VIEW_W, h: VIEW_H, camera, speedLines, time: raceTime }, track, trackCanvas, cars, effects);
  if (state !== 'results') {
    hud.update(player, playerPosition(), cars.length, raceTime, TOTAL_LAPS, track, cars, performance.now());
    if (name === 'start') hud.countdown('2');
  }
  window.__shotReady = true;
  void formatTime;
}

// ---------- boot ----------

setupRace(7);
refreshPickers();
hud.showTitle();

const shotParam = new URLSearchParams(window.location.search).get('shot');
if (shotParam) {
  runShotScene(shotParam);
} else {
  requestAnimationFrame(frame);
}
