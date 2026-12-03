// HUD and screens for Apex Drift GP: lap counter, position, race clock,
// speedometer, countdown and banner overlays, the title-screen pickers
// and the finish results table. DOM only — the race is drawn on canvas.

import { drawMinimap } from './render.js';
import { gearOf, rpmOf, speedKmh } from './cars.js';

export function formatTime(seconds) {
  if (seconds === null || seconds === undefined || !isFinite(seconds)) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

export class Hud {
  constructor() {
    this.el = {};
    for (const id of [
      'hud', 'lap-value', 'pos-value', 'time-value', 'best-lap',
      'speed-value', 'gear-value', 'rpm-fill', 'banner', 'countdown',
      'wrong-way', 'minimap', 'title-screen', 'results-screen',
      'pause-screen', 'results-title', 'results-sub', 'results-body',
      'track-picks', 'car-picks',
    ]) {
      this.el[id] = document.getElementById(id);
    }
    this.minimapCtx = this.el.minimap.getContext('2d');
    this.bannerUntil = 0;
  }

  showRace() {
    this.el.hud.classList.remove('hidden');
    this.el['title-screen'].classList.add('hidden');
    this.el['results-screen'].classList.add('hidden');
    this.el['pause-screen'].classList.add('hidden');
  }

  showTitle() {
    this.el.hud.classList.add('hidden');
    this.el['title-screen'].classList.remove('hidden');
    this.el['results-screen'].classList.add('hidden');
    this.el['pause-screen'].classList.add('hidden');
  }

  showPause(on) {
    this.el['pause-screen'].classList.toggle('hidden', !on);
  }

  buildPickers(tracks, cars, selected, onPick) {
    const makeCards = (container, items, kind) => {
      container.innerHTML = '';
      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pick-card' + (selected[kind] === item.id ? ' selected' : '');
        btn.dataset.kind = kind;
        btn.dataset.id = item.id;
        const name = document.createElement('span');
        name.className = 'pick-name';
        name.textContent = item.name;
        const desc = document.createElement('span');
        desc.className = 'pick-desc';
        desc.textContent = item.desc;
        btn.append(name, desc);
        if (kind === 'car') {
          const stats = document.createElement('span');
          stats.className = 'pick-stats';
          stats.textContent = `top ${Math.round(item.topSpeed * 0.62)} km/h · grip ${item.grip.toFixed(1)} · accel ${item.accel}`;
          btn.append(stats);
        }
        btn.addEventListener('click', () => onPick(kind, item.id));
        container.append(btn);
      }
    };
    makeCards(this.el['track-picks'], tracks, 'track');
    makeCards(this.el['car-picks'], cars, 'car');
  }

  update(player, position, fieldSize, raceTime, totalLaps, track, cars, nowMs) {
    this.el['lap-value'].textContent = `${Math.min(player.lap, totalLaps)}/${totalLaps}`;
    this.el['pos-value'].textContent = `${position}/${fieldSize}`;
    this.el['time-value'].textContent = formatTime(raceTime);
    this.el['best-lap'].textContent = player.bestLap === null
      ? `lap ${formatTime(raceTime - player.lapStart)}`
      : `best ${formatTime(player.bestLap)}`;
    this.el['speed-value'].textContent = String(speedKmh(player));
    this.el['gear-value'].textContent = gearOf(player);
    this.el['rpm-fill'].style.width = `${Math.round(rpmOf(player) * 100)}%`;
    this.el['wrong-way'].classList.toggle('hidden', !player.wrongWay);
    if (this.bannerUntil && nowMs > this.bannerUntil) {
      this.el.banner.classList.add('hidden');
      this.bannerUntil = 0;
    }
    drawMinimap(this.minimapCtx, track, cars, this.el.minimap.width, this.el.minimap.height);
  }

  banner(text, nowMs, holdMs = 2200) {
    this.el.banner.textContent = text;
    this.el.banner.classList.remove('hidden');
    this.bannerUntil = nowMs + holdMs;
  }

  countdown(value) {
    if (value === null) {
      this.el.countdown.classList.add('hidden');
      return;
    }
    this.el.countdown.textContent = value;
    this.el.countdown.classList.remove('hidden');
  }

  showResults(standings, track, totalLaps, playerPosition) {
    this.el.hud.classList.add('hidden');
    this.el['results-screen'].classList.remove('hidden');
    this.el['results-title'].textContent = playerPosition === 1 ? 'YOU WIN!' : 'FINISH';
    this.el['results-sub'].textContent = `${track.name} · ${totalLaps} laps · you finished P${playerPosition} of ${standings.length}`;
    const body = this.el['results-body'];
    body.innerHTML = '';
    standings.forEach((car, i) => {
      const tr = document.createElement('tr');
      if (car.isPlayer) tr.className = 'player-row';
      const cells = [
        `P${i + 1}`,
        car.isPlayer ? `${car.driver} (you)` : car.driver,
        car.def.name,
        car.finished ? formatTime(car.totalTime) : 'DNF',
        car.bestLap === null ? '—' : formatTime(car.bestLap),
      ];
      cells.forEach((text, ci) => {
        const td = document.createElement('td');
        if (ci === 0) td.className = 'pos';
        td.textContent = text;
        tr.append(td);
      });
      body.append(tr);
    });
  }
}
