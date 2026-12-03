// Cars for Apex Drift GP: three player cars with distinct handling, the
// arcade physics step (grip, drift, off-track drag), and the AI drivers
// that follow the racing line and brake for corners.

import { nearestOnTrack, sampleAt, trackDelta } from './track.js';

export const CAR_DEFS = [
  {
    id: 'falcon', name: 'Falcon GT', desc: 'Balanced all-rounder. Forgiving everywhere.',
    color: '#ffd23f', accent: '#20264d',
    topSpeed: 330, accel: 210, grip: 7.2, turn: 2.9,
  },
  {
    id: 'viper', name: 'Viper S', desc: 'Fastest on the straights, loose in the hairpins.',
    color: '#ff5d73', accent: '#ffffff',
    topSpeed: 362, accel: 232, grip: 5.6, turn: 3.15,
  },
  {
    id: 'badger', name: 'Badger 4x4', desc: 'Glue-like grip and strong brakes. Slower flat-out.',
    color: '#37d67a', accent: '#12351f',
    topSpeed: 306, accel: 196, grip: 9.4, turn: 2.7,
  },
];

export const AI_DRIVERS = [
  { name: 'Mara Voss', carId: 'viper', color: '#ff5d73', skill: 0.985 },
  { name: 'Kenji Sato', carId: 'falcon', color: '#4da3ff', skill: 0.965 },
  { name: 'Lena Ortiz', carId: 'badger', color: '#37d67a', skill: 0.95 },
  { name: 'Tom Becker', carId: 'falcon', color: '#c792ff', skill: 0.93 },
  { name: 'Ivy Chen', carId: 'viper', color: '#ff9f43', skill: 0.915 },
];

export function makeCar(def, driverName, isPlayer, colorOverride) {
  return {
    def,
    driver: driverName,
    isPlayer: !!isPlayer,
    color: colorOverride || def.color,
    x: 0, y: 0, angle: 0, vx: 0, vy: 0,
    speed: 0, steerVisual: 0, drifting: false, offTrack: false,
    hint: 0, s: 0, lateral: 0,
    lap: 1, nextGate: 0, lapStart: 0, lapTimes: [], bestLap: null,
    totalTime: null, finished: false, progress: 0,
    wrongWay: false, skid: 0,
  };
}

const OFF_TRACK_DRAG = 2.6;
const OFF_TRACK_MAX = 120;

// One physics step. input: { throttle 0..1, brake 0..1, steer -1..1, handbrake bool }
export function stepCar(car, input, track, dt) {
  const def = car.def;

  const near = nearestOnTrack(track, car.x, car.y, car.hint);
  car.hint = near.index;
  car.s = near.s;
  car.lateral = near.lateral;
  car.offTrack = near.dist > track.width / 2;

  // Steering rotates the heading first; the velocity is then split into
  // forward/lateral parts in the NEW heading frame, so a hard turn leaves
  // real lateral slip for the grip model to bleed off (that slip is the
  // drift).
  const speedBefore = Math.hypot(car.vx, car.vy);
  const steerAuthority = Math.min(1, speedBefore / 60) * (1 - Math.min(0.45, speedBefore / (def.topSpeed * 2.4)));
  const reversing = (car.vx * Math.cos(car.angle) + car.vy * Math.sin(car.angle)) < 0;
  car.angle += input.steer * def.turn * steerAuthority * dt * (reversing ? -1 : 1);
  car.steerVisual += (input.steer - car.steerVisual) * Math.min(1, dt * 14);

  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  let fwd = car.vx * fx + car.vy * fy;
  let lat = car.vx * -fy + car.vy * fx;

  const grip = input.handbrake ? def.grip * 0.32 : def.grip;
  lat -= lat * Math.min(1, grip * dt);
  car.drifting = Math.abs(lat) > 36 && Math.abs(fwd) > 70;
  car.skid = car.drifting ? Math.min(1, Math.abs(lat) / 120) : Math.max(0, car.skid - dt * 3);

  if (input.throttle > 0) {
    const room = Math.max(0, 1 - fwd / def.topSpeed);
    fwd += def.accel * room * input.throttle * dt;
  }
  if (input.brake > 0) {
    if (fwd > 8) fwd -= 340 * input.brake * dt;
    else fwd = Math.max(-85, fwd - 130 * input.brake * dt);
  }
  fwd -= fwd * 0.22 * dt; // rolling + aero drag
  if (input.handbrake) fwd -= fwd * 0.7 * dt;

  if (car.offTrack) {
    fwd -= fwd * OFF_TRACK_DRAG * dt;
    if (fwd > OFF_TRACK_MAX) fwd = Math.max(OFF_TRACK_MAX, fwd - 260 * dt);
    lat -= lat * Math.min(1, 3.2 * dt);
  }

  const nfx = Math.cos(car.angle);
  const nfy = Math.sin(car.angle);
  car.vx = nfx * fwd + -nfy * lat;
  car.vy = nfy * fwd + nfx * lat;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.speed = fwd;

  const after = nearestOnTrack(track, car.x, car.y, car.hint);
  car.hint = after.index;
  car.s = after.s;
  car.lateral = after.lateral;
  car.offTrack = after.dist > track.width / 2;
  car.progress = (car.lap - 1) * track.length + car.s;
  car.wrongWay = Math.abs(car.speed) > 30 && trackDelta(track.length, car.s, car.s + 1) >= 0
    && Math.cos(car.angle - after.angle) < -0.55;
}

