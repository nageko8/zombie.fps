/**
 * Tiny synthesized sound bank built on the Web Audio API — no audio files.
 * The context is created lazily on first user gesture (browser autoplay rules).
 */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  volume = 0.5;

  unlock(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private noise(duration: number, filterType: BiquadFilterType, freq: number, gain: number, q = 1, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuffer) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + duration + 0.02);
  }

  private tone(type: OscillatorType, f0: number, f1: number, duration: number, gain: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  shoot(model: string): void {
    const heavy = model === 'rifle' || model === 'shotgun';
    this.noise(heavy ? 0.28 : 0.16, 'lowpass', heavy ? 2200 : 3200, heavy ? 0.9 : 0.6);
    this.noise(0.05, 'highpass', 4000, 0.35);
    this.tone('square', heavy ? 140 : 220, 40, heavy ? 0.14 : 0.08, heavy ? 0.35 : 0.22);
  }

  dryFire(): void {
    this.tone('square', 1800, 1200, 0.03, 0.12);
  }

  reload(duration: number): void {
    this.noise(0.06, 'bandpass', 1800, 0.4, 4, 0.05);
    this.tone('square', 900, 600, 0.04, 0.12, 0.08);
    this.noise(0.08, 'bandpass', 1200, 0.5, 4, duration * 0.6);
    this.tone('square', 600, 1300, 0.05, 0.14, duration * 0.85);
  }

  hit(headshot: boolean): void {
    this.noise(0.08, 'bandpass', headshot ? 2600 : 900, headshot ? 0.6 : 0.4, 2);
    if (headshot) this.tone('triangle', 1400, 900, 0.08, 0.15);
  }

  zombieGroan(volume = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime;
    const dur = 0.6 + Math.random() * 0.6;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const base = 70 + Math.random() * 50;
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.linearRampToValueAtTime(base * (0.6 + Math.random() * 0.3), t + dur);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5 + Math.random() * 6;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 12;
    lfo.connect(lfoGain).connect(osc.frequency);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.12 * volume, t + 0.1);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(filter).connect(g).connect(this.master);
    osc.start(t);
    lfo.start(t);
    osc.stop(t + dur + 0.05);
    lfo.stop(t + dur + 0.05);
  }

  zombieDeath(): void {
    this.tone('sawtooth', 160, 40, 0.5, 0.18);
    this.noise(0.3, 'lowpass', 500, 0.3);
  }

  zombieAttack(): void {
    this.noise(0.12, 'bandpass', 700, 0.5, 1.5);
  }

  playerHurt(): void {
    this.tone('sine', 220, 90, 0.2, 0.35);
    this.noise(0.15, 'lowpass', 900, 0.5);
  }

  pickup(kind: 'health' | 'ammo'): void {
    if (kind === 'health') {
      this.tone('sine', 520, 520, 0.08, 0.2);
      this.tone('sine', 780, 780, 0.12, 0.2, 0.08);
    } else {
      this.noise(0.05, 'bandpass', 2000, 0.4, 3);
      this.tone('square', 700, 900, 0.06, 0.1, 0.05);
    }
  }

  upgrade(): void {
    [440, 554, 659, 880].forEach((f, i) => this.tone('triangle', f, f, 0.18, 0.18, i * 0.08));
  }

  waveStart(): void {
    this.tone('sawtooth', 110, 105, 1.2, 0.15);
    this.tone('sawtooth', 165, 160, 1.2, 0.1);
  }

  waveClear(): void {
    [523, 659, 784].forEach((f, i) => this.tone('triangle', f, f, 0.3, 0.16, i * 0.12));
  }

  death(): void {
    this.tone('sawtooth', 200, 30, 1.5, 0.3);
  }

  /** Distant armed-zombie rifle shot; volume falls with distance. */
  enemyShot(volume: number): void {
    const v = Math.max(0.05, Math.min(1, volume));
    this.noise(0.22, 'lowpass', 1400 + v * 1200, 0.55 * v);
    this.tone('square', 120, 40, 0.1, 0.18 * v);
  }

  /** Supersonic crack + whoosh of a near miss. */
  whiz(): void {
    this.noise(0.03, 'highpass', 5000, 0.4);
    this.noise(0.18, 'bandpass', 2400, 0.25, 3, 0.01);
  }

  /** Short warning chirp when a gunner starts aiming at you. */
  aimWarning(volume: number): void {
    this.tone('sine', 1800, 1800, 0.05, 0.05 * volume);
  }

  bulletImpactNear(): void {
    this.noise(0.05, 'bandpass', 3000, 0.25, 2);
  }

  jump(): void {
    this.noise(0.08, 'lowpass', 600, 0.15);
  }

  land(impact: number): void {
    const k = Math.min(1, impact / 10);
    this.noise(0.12, 'lowpass', 400 + k * 300, 0.25 + k * 0.4);
  }

  /** Cloth/gear rustle when raising the sights. */
  aimIn(): void {
    this.noise(0.09, 'bandpass', 1400, 0.12, 1.5);
  }
}
