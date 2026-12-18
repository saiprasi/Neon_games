const STORAGE_AUDIO_MUTED = 'lk_audio_muted_v1';

// C-major pentatonic scale frequencies (Hz) for pleasant non-fatiguing feedback
const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

/**
 * Procedural Web Audio API Synth
 * Zero external audio files. Cleanly unlocks on first user gesture.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.muted = this._loadMuted();
    this._listeners = new Set();
    this._bindUnlock();
  }

  _loadMuted() {
    try {
      return localStorage.getItem(STORAGE_AUDIO_MUTED) === 'true';
    } catch {
      return false;
    }
  }

  _saveMuted(val) {
    try {
      localStorage.setItem(STORAGE_AUDIO_MUTED, String(Boolean(val)));
    } catch {
      // Ignore storage errors
    }
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify() {
    for (const fn of this._listeners) {
      try {
        fn(this);
      } catch (err) {
        console.error('Audio listener error:', err);
      }
    }
  }

  isMuted() {
    return this.muted;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this._saveMuted(this.muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.45, this.ctx.currentTime, 0.02);
    }
    this._notify();
  }

  toggleMuted() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  _bindUnlock() {
    const unlockHandler = () => {
      this.unlock();
    };
    window.addEventListener('pointerdown', unlockHandler, { passive: true });
    window.addEventListener('keydown', unlockHandler, { passive: true });
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.45;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _ready() {
    if (this.muted) return null;
    const ctx = this.unlock();
    if (!ctx || ctx.state !== 'running') return null;
    return ctx;
  }

  _playTone({ freq, endFreq = null, type = 'sine', startOffset = 0, duration = 0.14, gain = 0.28 }) {
    const ctx = this._ready();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq && endFreq > 0) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    }

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gain, now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(env);
    env.connect(this.masterGain);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playCoin(comboStep = 0) {
    const idx = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, Math.floor(comboStep)));
    const base = PENTATONIC_HZ[idx];
    this._playTone({ freq: base, type: 'triangle', duration: 0.13, gain: 0.24 });
    this._playTone({ freq: base * 2, type: 'sine', startOffset: 0.03, duration: 0.11, gain: 0.1 });
  }

  playSuccess() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this._playTone({
        freq,
        type: 'triangle',
        startOffset: i * 0.065,
        duration: 0.2,
        gain: 0.22,
      });
    });
  }

  playLungeBoost() {
    this._playTone({ freq: 330, endFreq: 880, type: 'sawtooth', duration: 0.22, gain: 0.14 });
    this._playTone({ freq: 660, endFreq: 1320, type: 'sine', startOffset: 0.04, duration: 0.24, gain: 0.18 });
  }

  playSquatTier(tier = 1) {
    const t = Math.max(1, Math.min(4, Math.round(tier)));
    const root = 220 * Math.pow(1.25, t - 1);
    this._playTone({ freq: root, type: 'triangle', duration: 0.18, gain: 0.24 });
    this._playTone({ freq: root * 1.5, type: 'sine', startOffset: 0.03, duration: 0.2, gain: 0.16 });
  }

  playBump() {
    // Gentle, non-punishing low warm thud
    this._playTone({ freq: 145, endFreq: 88, type: 'sine', duration: 0.18, gain: 0.26 });
    this._playTone({ freq: 110, endFreq: 75, type: 'triangle', duration: 0.16, gain: 0.12 });
  }

  playCountdown(isGo = false) {
    if (isGo) {
      this._playTone({ freq: 880, type: 'triangle', duration: 0.18, gain: 0.26 });
      this._playTone({ freq: 1174.66, type: 'sine', startOffset: 0.07, duration: 0.26, gain: 0.22 });
    } else {
      this._playTone({ freq: 523.25, type: 'sine', duration: 0.12, gain: 0.22 });
    }
  }

  playSetBanner() {
    this._playTone({ freq: 440, type: 'triangle', duration: 0.15, gain: 0.22 });
    this._playTone({ freq: 659.25, type: 'triangle', startOffset: 0.11, duration: 0.28, gain: 0.24 });
  }

  playClick() {
    this._playTone({ freq: 720, endFreq: 980, type: 'triangle', duration: 0.055, gain: 0.16 });
  }

  playTriumphFanfare() {
    const ctx = this._ready();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime + 0.02;
    const dest = this.masterGain;

    // Rising celebratory triumph melody: C5 -> E5 -> G5 -> C6 -> G5 -> C6
    const melody = [
      { freq: 523.25, start: 0.0, dur: 0.14, vol: 0.2 },
      { freq: 659.25, start: 0.14, dur: 0.14, vol: 0.21 },
      { freq: 783.99, start: 0.28, dur: 0.14, vol: 0.22 },
      { freq: 1046.5, start: 0.42, dur: 0.24, vol: 0.25 },
      { freq: 783.99, start: 0.68, dur: 0.13, vol: 0.19 },
      { freq: 1046.5, start: 0.82, dur: 0.88, vol: 0.27 },
    ];

    melody.forEach((n) => {
      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc.type = 'triangle';
      sub.type = 'sawtooth';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      sub.frequency.setValueAtTime(n.freq * 0.5, now + n.start);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2600, now + n.start);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.linearRampToValueAtTime(n.vol, now + n.start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      osc.start(now + n.start);
      sub.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.03);
      sub.stop(now + n.start + n.dur + 0.03);
    });

    // Warm triumph chord sustain (C5 + E5 + G5)
    [523.25, 659.25, 783.99].forEach((freq) => {
      const pad = ctx.createOscillator();
      const gain = ctx.createGain();
      pad.type = 'sine';
      pad.frequency.setValueAtTime(freq, now + 0.82);

      gain.gain.setValueAtTime(0.0001, now + 0.82);
      gain.gain.linearRampToValueAtTime(0.085, now + 0.92);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.75);

      pad.connect(gain);
      gain.connect(dest);
      pad.start(now + 0.82);
      pad.stop(now + 1.78);
    });
  }

  playSessionComplete() {
    const chord = [523.25, 659.25, 783.99, 987.77, 1046.5];
    chord.forEach((freq, idx) => {
      this._playTone({
        freq,
        type: 'triangle',
        startOffset: idx * 0.08,
        duration: idx === chord.length - 1 ? 0.55 : 0.24,
        gain: 0.24,
      });
    });
  }
}

export const audioEngine = new AudioEngine();