// Lap validation: the three checkpoint gates must be crossed in order
// before the finish line starts a new lap. Returns 'gate', 'lap',
// 'finish' or null.
export function updateLapState(car, track, raceTime, totalLaps) {
  if (car.finished) return null;
  const prevS = car.prevS === undefined ? car.s : car.prevS;
  const crossed = (target) => {
    const d = trackDelta(track.length, prevS, car.s);
    const t = trackDelta(track.length, prevS, target);
    return d > 0 && t > 0 && t <= d;
  };

  let event = null;
  if (car.nextGate < track.gates.length) {
    if (crossed(track.gates[car.nextGate].s)) {
      car.nextGate += 1;
      event = 'gate';
    }
  } else if (crossed(0)) {
    const lapTime = raceTime - car.lapStart;
    car.lapTimes.push(lapTime);
    if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
    car.nextGate = 0;
    car.lapStart = raceTime;
    if (car.lap >= totalLaps) {
      car.finished = true;
      car.totalTime = raceTime;
      event = 'finish';
    } else {
      car.lap += 1;
      event = 'lap';
    }
  }
  car.prevS = car.s;
  return event;
}

// AI driver: aims at a look-ahead point on the racing line (offset toward
// the inside of the coming corner), brakes when the corner ahead is tight,
// and eases off when a slower car blocks the line.
export function aiInput(car, track, allCars, dt) {
  const lookAhead = 60 + Math.abs(car.speed) * 0.55;
  const targetS = car.s + lookAhead;
  const ahead = sampleAt(track.samples, track.length, targetS);
  const inside = Math.max(-1, Math.min(1, (ahead.angle - car.angle) * 2.2));
  const lineOffset = -inside * track.width * 0.26;
  const tx = ahead.x + -ahead.ty * lineOffset;
  const ty = ahead.y + ahead.tx * lineOffset;

  let desired = Math.atan2(ty - car.y, tx - car.x);
  let diff = desired - car.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const steer = Math.max(-1, Math.min(1, diff * 2.4));

  const corner = sampleAt(track.samples, track.length, car.s + 130 + Math.abs(car.speed) * 0.5);
  const cornerSpeed = car.def.topSpeed * Math.max(0.34, 1 - corner.curve * 1.15) * (car.skill || 0.95);
  let throttle = 1;
  let brake = 0;
  if (car.speed > cornerSpeed + 12) { throttle = 0; brake = Math.min(1, (car.speed - cornerSpeed) / 90); }
  else if (car.speed > cornerSpeed - 25) throttle = 0.45;

  // Overtaking: a slower car on the line gets passed, not followed. Aim
  // for the side with more asphalt and keep the throttle in.
  let overtakeSteer = 0;
  for (const other of allCars) {
    if (other === car) continue;
    const dx = other.x - car.x;
    const dy = other.y - car.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 58) {
      const aheadDot = dx * Math.cos(car.angle) + dy * Math.sin(car.angle);
      const sideDot = dx * -Math.sin(car.angle) + dy * Math.cos(car.angle);
      if (aheadDot > 4) {
        const roomSide = car.lateral > 0 ? -1 : 1;
        overtakeSteer = (sideDot > 0 ? -1 : 1) * 0.75 + roomSide * 0.25;
        if (dist < 30 && car.speed > other.speed + 40) brake = Math.max(brake, 0.45);
        else throttle = Math.max(throttle, 0.8);
      }
    }
  }

  return { throttle, brake, steer: Math.max(-1, Math.min(1, steer + overtakeSteer)), handbrake: false };
}

export function speedKmh(car) {
  return Math.round(Math.abs(car.speed) * 0.62);
}

export function gearOf(car) {
  const kmh = speedKmh(car);
  if (car.speed < -4) return 'R';
  if (kmh < 3) return 'N';
  return String(Math.min(6, 1 + Math.floor(kmh / 38)));
}

export function rpmOf(car) {
  const kmh = speedKmh(car);
  const within = (kmh % 38) / 38;
  return Math.min(1, 0.18 + within * 0.82);
}
