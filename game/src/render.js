// Rendering for Apex Drift GP: the circuit is pre-drawn once onto an
// offscreen canvas (grass, asphalt, kerbs, finish line, scenery), then
// each frame blits the camera window and draws cars, skid marks, drift
// smoke and the minimap on top.

import { sampleAt } from './track.js';

const WORLD_PAD = 420;

export function makeTrackCanvas(track) {
  const { bounds } = track;
  const w = Math.ceil(bounds.maxX - bounds.minX + WORLD_PAD * 2);
  const h = Math.ceil(bounds.maxY - bounds.minY + WORLD_PAD * 2);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const ox = -bounds.minX + WORLD_PAD;
  const oy = -bounds.minY + WORLD_PAD;

  drawGround(ctx, track, w, h);
  drawAsphalt(ctx, track, ox, oy);
  drawKerbsAndLine(ctx, track, ox, oy);
  drawFinishLine(ctx, track, ox, oy);
  drawScenery(ctx, track, ox, oy);

  return { canvas, ox, oy, w, h };
}

function drawGround(ctx, track, w, h) {
  ctx.fillStyle = track.ground;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = track.groundAlt;
  const tile = 120;
  for (let y = 0; y < h / tile; y++) {
    for (let x = 0; x < w / tile; x++) {
      if ((x + y) % 2 === 0) ctx.fillRect(x * tile, y * tile, tile, tile);
    }
  }
}

function pathCenterline(ctx, track, ox, oy) {
  const s = track.samples;
  ctx.beginPath();
  ctx.moveTo(s[0].x + ox, s[0].y + oy);
  for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x + ox, s[i].y + oy);
  ctx.closePath();
}

function drawAsphalt(ctx, track, ox, oy) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  pathCenterline(ctx, track, ox, oy);
  ctx.strokeStyle = '#e8e8ec';
  ctx.lineWidth = track.width + 10;
  ctx.stroke();
  pathCenterline(ctx, track, ox, oy);
  ctx.strokeStyle = '#3a3f4a';
  ctx.lineWidth = track.width;
  ctx.stroke();
  pathCenterline(ctx, track, ox, oy);
  ctx.strokeStyle = '#434956';
  ctx.lineWidth = track.width - 14;
  ctx.stroke();
}

function drawKerbsAndLine(ctx, track, ox, oy) {
  // Red/white kerb blocks on the outside of corners.
  const s = track.samples;
  for (let i = 0; i < s.length; i += 3) {
    if (s[i].curve < 0.16) continue;
    const side = Math.sign(s[(i + 8) % s.length].angle - s[i].angle) || 1;
    const px = s[i].x + ox + -s[i].ty * side * (track.width / 2 + 3);
    const py = s[i].y + oy + s[i].tx * side * (track.width / 2 + 3);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(s[i].angle);
    ctx.fillStyle = (i / 3) % 2 === 0 ? '#d7263d' : '#f5f5f5';
    ctx.fillRect(-7, -4, 14, 8);
    ctx.restore();
  }
  // Dashed racing-line guide down the middle.
  ctx.save();
  pathCenterline(ctx, track, ox, oy);
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 3;
  ctx.setLineDash([18, 22]);
  ctx.stroke();
  ctx.restore();
}

