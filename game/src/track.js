// Track geometry for Apex Drift GP: two closed circuits defined by control
// points, smoothed into a sampled centerline. Everything else in the game
// (physics, AI, rendering, lap validation) reads the track through here.

export const TRACK_WIDTH = 96; // asphalt width in world units
export const SAMPLE_STEP = 8; // world units between centerline samples

const TRACK_DEFS = [
  {
    id: 'harbor',
    name: 'Harbor Loop',
    desc: 'Fast sweepers around the docks, one tight hairpin at the lighthouse.',
    ground: '#1d6f4a',
    groundAlt: '#1a6544',
    points: [
      [0, -520], [420, -500], [700, -330], [760, -60], [560, 90],
      [640, 300], [420, 470], [80, 520], [-260, 430], [-430, 180],
      [-360, -40], [-560, -220], [-420, -420], [-160, -470],
    ],
  },
  {
    id: 'canyon',
    name: 'Canyon Switchback',
    desc: 'Narrow S-bends and a double hairpin. Grip beats top speed here.',
    ground: '#8a5a33',
    groundAlt: '#7e522c',
    points: [
      [0, -540], [300, -460], [240, -240], [480, -120], [700, -200],
      [720, 60], [430, 140], [470, 360], [180, 500], [-140, 420],
      [-90, 170], [-380, 90], [-620, 210], [-640, -60], [-380, -170],
      [-420, -400], [-180, -500],
    ],
  },
];

export function listTracks() {
  return TRACK_DEFS.map((t) => ({ id: t.id, name: t.name, desc: t.desc }));
}

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

// Builds a track: dense centerline samples with arc length, tangent and
// curvature at each sample, plus the three checkpoint gates that validate
// a lap before the finish line counts it.
export function buildTrack(trackId) {
  const def = TRACK_DEFS.find((t) => t.id === trackId) || TRACK_DEFS[0];
  const pts = def.points;
  const dense = [];
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[(i - 1 + pts.length) % pts.length];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const p3 = pts[(i + 2) % pts.length];
    const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const steps = Math.max(4, Math.round(segLen / SAMPLE_STEP));
    for (let s = 0; s < steps; s++) dense.push(catmullRom(p0, p1, p2, p3, s / steps));
  }

  const samples = [];
  let length = 0;
  for (let i = 0; i < dense.length; i++) {
    const [x, y] = dense[i];
    const [nx, ny] = dense[(i + 1) % dense.length];
    const seg = Math.hypot(nx - x, ny - y);
    samples.push({ x, y, s: length, seg });
    length += seg;
  }
  for (let i = 0; i < samples.length; i++) {
    const prev = samples[(i - 1 + samples.length) % samples.length];
    const next = samples[(i + 1) % samples.length];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const m = Math.hypot(dx, dy) || 1;
    samples[i].tx = dx / m;
    samples[i].ty = dy / m;
    samples[i].angle = Math.atan2(dy, dx);
  }
  for (let i = 0; i < samples.length; i++) {
    const a = samples[(i - 6 + samples.length) % samples.length].angle;
    const b = samples[(i + 6) % samples.length].angle;
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    samples[i].curve = Math.abs(d);
  }

  const gates = [0.25, 0.5, 0.75].map((f) => sampleAt(samples, length, f * length));
  const bounds = samples.reduce(
    (acc, p) => ({
      minX: Math.min(acc.minX, p.x), maxX: Math.max(acc.maxX, p.x),
      minY: Math.min(acc.minY, p.y), maxY: Math.max(acc.maxY, p.y),
    }),
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
  );

  return { id: def.id, name: def.name, desc: def.desc, ground: def.ground, groundAlt: def.groundAlt, samples, length, gates, bounds, width: TRACK_WIDTH };
}

export function sampleAt(samples, length, s) {
  const wrapped = ((s % length) + length) % length;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (samples[mid].s <= wrapped) lo = mid; else hi = mid - 1;
  }
  const a = samples[lo];
  const b = samples[(lo + 1) % samples.length];
  const t = a.seg > 0 ? (wrapped - a.s) / a.seg : 0;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    tx: a.tx, ty: a.ty, angle: a.angle, curve: a.curve, s: wrapped, index: lo,
  };
}

// Finds the centerline point nearest to (x, y), searching outward from a
// hint index so per-frame lookups stay cheap and stable.
export function nearestOnTrack(track, x, y, hintIndex) {
  const { samples } = track;
  const n = samples.length;
  let best = hintIndex || 0;
  let bestD2 = Infinity;
  const window = 60;
  for (let k = -window; k <= window; k++) {
    const i = (((hintIndex || 0) + k) % n + n) % n;
    const dx = samples[i].x - x;
    const dy = samples[i].y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = i; }
  }
  if (bestD2 > 400 * 400) {
    for (let i = 0; i < n; i += 4) {
      const dx = samples[i].x - x;
      const dy = samples[i].y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
  }
  const p = samples[best];
  const lateral = (x - p.x) * -p.ty + (y - p.y) * p.tx;
  return { index: best, s: p.s, dist: Math.sqrt(bestD2), lateral, angle: p.angle, curve: p.curve };
}

// Signed distance along the track from sFrom to sTo, in (-length/2, length/2].
export function trackDelta(length, sFrom, sTo) {
  let d = sTo - sFrom;
  if (d > length / 2) d -= length;
  if (d < -length / 2) d += length;
  return d;
}

// Start grid slots behind the finish line: two columns, staggered rows.
export function gridSlot(track, slot) {
  const row = Math.floor(slot / 2);
  const col = slot % 2 === 0 ? -1 : 1;
  const s = track.length - 44 - row * 56;
  const p = sampleAt(track.samples, track.length, s);
  return {
    x: p.x + -p.ty * col * (track.width / 4),
    y: p.y + p.tx * col * (track.width / 4),
    angle: p.angle,
    s,
  };
}
