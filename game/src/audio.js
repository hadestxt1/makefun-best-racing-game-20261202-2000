// Sound for Apex Drift GP: everything is synthesized with WebAudio —
// engine hum that follows revs, tyre skid noise, countdown beeps, lap
// chimes and a finish fanfare. No audio files, no network.

export class RaceAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.skidGain = null;
  }

  ensureStarted() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    const engineFilter = this.ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 900;
    this.engineOsc.connect(engineFilter);
    engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.ctx.destination);
    this.engineOsc.start();

    const noiseLen = this.ctx.sampleRate;
    const noiseBuf = this.ctx.createBuffer(1, noiseLen, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.ctx.createBufferSource();
    noise.buffer = noiseBuf;
    noise.loop = true;
    const noiseFilter = this.ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 1400;
    noiseFilter.Q.value = 0.8;
    this.skidGain = this.ctx.createGain();
    this.skidGain.gain.value = 0;
    noise.connect(noiseFilter);
    noiseFilter.connect(this.skidGain);
    this.skidGain.connect(this.ctx.destination);
    noise.start();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.engineGain) this.engineGain.gain.value = 0;
    if (this.skidGain) this.skidGain.gain.value = 0;
    return this.muted;
  }

  updateEngine(rpm01, skid01, running) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const freq = 55 + rpm01 * 165;
    this.engineOsc.frequency.setTargetAtTime(freq, t, 0.05);
    this.engineGain.gain.setTargetAtTime(running ? 0.045 + rpm01 * 0.05 : 0, t, 0.08);
    this.skidGain.gain.setTargetAtTime(Math.min(0.16, skid01 * 0.16), t, 0.05);
  }

  blip(freq, seconds, type = 'square', gain = 0.12, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + seconds);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + seconds + 0.02);
  }

  countdownBeep(final) {
    this.blip(final ? 880 : 440, final ? 0.45 : 0.16, 'square', 0.14);
  }

  lapChime(finalLap) {
    this.blip(660, 0.12, 'triangle', 0.14);
    this.blip(finalLap ? 990 : 880, 0.2, 'triangle', 0.14, 0.1);
  }

  finishFanfare() {
    [523, 659, 784, 1047].forEach((f, i) => this.blip(f, 0.28, 'triangle', 0.15, i * 0.13));
  }

  scrape() {
    this.blip(180, 0.08, 'sawtooth', 0.06);
  }
}