function drawFinishLine(ctx, track, ox, oy) {
  const p = sampleAt(track.samples, track.length, 0);
  ctx.save();
  ctx.translate(p.x + ox, p.y + oy);
  ctx.rotate(p.angle);
  const half = track.width / 2;
  const cell = 12;
  for (let row = 0; row < 2; row++) {
    for (let y = -half; y < half; y += cell) {
      const colIndex = Math.round((y + half) / cell);
      ctx.fillStyle = (colIndex + row) % 2 === 0 ? '#111111' : '#ffffff';
      ctx.fillRect(-cell + row * cell, y, cell, cell);
    }
  }
  ctx.restore();
  // Start gantry posts.
  ctx.fillStyle = '#20264d';
  for (const side of [-1, 1]) {
    const gx = p.x + ox + -p.ty * side * (half + 14);
    const gy = p.y + oy + p.tx * side * (half + 14);
    ctx.beginPath();
    ctx.arc(gx, gy, 9, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawScenery(ctx, track, ox, oy) {
  // Deterministic scatter: trees/rocks placed by a seeded walk so the
  // picture is identical on every load.
  let seed = track.id === 'harbor' ? 1234567 : 7654321;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const { bounds } = track;
  for (let i = 0; i < 260; i++) {
    const x = bounds.minX - 260 + rand() * (bounds.maxX - bounds.minX + 520);
    const y = bounds.minY - 260 + rand() * (bounds.maxY - bounds.minY + 520);
    let minD = Infinity;
    for (let j = 0; j < track.samples.length; j += 6) {
      const dx = track.samples[j].x - x;
      const dy = track.samples[j].y - y;
      const d = dx * dx + dy * dy;
      if (d < minD) minD = d;
    }
    if (minD < (track.width / 2 + 42) ** 2) continue;
    if (track.id === 'harbor') {
      ctx.fillStyle = '#14532d';
      ctx.beginPath();
      ctx.arc(x + ox, y + oy, 13 + rand() * 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1d7a44';
      ctx.beginPath();
      ctx.arc(x + ox - 3, y + oy - 3, 8 + rand() * 6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#6e4525';
      ctx.beginPath();
      ctx.arc(x + ox, y + oy, 9 + rand() * 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#8a5a33';
      ctx.beginPath();
      ctx.arc(x + ox - 2, y + oy - 2, 5 + rand() * 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ---------- per-frame ----------

export function drawRace(ctx, view, track, trackCanvas, cars, effects) {
  const cam = view.camera;
  ctx.fillStyle = track.ground;
  ctx.fillRect(0, 0, view.w, view.h);
  ctx.drawImage(
    trackCanvas.canvas,
    cam.x - view.w / 2 + trackCanvas.ox,
    cam.y - view.h / 2 + trackCanvas.oy,
    view.w, view.h, 0, 0, view.w, view.h,
  );

  const toScreen = (x, y) => [x - cam.x + view.w / 2, y - cam.y + view.h / 2];

  ctx.strokeStyle = 'rgba(15,15,20,0.5)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (const mark of effects.skids) {
    const [x1, y1] = toScreen(mark.x1, mark.y1);
    const [x2, y2] = toScreen(mark.x2, mark.y2);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  for (const puff of effects.smoke) {
    const [x, y] = toScreen(puff.x, puff.y);
    ctx.fillStyle = `rgba(240,243,250,${0.5 * puff.life})`;
    ctx.beginPath();
    ctx.arc(x, y, puff.r, 0, Math.PI * 2);
    ctx.fill();
  }

  const sorted = [...cars].sort((a, b) => a.y - b.y);
  for (const car of sorted) {
    const [x, y] = toScreen(car.x, car.y);
    if (x < -80 || y < -80 || x > view.w + 80 || y > view.h + 80) continue;
    drawCar(ctx, car, x, y);
  }

  if (view.speedLines > 0.25) drawSpeedLines(ctx, view);
}

function drawCar(ctx, car, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(car.angle);

  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(2, 4, 24, 13, 0, 0, Math.PI * 2);
  ctx.fill();

  // Wheels
  ctx.fillStyle = '#14161c';
  const wheel = (wx, wy, steer) => {
    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(steer || 0);
    ctx.fillRect(-5, -3, 10, 6);
    ctx.restore();
  };
  wheel(14, -12, car.steerVisual * 0.45);
  wheel(14, 12, car.steerVisual * 0.45);
  wheel(-14, -12, 0);
  wheel(-14, 12, 0);

  // Body silhouette differs per model.
  ctx.fillStyle = car.color;
  ctx.beginPath();
  if (car.def.id === 'viper') {
    ctx.moveTo(24, 0);
    ctx.lineTo(10, -10);
    ctx.lineTo(-16, -11);
    ctx.lineTo(-22, -6);
    ctx.lineTo(-22, 6);
    ctx.lineTo(-16, 11);
    ctx.lineTo(10, 10);
  } else if (car.def.id === 'badger') {
    ctx.moveTo(20, -10);
    ctx.lineTo(22, 0);
    ctx.lineTo(20, 10);
    ctx.lineTo(-20, 11);
    ctx.lineTo(-22, 0);
    ctx.lineTo(-20, -11);
  } else {
    ctx.moveTo(22, -6);
    ctx.lineTo(16, -11);
    ctx.lineTo(-18, -11);
    ctx.lineTo(-22, -5);
    ctx.lineTo(-22, 5);
    ctx.lineTo(-18, 11);
    ctx.lineTo(16, 11);
    ctx.lineTo(22, 6);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Racing stripe + cockpit
  ctx.fillStyle = car.def.accent;
  ctx.fillRect(-20, -2.5, 38, 5);
  ctx.fillStyle = '#101736';
  ctx.beginPath();
  ctx.ellipse(-2, 0, 9, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(160,200,255,0.85)';
  ctx.beginPath();
  ctx.ellipse(1, 0, 5, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Rear wing
  ctx.fillStyle = '#20264d';
  ctx.fillRect(-23, -13, 5, 26);

  ctx.restore();

  if (car.isPlayer) {
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.moveTo(x, y - 34);
    ctx.lineTo(x - 8, y - 46);
    ctx.lineTo(x + 8, y - 46);
    ctx.closePath();
    ctx.fill();
  }
}

function drawSpeedLines(ctx, view) {
  ctx.strokeStyle = `rgba(255,255,255,${0.14 * view.speedLines})`;
  ctx.lineWidth = 2;
  const cx = view.w / 2;
  const cy = view.h / 2;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + view.time * 0.7;
    const r1 = 300 + (i % 3) * 60;
    const r2 = r1 + 70 * view.speedLines;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.62);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2 * 0.62);
    ctx.stroke();
  }
}

// ---------- minimap ----------

export function drawMinimap(ctx, track, cars, w, h) {
  const { bounds } = track;
  const pad = 16;
  const scale = Math.min(
    (w - pad * 2) / (bounds.maxX - bounds.minX),
    (h - pad * 2) / (bounds.maxY - bounds.minY),
  );
  const mx = (x) => pad + (x - bounds.minX) * scale + ((w - pad * 2) - (bounds.maxX - bounds.minX) * scale) / 2;
  const my = (y) => pad + (y - bounds.minY) * scale + ((h - pad * 2) - (bounds.maxY - bounds.minY) * scale) / 2;

  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  const s = track.samples;
  ctx.moveTo(mx(s[0].x), my(s[0].y));
  for (let i = 1; i < s.length; i++) ctx.lineTo(mx(s[i].x), my(s[i].y));
  ctx.closePath();
  ctx.strokeStyle = '#8ea2e8';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = '#dfe6ff';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Finish tick
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(mx(s[0].x) - 4, my(s[0].y) - 4, 8, 8);

  for (const car of cars) {
    ctx.fillStyle = car.isPlayer ? '#ffd23f' : car.color;
    ctx.beginPath();
    ctx.arc(mx(car.x), my(car.y), car.isPlayer ? 5 : 4, 0, Math.PI * 2);
    ctx.fill();
    if (car.isPlayer) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}
