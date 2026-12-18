import { cameraManager } from '../core/camera.js';
import { MAT_WIDTH_M } from '../core/homography.js';
import {
  drawNeonCircle,
  drawNeonLine,
  drawNeonRect,
  drawNeonText,
} from '../core/renderer.js';

/**
 * Editable Asset Manifest — update filenames here if custom PNGs or MP3/WAVs change.
 * All assets fall back gracefully to procedural 2D Canvas vector art and Web Audio synth.
 */
export const ASSETS = {
  sprites: {
    trainOrange: '/assets/train_subway_orange.png',
    trainYellow: '/assets/train_diesel_yellow.png',
    trainRed: '/assets/train_commuter_red.png',
    trainGreen: '/assets/train_steam_green.png',
    coin: '/assets/coin.png',
    hurdle: '/assets/aistudio/hurdle_691c6250.png',
    squatGate: '/assets/squat_gate.png',
    lungePad: '/assets/lunge_pad.png',
    trackCyan: '/assets/track_cyan.png',
    trackMagenta: '/assets/track_magenta.png',
    trackClassic: '/assets/track_classic.png',
  },
  audio: {
    musicGameplay: '/audio/music_gameplay.mp3',
    musicWarmup: '/audio/music_warmup.mp3',
    musicCooldown: '/audio/music_cooldown.mp3',
    sfxCoin: '/audio/sfx_coin_collect.mp3',
    sfxJump: '/audio/sfx_jump_success.mp3',
    sfxStraddle: '/audio/sfx_straddle_success.mp3',
    sfxSquat: '/audio/sfx_squat_duck.mp3',
    sfxLunge: '/audio/sfx_lunge_land.mp3',
    sfxTrainHorn: '/audio/sfx_train_warning.mp3',
    sfxBump: '/audio/sfx_crash.mp3',
    sfxSetClear: '/audio/sfx_wave_clear.mp3',
  },
};

const TRAIN_VARIANTS = [
  { key: 'trainOrange', body: '#ff7b1c', trim: '#ffd500', roof: '#4d2204' },
  { key: 'trainYellow', body: '#ffd500', trim: '#00f5ff', roof: '#4d3e00' },
  { key: 'trainRed', body: '#ff3131', trim: '#ffffff', roof: '#4d0b0b' },
  { key: 'trainGreen', body: '#39ff14', trim: '#00f5ff', roof: '#0b4404' },
];

const LANE_CENTERS = [1 / 6, 0.5, 5 / 6];
const ACTION_LINE_Y = 0.82;
const TELEGRAPH_ZONE_BOTTOM = 0.15;

const LEVEL_PROGRESSION = [
  { level: 1, label: 'Warm-Up', speedMult: 0.60, spacingMult: 1.38, coinMin: 5, coinMax: 6, pointsToNext: 500 },
  { level: 2, label: 'Easy Stride', speedMult: 0.72, spacingMult: 1.26, coinMin: 6, coinMax: 7, pointsToNext: 650 },
  { level: 3, label: 'Steady Pace', speedMult: 0.85, spacingMult: 1.15, coinMin: 6, coinMax: 8, pointsToNext: 800 },
  { level: 4, label: 'Active Rail', speedMult: 0.98, spacingMult: 1.05, coinMin: 7, coinMax: 8, pointsToNext: 950 },
  { level: 5, label: 'Brisk Cardio', speedMult: 1.12, spacingMult: 0.98, coinMin: 7, coinMax: 9, pointsToNext: 1100 },
  { level: 6, label: 'Fast Track', speedMult: 1.26, spacingMult: 0.90, coinMin: 8, coinMax: 10, pointsToNext: 1250 },
  { level: 7, label: 'Turbo Dash', speedMult: 1.40, spacingMult: 0.84, coinMin: 8, coinMax: 10, pointsToNext: 1400 },
  { level: 8, label: 'High Intensity', speedMult: 1.55, spacingMult: 0.78, coinMin: 9, coinMax: 11, pointsToNext: 1600 },
  { level: 9, label: 'Hyper Rail', speedMult: 1.70, spacingMult: 0.72, coinMin: 10, coinMax: 12, pointsToNext: 1850 },
  { level: 10, label: 'Max Speed', speedMult: 1.85, spacingMult: 0.66, coinMin: 12, coinMax: 14, pointsToNext: 0 },
];

function getLevelSpec(levelNum) {
  const idx = Math.max(0, Math.min(LEVEL_PROGRESSION.length - 1, Math.round(levelNum || 1) - 1));
  return LEVEL_PROGRESSION[idx];
}

const LUNGE_SEQUENCE = [
  { foot: 'left', lane: 1, label: 'L FOOT', cue: 'Left leg center!', color: '#00f5ff', isPower: false },
  { foot: 'right', lane: 1, label: 'R FOOT', cue: 'Right leg center!', color: '#ff2bd6', isPower: false },
  { foot: 'left', lane: 0, label: 'L FOOT', cue: 'Left leg left!', color: '#00f5ff', isPower: false },
  { foot: 'right', lane: 2, label: 'R FOOT', cue: 'Right leg right!', color: '#ff2bd6', isPower: false },
  { foot: 'either', lane: 1, label: '2X BONUS', cue: 'Power lunge!', color: '#ffd500', isPower: true },
];

/**
 * Built-In AI Voice Coach powered by browser Web Speech API (zero MP3 voice files).
 */
class VoiceCoach {
  constructor(onDuckChange = () => {}) {
    this.enabled = true;
    this.onDuckChange = onDuckChange;
    this.supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    this.selectedVoice = null;
    this._safetyTimer = null;
    this._voicesBound = false;

    if (this.supported) {
      this._pickVoice();
      if (!this._voicesBound && typeof window.speechSynthesis.addEventListener === 'function') {
        this._voicesBound = true;
        window.speechSynthesis.addEventListener('voiceschanged', () => this._pickVoice());
      }
    }
  }

  _pickVoice() {
    if (!this.supported) return;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return;
    this.selectedVoice =
      voices.find((v) => /google us english/i.test(v.name)) ||
      voices.find((v) => /google uk english/i.test(v.name)) ||
      voices.find((v) => /^en[-_](us|gb)/i.test(v.lang)) ||
      voices.find((v) => /^en/i.test(v.lang)) ||
      voices[0];
  }

  unlock() {
    if (!this.supported) return;
    this._pickVoice();
    try {
      const warm = new SpeechSynthesisUtterance(' ');
      warm.volume = 0;
      warm.rate = 2;
      window.speechSynthesis.speak(warm);
    } catch {
      // Ignore unlock quirks
    }
  }

  setEnabled(val) {
    this.enabled = Boolean(val);
    if (!this.enabled) {
      this.stop();
    }
  }

  stop() {
    if (this._safetyTimer) {
      clearTimeout(this._safetyTimer);
      this._safetyTimer = null;
    }
    this.onDuckChange(false);
    if (this.supported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
  }

  speak(text, { urgent = true } = {}) {
    if (!this.enabled || !this.supported || !text) return;
    if (!this.selectedVoice) this._pickVoice();

    try {
      if (urgent) {
        window.speechSynthesis.cancel();
      }
      const utter = new SpeechSynthesisUtterance(text);
      if (this.selectedVoice) utter.voice = this.selectedVoice;
      utter.lang = (this.selectedVoice && this.selectedVoice.lang) || 'en-US';
      utter.rate = 1.12;
      utter.pitch = 1.05;
      utter.volume = 1.0;

      const releaseDuck = () => {
        if (this._safetyTimer) {
          clearTimeout(this._safetyTimer);
          this._safetyTimer = null;
        }
        this.onDuckChange(false);
      };

      utter.onstart = () => this.onDuckChange(true);
      utter.onend = releaseDuck;
      utter.onerror = releaseDuck;

      this.onDuckChange(true);
      if (this._safetyTimer) clearTimeout(this._safetyTimer);
      this._safetyTimer = setTimeout(releaseDuck, Math.max(1600, text.length * 90));

      window.speechSynthesis.speak(utter);
    } catch {
      this.onDuckChange(false);
    }
  }
}

/**
 * Asset Preloader & Hybrid Audio Player (decoded Web Audio buffers + procedural synth fallbacks).
 */
class CardioAssets {
  constructor(audioEngine) {
    this.audioEngine = audioEngine;
    this.sprites = {};
    this.audioRaw = {};
    this.audioBuffers = {};
    this.musicSource = null;
    this.musicGain = null;
    this.activeMusicKey = null;
    this.musicVolume = 0.45;
    this.sfxEnabled = true;
    this.ducked = false;
    this.loaded = false;
    this.disposed = false;
    this._unsubAudio = this.audioEngine.subscribe(() => this._applyMusicGain());
  }

  async preload() {
    const spriteEntries = Object.entries(ASSETS.sprites).map(
      ([key, url]) =>
        new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            this.sprites[key] = img.naturalWidth > 0 ? img : null;
            resolve();
          };
          img.onerror = () => {
            this.sprites[key] = null;
            resolve();
          };
          img.src = url;
        })
    );

    const audioEntries = Object.entries(ASSETS.audio).map(async ([key, url]) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return;
        const ctype = (res.headers.get('content-type') || '').toLowerCase();
        // Guard against SPA index.html 200 fallbacks when optional MP3s are absent
        if (ctype.includes('text/html') || ctype.includes('application/json')) return;
        const buf = await res.arrayBuffer();
        if (buf.byteLength < 128) return;
        this.audioRaw[key] = buf;
      } catch {
        // Optional file absent — synth fallback remains active
      }
    });

    await Promise.all([...spriteEntries, ...audioEntries]);
    if (!this.disposed) {
      this.loaded = true;
    }
  }

  async _ensureDecoded(key) {
    if (this.audioBuffers[key]) return this.audioBuffers[key];
    const raw = this.audioRaw[key];
    if (!raw) return null;
    const ctx = this.audioEngine.unlock();
    if (!ctx) return null;
    try {
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      this.audioBuffers[key] = decoded;
      return decoded;
    } catch {
      delete this.audioRaw[key];
      return null;
    }
  }

  setMusicVolume(vol) {
    this.musicVolume = Math.max(0, Math.min(1, Number(vol)));
    this._applyMusicGain();
  }

  setDucked(isDucked) {
    this.ducked = Boolean(isDucked);
    this._applyMusicGain();
  }

  _applyMusicGain() {
    if (!this.musicGain || !this.audioEngine.ctx) return;
    const target = this.audioEngine.isMuted()
      ? 0
      : this.musicVolume * (this.ducked ? 0.6 : 1.0); // Duck 40% while VoiceCoach speaks
    this.musicGain.gain.setTargetAtTime(target, this.audioEngine.ctx.currentTime, 0.08);
  }

  async startMusic(key = 'musicGameplay') {
    if (this.disposed) return;
    if (this.activeMusicKey === key && this.musicSource) {
      this._applyMusicGain();
      return;
    }
    this.stopMusic();
    const buffer = await this._ensureDecoded(key);
    if (!buffer || this.disposed) return;

    const ctx = this.audioEngine.unlock();
    if (!ctx) return;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const gain = ctx.createGain();
    const target = this.audioEngine.isMuted() ? 0 : this.musicVolume * (this.ducked ? 0.6 : 1.0);
    gain.gain.setValueAtTime(target, ctx.currentTime);

    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(0);

    this.musicSource = source;
    this.musicGain = gain;
    this.activeMusicKey = key;
  }

  stopMusic() {
    if (this.musicSource) {
      try {
        this.musicSource.stop();
        this.musicSource.disconnect();
      } catch {
        // Ignore already stopped
      }
      this.musicSource = null;
    }
    if (this.musicGain) {
      try {
        this.musicGain.disconnect();
      } catch {
        // Ignore
      }
      this.musicGain = null;
    }
    this.activeMusicKey = null;
  }

  async playSfx(key, fallbackFn) {
    if (!this.sfxEnabled || this.audioEngine.isMuted()) return;
    const buffer = await this._ensureDecoded(key);
    if (buffer && this.audioEngine.ctx && this.audioEngine.ctx.state === 'running') {
      try {
        const src = this.audioEngine.ctx.createBufferSource();
        const gain = this.audioEngine.ctx.createGain();
        gain.gain.value = 0.72;
        src.buffer = buffer;
        src.connect(gain);
        gain.connect(this.audioEngine.ctx.destination);
        src.onended = () => {
          try {
            src.disconnect();
            gain.disconnect();
          } catch {
            // Ignore cleanup
          }
        };
        src.start(0);
        return;
      } catch {
        // Fall back to synth
      }
    }
    if (typeof fallbackFn === 'function') {
      fallbackFn();
    }
  }

  /**
   * Overlapping escalating-pitch coin chime (+5% pitch step per streak coin, capped at 1.6x).
   */
  playCoinSound(streakCount = 1) {
    if (!this.sfxEnabled || this.audioEngine.isMuted()) return;
    const pitchRate = Math.min(1.6, Math.pow(1.05, Math.max(0, streakCount - 1)));
    const ctx = this.audioEngine.unlock();
    if (!ctx || ctx.state !== 'running') return;

    const cachedBuf = this.audioBuffers.sfxCoin;
    if (cachedBuf) {
      try {
        const src = ctx.createBufferSource();
        const gain = ctx.createGain();
        gain.gain.value = 0.68;
        src.buffer = cachedBuf;
        src.playbackRate.setValueAtTime(pitchRate, ctx.currentTime);
        src.connect(gain);
        gain.connect(ctx.destination);
        src.onended = () => {
          try {
            src.disconnect();
            gain.disconnect();
          } catch {
            // Ignore
          }
        };
        src.start(0);
        return;
      } catch {
        // Fall back to synth
      }
    } else if (this.audioRaw.sfxCoin && !this._decodingCoin) {
      this._decodingCoin = true;
      this._ensureDecoded('sfxCoin').finally(() => {
        this._decodingCoin = false;
      });
    }

    // Crisp overlapping pentatonic synth coin chime (+5% step up to 1.6x)
    const now = ctx.currentTime;
    const baseFreq = 523.25 * pitchRate;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const env = ctx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(baseFreq * 1.5, now + 0.024);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.14, now + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    osc1.connect(env);
    osc2.connect(env);
    env.connect(this.audioEngine.masterGain || ctx.destination);
    osc1.start(now);
    osc2.start(now + 0.024);
    osc1.stop(now + 0.16);
    osc2.stop(now + 0.16);
  }

  /**
   * Celebratory triumph victory fanfare played whenever all sets in a level are completed.
   */
  playTriumphFanfare() {
    if (this.audioEngine.isMuted()) return;
    const ctx = this.audioEngine.unlock();
    if (!ctx || ctx.state !== 'running') return;

    this.playSfx('sfxSetClear', null);

    // Temporarily duck background music so the triumph melody shines cleanly
    if (this.musicGain) {
      const t = ctx.currentTime;
      const duckTarget = this.musicVolume * 0.25;
      const restoreTarget = this.musicVolume * (this.ducked ? 0.6 : 1.0);
      this.musicGain.gain.setTargetAtTime(duckTarget, t, 0.05);
      this.musicGain.gain.setTargetAtTime(restoreTarget, t + 1.85, 0.2);
    }

    const now = ctx.currentTime + 0.02;
    const dest = this.audioEngine.masterGain || ctx.destination;

    // Energetic rising fanfare melody: C5 -> E5 -> G5 -> C6 -> G5 -> C6
    const melody = [
      { freq: 523.25, start: 0.0, dur: 0.13, vol: 0.18 },
      { freq: 659.25, start: 0.13, dur: 0.13, vol: 0.19 },
      { freq: 783.99, start: 0.26, dur: 0.13, vol: 0.2 },
      { freq: 1046.5, start: 0.4, dur: 0.22, vol: 0.22 },
      { freq: 783.99, start: 0.64, dur: 0.12, vol: 0.17 },
      { freq: 1046.5, start: 0.78, dur: 0.82, vol: 0.24 },
    ];

    melody.forEach((n) => {
      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      sub.type = 'sawtooth';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      sub.frequency.setValueAtTime(n.freq * 0.5, now + n.start);

      const filter = ctx.createBiquadFilter();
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
      pad.frequency.setValueAtTime(freq, now + 0.78);

      gain.gain.setValueAtTime(0.0001, now + 0.78);
      gain.gain.linearRampToValueAtTime(0.075, now + 0.88);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.65);

      pad.connect(gain);
      gain.connect(dest);
      pad.start(now + 0.78);
      pad.stop(now + 1.68);
    });
  }

  dispose() {
    this.disposed = true;
    if (this._unsubAudio) {
      this._unsubAudio();
      this._unsubAudio = null;
    }
    this.stopMusic();
  }
}

const PERSPECTIVE_STORAGE_KEY = 'ncd_perspective_strength_v1';

function loadSavedPerspectiveStrength() {
  try {
    const raw = localStorage.getItem(PERSPECTIVE_STORAGE_KEY);
    if (raw !== null) {
      const val = Number(raw);
      if (Number.isFinite(val) && val >= 0 && val <= 1) return val;
    }
  } catch {
    // Ignore storage access failures
  }
  return 0.65;
}

function savePerspectiveStrength(val) {
  try {
    localStorage.setItem(PERSPECTIVE_STORAGE_KEY, String(val));
  } catch {
    // Ignore storage access failures
  }
}

export default function createCardioDashGame({ audio, poseEngine, homography, shell }) {
  const settings = {
    userMode: 'adult', // 'child' | 'adult'
    hurdleStyle: 'jump', // 'jump' | 'high_knee'
    speedMultiplier: 1.0, // 0.5 .. 1.8
    startingLevel: 1, // 1 .. 10
    autoLevelUp: true,
    perspectiveStrength: loadSavedPerspectiveStrength(), // 0.0 (flat) .. 1.0 (steep 3D)
    sessionDurationSec: 120, // 60 | 120 | 180 | 300
    repsPerSet: 5, // 3 .. 10
    phasesEnabled: {
      cardioWave: true,
      jumpingJacks: true,
      squatGates: true,
      turboLunges: true,
      stripedHurdles: true,
    },
    musicVolume: 0.45,
    sfxEnabled: true,
    voiceCoachEnabled: true,
    trackStyle: 'neon', // 'neon' | 'classic'
    debugPip: false,
  };

  const assets = new CardioAssets(audio);
  const voice = new VoiceCoach((ducked) => assets.setDucked(ducked));

  const keysHeld = new Set();
  const keyState = {
    lane: 1,
    straddle: false,
    squatHoldSec: 0,
    jumpImpulseSec: 0,
    lungeImpulseFoot: null,
    lungeImpulseSec: 0,
    lastActiveAt: 0,
  };

  const hitboxes = {
    startBtn: null,
    calibBtn: null,
  };

  let state = null;
  let canvasRef = null;
  let wasShellPaused = false;

  function createInitialState() {
    const startLvl = Math.max(1, Math.min(10, settings.startingLevel || 1));
    return {
      screen: 'ready', // 'ready' | 'stance_calib' | 'countdown' | 'playing' | 'ended'
      elapsedTotal: 0,
      timeRemaining: settings.sessionDurationSec,
      score: 0,
      combo: 1,
      bestCombo: 1,

      // 10-Level Progression & Coin Streak State
      level: startLvl,
      highestLevelReached: startLvl,
      levelPointsProgress: 0,
      levelGraceTimer: 0,
      levelUpBannerTimer: 0,
      completedLevelBanner: 0,
      levelBannerMode: 'completed_up',
      coinStreakCount: 0,
      coinStreakResetTimer: 0,
      comboPulseTimer: 0,

      // Telemetry metrics for Summary Screen
      coinsSpawned: 0,
      coinsCollected: 0,
      trainsSpawned: 0,
      trainsHit: 0,
      jumpingJacksTotal: 0,
      jumpingJacksCompleted: 0,
      squatsTotal: 0,
      squatsCompleted: 0,
      squatDepthSamples: [],
      deepSquatsCount: 0,
      lungesTotal: 0,
      lungesCompleted: 0,
      leftLungesCompleted: 0,
      rightLungesCompleted: 0,
      hurdlesTotal: 0,
      hurdlesCleared: 0,
      lateralDistanceMeters: 0,
      prevBodyCenterX: null,

      // Runtime motion & feedback
      loopCount: 0,
      recoverySlowTimer: 0,
      shakeTimer: 0,
      shieldActive: settings.userMode === 'child',
      railScrollOffset: 0,
      railScrollDistance: 0,
      lastTrainVariantByLane: [-1, -1, -1],

      // Calibration / Countdown helpers
      calibPhaseTimer: 0,
      calibSamples: [],
      countdownTimer: 3.0,
      lastCountdownInt: 4,

      // Circuit Phase state
      phaseId: 'cardioWave',
      phaseTimer: 0,
      phaseDuration: 18,
      phaseRepIndex: 0,
      phaseRepTotal: settings.repsPerSet,
      waveSpawnTimer: 0,
      waveNextType: 'train',
      setSpawnTimer: 0,
      setSpawnedCount: 0,

      // Active entities
      warnings: [], // { lane, timer, variantIndex, isJumpingJack }
      trains: [], // { lane, y, speed, variantIndex, resolved, isJackTrain }
      coins: [], // { lane, y, speed, collected, spinOffset }
      squatGates: [], // { y, speed, peakDepth, resolved }
      hurdles: [], // { y, speed, resolved }
      lungePad: null, // { spec, repIndex, timer, maxTime, state: 'active'|'return_wait', hitFoot, returnTimer }
      jackBeat: null, // { repIndex, beat: 'A' | 'B', y, speed, variantIndex, beatACleared, beatBCleared }

      // Visual FX
      particles: [],
      popups: [], // { text, x, y, color, timer, maxTimer }
      currentSquatDepth: 0,
      liveFootLeft: { x: 0.38, y: ACTION_LINE_Y },
      liveFootRight: { x: 0.62, y: ACTION_LINE_Y },
      liveLeftLift: 0,
      liveRightLift: 0,
      liveJumpLift: 0,
    };
  }

  function resetSession(autoStart = false) {
    voice.stop();
    assets.stopMusic();
    state = createInitialState();
    if (typeof shell.setLaunchModeVisible === 'function') shell.setLaunchModeVisible(true);
    if (autoStart) {
      beginStartSequence(true);
    }
  }

  function getEnabledPhaseOrder() {
    const order = [];
    if (settings.phasesEnabled.cardioWave) order.push('cardioWave');
    if (settings.phasesEnabled.jumpingJacks) order.push('jumpingJacks');
    if (settings.phasesEnabled.squatGates) order.push('squatGates');
    if (settings.phasesEnabled.turboLunges) order.push('turboLunges');
    if (settings.phasesEnabled.stripedHurdles) order.push('stripedHurdles');
    if (order.length === 0) order.push('cardioWave');
    return order;
  }

  function enterPhase(phaseId, { suppressVoice = false, deferInitialSpawn = false } = {}) {
    state.phaseId = phaseId;
    state.phaseTimer = 0;
    state.phaseRepIndex = 0;
    state.phaseRepTotal = settings.repsPerSet;
    state.waveSpawnTimer = 0.25;
    state.setSpawnTimer = 0.5;
    state.setSpawnedCount = 0;
    state.jackBeat = null;
    state.lungePad = null;

    // Clear residual trains when entering focused lunge/squat sets
    if (phaseId === 'turboLunges' || phaseId === 'squatGates' || phaseId === 'stripedHurdles') {
      state.warnings = [];
    }

    if (phaseId === 'cardioWave') {
      state.phaseDuration = 18;
      state.waveNextType = 'train';
      if (!suppressVoice) voice.speak('Cardio rails! Dodge the trains!');
    } else if (phaseId === 'jumpingJacks') {
      if (!suppressVoice) {
        voice.speak(`Jumping jacks! ${settings.repsPerSet} reps!`);
        audio.playSetBanner();
      }
      if (!deferInitialSpawn) spawnJackBeat(0, 'A');
    } else if (phaseId === 'squatGates') {
      if (!suppressVoice) {
        voice.speak('Squat gates! Go deep for max points!');
        audio.playSetBanner();
      }
    } else if (phaseId === 'turboLunges') {
      if (!suppressVoice) {
        voice.speak('Turbo lunges! Watch your feet!');
        audio.playSetBanner();
      }
      if (!deferInitialSpawn) spawnNextLungePad(0);
    } else if (phaseId === 'stripedHurdles') {
      if (!suppressVoice) {
        voice.speak(settings.hurdleStyle === 'high_knee' ? 'Hurdles coming! High knees!' : 'Hurdles coming! Jump!');
        audio.playSetBanner();
      }
    }
  }

  function celebrateLevelCompleted(finishedLevel) {
    if (!state) return;
    const LEVEL_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
    const finishedWord = LEVEL_WORDS[finishedLevel - 1] || String(finishedLevel);

    state.completedLevelBanner = finishedLevel;
    state.levelPointsProgress = 0;
    state.levelGraceTimer = 2.6;
    state.levelUpBannerTimer = 2.8;

    assets.playTriumphFanfare();

    if (settings.autoLevelUp && state.level < 10) {
      state.level += 1;
      state.highestLevelReached = Math.max(state.highestLevelReached, state.level);
      state.levelBannerMode = 'completed_up';
      const nextWord = LEVEL_WORDS[state.level - 1] || String(state.level);
      if (state.level === 10) {
        voice.speak(`Level ${finishedWord} completed! Get ready for level ten, max speed!`);
      } else {
        voice.speak(`Level ${finishedWord} completed! Speeding up to level ${nextWord}!`);
      }
    } else {
      state.levelBannerMode = 'completed_loop';
      voice.speak(`Level ${finishedWord} completed! Awesome pace!`);
    }
  }

  function advanceNextPhase() {
    const order = getEnabledPhaseOrder();
    const idx = order.indexOf(state.phaseId);
    const nextIdx = (idx + 1) % order.length;
    if (nextIdx === 0) {
      const finishedLevel = state.level;
      state.loopCount += 1;
      if (settings.userMode === 'child') {
        state.shieldActive = true;
      }
      celebrateLevelCompleted(finishedLevel);
      enterPhase(order[0], { suppressVoice: true, deferInitialSpawn: true });
      return;
    }
    enterPhase(order[nextIdx]);
  }

  function beginStartSequence(skipStanceIfCalibrated = true) {
    if (typeof shell.setLaunchModeVisible === 'function') shell.setLaunchModeVisible(false);
    audio.unlock();
    voice.unlock();
    assets._ensureDecoded('sfxCoin');
    assets._ensureDecoded('sfxSetClear');
    const cal = poseEngine.getStanceCalibration();
    if (!skipStanceIfCalibrated || !cal.calibrated) {
      state.screen = 'stance_calib';
      state.calibPhaseTimer = 0;
      state.calibSamples = [];
      assets.startMusic('musicWarmup');
      voice.speak('Stand tall in neutral stance.');
    } else {
      startCountdown();
    }
  }

  function startCountdown() {
    state.screen = 'countdown';
    state.countdownTimer = 3.0;
    state.lastCountdownInt = 4;
    voice.speak('Get ready! 3, 2, 1, Go!');
  }

  function startGameplay() {
    state.screen = 'playing';
    state.timeRemaining = settings.sessionDurationSec;
    assets.startMusic('musicGameplay');
    const order = getEnabledPhaseOrder();
    enterPhase(order[0]);
  }

  function getTrainDimensions(W, H) {
    const laneW = W / 3;
    // Full-scale double-sized trains matching 2:3 sprite proportions across lanes
    const trainW = laneW * 0.94;
    const trainH = Math.max(trainW * 1.5, H * 0.72);
    return { trainW, trainH };
  }

  function getTrackSpeed() {
    const recovery = state.recoverySlowTimer > 0 ? 0.62 : 1.0;
    const lvlSpec = getLevelSpec(state.level);
    const base = 0.42; // Normalized mat-depths per second
    return base * settings.speedMultiplier * lvlSpec.speedMult * recovery;
  }

  function pushPopup(text, xNorm, yNorm, color, maxTimer = 0.9) {
    if (state.popups.length >= 16) state.popups.shift();
    state.popups.push({
      text,
      x: xNorm,
      y: yNorm,
      color,
      timer: maxTimer,
      maxTimer,
    });
  }

  function addScore(points, xNorm, yNorm, labelText = '', color = '#00f5ff', showPlainAmount = false) {
    const gained = Math.round(points * state.combo);
    state.score += gained;
    if (labelText) {
      pushPopup(`${labelText} +${gained}`, xNorm, yNorm, color, 0.95);
    } else if (showPlainAmount) {
      pushPopup(`+${gained}`, xNorm, yNorm, color, 0.7);
    }
    return gained;
  }

  function incrementCombo() {
    state.combo = Math.min(8, state.combo + 1);
    if (state.combo > state.bestCombo) {
      state.bestCombo = state.combo;
    }
  }

  function spawnBurst(xNorm, yNorm, color, count = 14) {
    for (let i = 0; i < count; i++) {
      if (state.particles.length >= 180) state.particles.shift();
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 0.12 + Math.random() * 0.25;
      state.particles.push({
        x: xNorm,
        y: yNorm,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
        size: 3 + Math.random() * 4,
      });
    }
  }

  function handleSoftBump(xNorm, yNorm) {
    if (state.shieldActive && settings.userMode === 'child') {
      state.shieldActive = false;
      state.popups.push({
        text: 'SHIELD SAVED!',
        x: xNorm,
        y: yNorm - 0.05,
        color: '#00f5ff',
        timer: 1.0,
        maxTimer: 1.0,
      });
      spawnBurst(xNorm, yNorm, '#00f5ff', 16);
      assets.playSfx('sfxBump', () => audio.playBump());
      return;
    }

    state.combo = 1;
    state.shakeTimer = 0.26;
    state.recoverySlowTimer = 1.5;
    assets.playSfx('sfxBump', () => audio.playBump());
    state.popups.push({
      text: 'KEEP GOING!',
      x: xNorm,
      y: yNorm - 0.04,
      color: '#ff3131',
      timer: 0.9,
      maxTimer: 0.9,
    });
  }

  function pickTrainVariantForLane(lane) {
    const last = state.lastTrainVariantByLane[lane];
    const choices = [0, 1, 2, 3].filter((idx) => idx !== last);
    const chosen = choices[Math.floor(Math.random() * choices.length)];
    state.lastTrainVariantByLane[lane] = chosen;
    return chosen;
  }

  function spawnCoinRibbon(lane, count, startY = -0.04, stepY = 0.08) {
    for (let i = 0; i < count; i++) {
      state.coinsSpawned += 1;
      state.coins.push({
        lane,
        y: startY - i * stepY,
        collected: false,
        spinOffset: i * 0.65,
      });
    }
  }

  function spawnCardioWaveRow() {
    // Spawn 1 oncoming train in 1 track, leaving 2 open tracks (with dense coin ribbon in a safe lane)
    const trainLane = Math.floor(Math.random() * 3);
    const safeCandidates = [0, 1, 2].filter((l) => l !== trainLane);
    const safeLane = safeCandidates[Math.floor(Math.random() * safeCandidates.length)];

    const variantIndex = pickTrainVariantForLane(trainLane);
    state.warnings.push({
      lane: trainLane,
      timer: 0.48,
      variantIndex,
      isJackTrain: false,
    });

    const lvlSpec = getLevelSpec(state.level);
    const ribbonCount =
      lvlSpec.coinMin + Math.floor(Math.random() * (lvlSpec.coinMax - lvlSpec.coinMin + 1));
    spawnCoinRibbon(safeLane, ribbonCount, -0.04, 0.08);

    if (Math.random() < 0.38) {
      assets.playSfx('sfxTrainHorn', null);
    }
  }

  function spawnJackBeat(repIndex, beat) {
    const variantIndex = repIndex % TRAIN_VARIANTS.length;
    if (beat === 'A') {
      // Beat A: Train in Center (Lane 2), stack of 3 Coins in Left (Lane 1) & 3 Coins in Right (Lane 3)
      state.jackBeat = {
        repIndex,
        beat: 'A',
        y: -0.18,
        variantIndex,
        cleared: false,
        resolved: false,
      };
      state.trainsSpawned += 1;
      state.trains.push({
        lane: 1,
        y: -0.18,
        variantIndex,
        resolved: false,
        isJackTrain: true,
      });
      spawnCoinRibbon(0, 3, -0.08, 0.08);
      spawnCoinRibbon(2, 3, -0.08, 0.08);
      voice.speak('Straddle wide!');
    } else {
      // Beat B: Matching trains in Left (Lane 1) & Right (Lane 3), stack of 3 Coins in Center (Lane 2)
      state.jackBeat = {
        repIndex,
        beat: 'B',
        y: -0.18,
        variantIndex,
        cleared: false,
        resolved: false,
      };
      state.trainsSpawned += 2;
      state.trains.push({
        lane: 0,
        y: -0.18,
        variantIndex,
        resolved: false,
        isJackTrain: true,
      });
      state.trains.push({
        lane: 2,
        y: -0.18,
        variantIndex,
        resolved: false,
        isJackTrain: true,
      });
      spawnCoinRibbon(1, 3, -0.08, 0.08);
      voice.speak('Feet together!');
    }
  }

  function spawnNextLungePad(repIndex) {
    const spec = LUNGE_SEQUENCE[repIndex % LUNGE_SEQUENCE.length];
    state.lungesTotal += 1;
    state.lungePad = {
      spec,
      repIndex,
      timer: 0,
      maxTime: 4.5,
      phase: 'active', // 'active' | 'return_wait'
      returnTimer: 0,
    };
    voice.speak(spec.cue);
  }

  function resolveEffectiveInputs(dt, rawPlayerState) {
    const now = performance.now();

    // Update keyboard impulse timers
    if (keyState.jumpImpulseSec > 0) {
      keyState.jumpImpulseSec = Math.max(0, keyState.jumpImpulseSec - dt);
    }
    if (keyState.lungeImpulseSec > 0) {
      keyState.lungeImpulseSec = Math.max(0, keyState.lungeImpulseSec - dt);
      if (keyState.lungeImpulseSec === 0) keyState.lungeImpulseFoot = null;
    }

    const downHeld = keysHeld.has('ArrowDown') || keysHeld.has('KeyS');
    if (downHeld) {
      keyState.squatHoldSec = Math.min(1.0, keyState.squatHoldSec + dt * 1.45);
    } else {
      keyState.squatHoldSec = Math.max(0, keyState.squatHoldSec - dt * 3.5);
    }

    const straddleHeld = keysHeld.has('KeyX');
    const kbRecentlyUsed =
      downHeld ||
      straddleHeld ||
      keyState.jumpImpulseSec > 0 ||
      keyState.lungeImpulseSec > 0 ||
      now - keyState.lastActiveAt < 2500;

    // Prefer live MediaPipe tracking whenever detected and keyboard isn't actively overriding
    const useMediaPipe = rawPlayerState && rawPlayerState.detected && !kbRecentlyUsed;

    if (useMediaPipe) {
      const lf = rawPlayerState.floor.leftFoot;
      const rf = rawPlayerState.floor.rightFoot;
      const bc = rawPlayerState.floor.bodyCenter;
      return {
        source: 'camera',
        leftFoot: { x: lf.clampedX, y: lf.clampedY },
        rightFoot: { x: rf.clampedX, y: rf.clampedY },
        bodyCenterX: bc.clampedX,
        squatDepth: Math.max(0, rawPlayerState.squatDepthRatio || 0),
        leftLift: Math.max(0, rawPlayerState.leftFootLiftRatio || 0),
        rightLift: Math.max(0, rawPlayerState.rightFootLiftRatio || 0),
        jumpLift: Math.max(0, rawPlayerState.jumpLiftRatio || 0),
      };
    }

    // Keyboard simulation coordinates
    const laneCenter = LANE_CENTERS[keyState.lane];
    let lx = laneCenter - 0.06;
    let rx = laneCenter + 0.06;
    let ly = ACTION_LINE_Y;
    let ry = ACTION_LINE_Y;

    if (straddleHeld) {
      lx = LANE_CENTERS[0];
      rx = LANE_CENTERS[2];
    }

    if (keyState.lungeImpulseSec > 0) {
      const targetLaneX = state.lungePad ? LANE_CENTERS[state.lungePad.spec.lane] : laneCenter;
      if (keyState.lungeImpulseFoot === 'left') {
        lx = targetLaneX;
        ly = 0.56;
      } else if (keyState.lungeImpulseFoot === 'right') {
        rx = targetLaneX;
        ry = 0.56;
      }
    }

    const squatDepth = keyState.squatHoldSec * 0.42;
    const liftVal = keyState.jumpImpulseSec > 0 ? 0.22 : 0;

    return {
      source: 'keyboard',
      leftFoot: { x: lx, y: ly },
      rightFoot: { x: rx, y: ry },
      bodyCenterX: (lx + rx) * 0.5,
      squatDepth,
      leftLift: liftVal,
      rightLift: liftVal,
      jumpLift: liftVal,
    };
  }

  function laneFromX(xNorm) {
    if (xNorm < 1 / 3) return 0;
    if (xNorm < 2 / 3) return 1;
    return 2;
  }

  function updateStanceCalibration(dt, rawPlayerState) {
    state.calibPhaseTimer += dt;

    if (rawPlayerState && rawPlayerState.detected && rawPlayerState.landmarks.left_hip && rawPlayerState.landmarks.right_ankle) {
      if (state.calibPhaseTimer >= 0.8) {
        const lm = rawPlayerState.landmarks;
        const hipY = (lm.left_hip.y + lm.right_hip.y) * 0.5;
        const leftAnkleY = lm.left_ankle.y;
        const rightAnkleY = lm.right_ankle.y;
        const shoulderY = (lm.left_shoulder.y + lm.right_shoulder.y) * 0.5;
        state.calibSamples.push({
          hipY,
          ankleY: (leftAnkleY + rightAnkleY) * 0.5,
          leftAnkleY,
          rightAnkleY,
          shoulderY,
          torsoLength: Math.max(0.08, hipY - shoulderY),
          shoulderWidth: Math.abs(lm.right_shoulder.x - lm.left_shoulder.x),
        });
      }
    }

    if (state.calibSamples.length >= 30) {
      const avg = (k) => state.calibSamples.reduce((s, r) => s + r[k], 0) / state.calibSamples.length;
      poseEngine.saveStanceCalibration({
        standingHipY: avg('hipY'),
        standingAnkleY: avg('ankleY'),
        standingLeftAnkleY: avg('leftAnkleY'),
        standingRightAnkleY: avg('rightAnkleY'),
        standingShoulderY: avg('shoulderY'),
        torsoLength: avg('torsoLength'),
        shoulderWidth: avg('shoulderWidth'),
      });
      audio.playSuccess();
      startCountdown();
      return;
    }

    // Graceful auto-proceed after 3.4s if testing without camera pose
    if (state.calibPhaseTimer >= 3.4) {
      startCountdown();
    }
  }

  function updateGameplay(dt, rawPlayerState, activeShell) {
    const input = resolveEffectiveInputs(dt, rawPlayerState);
    state.liveFootLeft = input.leftFoot;
    state.liveFootRight = input.rightFoot;
    state.currentSquatDepth = input.squatDepth;
    state.liveLeftLift = input.leftLift;
    state.liveRightLift = input.rightLift;
    state.liveJumpLift = input.jumpLift;

    // Accumulate real lateral foot travel across 1.55m mat
    if (state.prevBodyCenterX !== null) {
      const dx = Math.abs(input.bodyCenterX - state.prevBodyCenterX);
      if (dx > 0.004 && dx < 0.45) {
        state.lateralDistanceMeters += dx * MAT_WIDTH_M;
      }
    }
    state.prevBodyCenterX = input.bodyCenterX;

    state.elapsedTotal += dt;
    state.timeRemaining = Math.max(0, state.timeRemaining - dt);
    if (state.recoverySlowTimer > 0) state.recoverySlowTimer = Math.max(0, state.recoverySlowTimer - dt);
    if (state.shakeTimer > 0) state.shakeTimer = Math.max(0, state.shakeTimer - dt);
    if (state.levelGraceTimer > 0) state.levelGraceTimer = Math.max(0, state.levelGraceTimer - dt);
    if (state.levelUpBannerTimer > 0) state.levelUpBannerTimer = Math.max(0, state.levelUpBannerTimer - dt);
    if (state.comboPulseTimer > 0) state.comboPulseTimer = Math.max(0, state.comboPulseTimer - dt);

    if (state.coinStreakResetTimer > 0) {
      state.coinStreakResetTimer = Math.max(0, state.coinStreakResetTimer - dt);
      if (state.coinStreakResetTimer === 0) {
        state.coinStreakCount = 0;
      }
    }

    const speed = getTrackSpeed();
    const trackScrollSpeed = speed * 0.68;
    const coinSpeed = speed * 0.85;
    const hurdleSpeed = speed * 0.85;
    const trainSpeed = speed * 1.55;
    const jackSpeed = speed * 1.25;
    const viewW = canvasRef && canvasRef.clientWidth > 0 ? canvasRef.clientWidth : 1280;
    const viewH = canvasRef && canvasRef.clientHeight > 0 ? canvasRef.clientHeight : 720;
    state.railScrollOffset = (state.railScrollOffset + dt * trackScrollSpeed * 2.2) % 1;
    state.railScrollDistance += dt * trackScrollSpeed * viewH;

    // Update warnings -> convert to trains
    for (let i = state.warnings.length - 1; i >= 0; i--) {
      const w = state.warnings[i];
      w.timer -= dt;
      if (w.timer <= 0) {
        state.trainsSpawned += 1;
        state.trains.push({
          lane: w.lane,
          y: -0.02,
          variantIndex: w.variantIndex,
          resolved: false,
          isJackTrain: w.isJackTrain,
        });
        state.warnings.splice(i, 1);
      }
    }

    // Update coins & check pickup
    const leftLane = laneFromX(input.leftFoot.x);
    const rightLane = laneFromX(input.rightFoot.x);

    for (let i = state.coins.length - 1; i >= 0; i--) {
      const c = state.coins[i];
      c.y += coinSpeed * dt;

      if (!c.collected && c.y >= ACTION_LINE_Y - 0.10 && c.y <= ACTION_LINE_Y + 0.10) {
        const lxNear = Math.abs(input.leftFoot.x - LANE_CENTERS[c.lane]) < 0.16 && Math.abs(input.leftFoot.y - c.y) < 0.18;
        const rxNear = Math.abs(input.rightFoot.x - LANE_CENTERS[c.lane]) < 0.16 && Math.abs(input.rightFoot.y - c.y) < 0.18;
        if (lxNear || rxNear || leftLane === c.lane || rightLane === c.lane) {
          c.collected = true;
          state.coinsCollected += 1;
          state.coinStreakCount += 1;
          state.coinStreakResetTimer = 0.6;
          state.comboPulseTimer = 0.35;
          incrementCombo();
          const wobbleX = ((state.coinStreakCount % 3) - 1) * 0.024;
          addScore(25, LANE_CENTERS[c.lane] + wobbleX, ACTION_LINE_Y - 0.06, '', '#ffd500', true);
          spawnBurst(LANE_CENTERS[c.lane], ACTION_LINE_Y, '#ffd500', 10);
          assets.playCoinSound(state.coinStreakCount);
        }
      }

      if (c.collected || c.y > 1.15) {
        state.coins.splice(i, 1);
      }
    }

    // Update trains & check collision at Action Line (trains drive noticeably faster than the tracks)
    const { trainH } = getTrainDimensions(viewW, viewH);
    const trainHeightNorm = viewH > 0 ? trainH / viewH : 0.72;
    const playerJumping = input.jumpLift > 0.11;

    for (let i = state.trains.length - 1; i >= 0; i--) {
      const t = state.trains[i];
      t.y += (t.isJackTrain ? jackSpeed : trainSpeed) * dt;

      const trainFront = t.y;
      const trainBack = t.y - trainHeightNorm;

      if (!t.resolved && trainFront >= ACTION_LINE_Y - 0.05 && trainBack <= ACTION_LINE_Y + 0.04 && !playerJumping) {
        const leftInside = Math.abs(input.leftFoot.x - LANE_CENTERS[t.lane]) < 0.13 && Math.abs(input.leftFoot.y - ACTION_LINE_Y) < 0.15;
        const rightInside = Math.abs(input.rightFoot.x - LANE_CENTERS[t.lane]) < 0.13 && Math.abs(input.rightFoot.y - ACTION_LINE_Y) < 0.15;
        if (leftInside || rightInside) {
          t.resolved = true;
          state.trainsHit += 1;
          handleSoftBump(LANE_CENTERS[t.lane], ACTION_LINE_Y);
        }
      }

      if (t.y - trainHeightNorm > 1.15) {
        state.trains.splice(i, 1);
      }
    }

    // Update hurdles & check jump/high-knee clear (supports both single-track & full-width hurdles)
    const isHighKnee = settings.hurdleStyle === 'high_knee';
    const jumpThresh = settings.userMode === 'child' ? 0.09 : 0.11;
    const kneeThresh = settings.userMode === 'child' ? 0.09 : 0.11;

    for (let i = state.hurdles.length - 1; i >= 0; i--) {
      const h = state.hurdles[i];
      h.y += hurdleSpeed * dt;

      const isSingleLane = typeof h.lane === 'number';
      const playerInHurdleLane =
        !isSingleLane || leftLane === h.lane || rightLane === h.lane;
      const fxX = isSingleLane ? LANE_CENTERS[h.lane] : 0.5;

      if (!h.resolved && h.y >= ACTION_LINE_Y - 0.14 && h.y <= ACTION_LINE_Y + 0.06) {
        const cleared = isHighKnee
          ? Math.max(input.leftLift, input.rightLift) >= kneeThresh
          : (input.leftLift >= jumpThresh && input.rightLift >= jumpThresh) || input.jumpLift >= jumpThresh;

        if (cleared && playerInHurdleLane) {
          h.resolved = true;
          state.hurdlesCleared += 1;
          if (state.phaseId === 'stripedHurdles') state.phaseRepIndex += 1;
          incrementCombo();
          addScore(100, fxX, ACTION_LINE_Y - 0.08, isHighKnee ? 'HIGH KNEE!' : 'HURDLE CLEAR!', '#39ff14');
          spawnBurst(fxX, ACTION_LINE_Y, '#39ff14', 16);
          assets.playSfx('sfxJump', () => audio.playCoin(3));

          // Rewarding 4-coin streak right behind every cleared hurdle
          const streakLane = isSingleLane ? h.lane : laneFromX(input.bodyCenterX);
          spawnCoinRibbon(streakLane, 4, ACTION_LINE_Y - 0.12, 0.08);
        }
      }

      if (!h.resolved && h.y > ACTION_LINE_Y + 0.08) {
        h.resolved = true;
        if (state.phaseId === 'stripedHurdles') state.phaseRepIndex += 1;
        if (playerInHurdleLane) {
          handleSoftBump(fxX, ACTION_LINE_Y);
        }
      }

      if (h.y > 1.28) {
        state.hurdles.splice(i, 1);
      }
    }

    // Phase-specific logic
    updateActivePhase(dt, speed, input);

    // Update particles & popups
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

    for (let i = state.popups.length - 1; i >= 0; i--) {
      const pop = state.popups[i];
      pop.y -= 0.08 * dt;
      pop.timer -= dt;
      if (pop.timer <= 0) state.popups.splice(i, 1);
    }

    // Check Session Complete
    if (state.timeRemaining <= 0) {
      finishSession(activeShell);
    }
  }

  function updateActivePhase(dt, speed, input) {
    const lvlSpec = getLevelSpec(state.level);
    const inGracePause = state.levelGraceTimer > 0;
    if (!inGracePause) {
      state.phaseTimer += dt;
    }

    if (state.phaseId === 'cardioWave') {
      if (!inGracePause) {
        state.waveSpawnTimer -= dt;
      }
      if (!inGracePause && state.waveSpawnTimer <= 0 && state.phaseTimer < state.phaseDuration - 2.0) {
        const spacingBase = lvlSpec.spacingMult / Math.max(0.5, settings.speedMultiplier);
        if (state.waveNextType === 'hurdle' && settings.phasesEnabled.stripedHurdles) {
          const activeLane = laneFromX(input.bodyCenterX);
          const hurdleLane = Math.random() < 0.65 ? activeLane : Math.floor(Math.random() * 3);
          state.hurdlesTotal += 1;
          state.hurdles.push({ y: -0.02, lane: hurdleLane, resolved: false });
          voice.speak(settings.hurdleStyle === 'high_knee' ? 'High knees!' : 'Jump!');

          // Dense coin ribbon in an open lane between hurdle & next train wave
          const openLanes = [0, 1, 2].filter((l) => l !== hurdleLane);
          const ribbonLane = openLanes[Math.floor(Math.random() * openLanes.length)];
          const ribbonCount = Math.max(5, lvlSpec.coinMin);
          spawnCoinRibbon(ribbonLane, ribbonCount, -0.05, 0.08);

          state.waveNextType = 'train';
          state.waveSpawnTimer = Math.max(0.95, 1.55 * spacingBase);
        } else {
          spawnCardioWaveRow();
          state.waveNextType = settings.phasesEnabled.stripedHurdles ? 'hurdle' : 'train';
          state.waveSpawnTimer = Math.max(1.15, 1.9 * spacingBase);
        }
      }
      if (
        state.phaseTimer >= state.phaseDuration &&
        state.trains.length === 0 &&
        state.warnings.length === 0 &&
        state.hurdles.length === 0
      ) {
        advanceNextPhase();
      }
      return;
    }

    if (state.phaseId === 'jumpingJacks') {
      if (inGracePause) return;
      if (!state.jackBeat) {
        spawnJackBeat(0, 'A');
      }
      const jb = state.jackBeat;
      if (!jb) return;
      jb.y += speed * 1.25 * dt;

      if (!jb.cleared && jb.y >= 0.56 && jb.y <= 0.92) {
        if (jb.beat === 'A') {
          // Straddle wide: L foot in Lane 1, R foot in Lane 3
          if (input.leftFoot.x < 0.36 && input.rightFoot.x > 0.64) {
            jb.cleared = true;
            assets.playSfx('sfxStraddle', () => audio.playCoin(2));
            spawnBurst(0.2, ACTION_LINE_Y, '#00f5ff', 10);
            spawnBurst(0.8, ACTION_LINE_Y, '#ff2bd6', 10);
          }
        } else {
          // Beat B: Both feet inside Center Lane 2
          if (input.leftFoot.x >= 0.30 && input.leftFoot.x <= 0.70 && input.rightFoot.x >= 0.30 && input.rightFoot.x <= 0.70) {
            jb.cleared = true;
            state.jumpingJacksCompleted += 1;
            incrementCombo();
            addScore(100, 0.5, ACTION_LINE_Y - 0.08, 'JUMPING JACK!', '#39ff14');
            spawnBurst(0.5, ACTION_LINE_Y, '#39ff14', 18);
            assets.playSfx('sfxStraddle', () => audio.playSuccess());
          }
        }
      }

      if (jb.y >= 1.02) {
        if (jb.beat === 'A') {
          spawnJackBeat(jb.repIndex, 'B');
        } else {
          state.jumpingJacksTotal += 1;
          const nextRep = jb.repIndex + 1;
          state.phaseRepIndex = nextRep;
          if (nextRep >= state.phaseRepTotal) {
            advanceNextPhase();
          } else {
            spawnJackBeat(nextRep, 'A');
          }
        }
      }
      return;
    }

    if (state.phaseId === 'squatGates') {
      if (!inGracePause) {
        state.setSpawnTimer -= dt;
      }
      if (!inGracePause && state.setSpawnTimer <= 0 && state.setSpawnedCount < state.phaseRepTotal) {
        state.setSpawnedCount += 1;
        state.squatsTotal += 1;
        state.squatGates.push({ y: -0.06, peakDepth: 0, resolved: false });
        state.setSpawnTimer = Math.max(1.9, 2.8 * lvlSpec.spacingMult);
      }

      const isChild = settings.userMode === 'child';
      const miniT = isChild ? 0.10 : 0.12;
      const halfT = isChild ? 0.18 : 0.20;
      const deepT = isChild ? 0.28 : 0.32;

      for (let i = state.squatGates.length - 1; i >= 0; i--) {
        const g = state.squatGates[i];
        g.y += speed * 0.85 * dt;

        if (!g.resolved && g.y >= 0.52 && g.y <= 0.90) {
          g.peakDepth = Math.max(g.peakDepth, input.squatDepth);
        }

        if (!g.resolved && g.y >= ACTION_LINE_Y) {
          g.resolved = true;
          state.phaseRepIndex += 1;
          state.squatDepthSamples.push(g.peakDepth * 100);

          if (g.peakDepth >= deepT) {
            state.squatsCompleted += 1;
            state.deepSquatsCount += 1;
            incrementCombo();
            addScore(200, 0.5, ACTION_LINE_Y - 0.1, 'MAX DEPTH!', '#ffd500');
            spawnBurst(0.5, ACTION_LINE_Y, '#ffd500', 22);
            assets.playSfx('sfxSquat', () => audio.playSquatTier(3));
            voice.speak('Max depth!');
            spawnCoinRibbon(laneFromX(input.bodyCenterX), 4, ACTION_LINE_Y - 0.12, 0.08);
          } else if (g.peakDepth >= halfT) {
            state.squatsCompleted += 1;
            incrementCombo();
            addScore(100, 0.5, ACTION_LINE_Y - 0.1, 'GREAT!', '#00f5ff');
            spawnBurst(0.5, ACTION_LINE_Y, '#00f5ff', 14);
            assets.playSfx('sfxSquat', () => audio.playSquatTier(2));
            spawnCoinRibbon(laneFromX(input.bodyCenterX), 4, ACTION_LINE_Y - 0.12, 0.08);
          } else if (g.peakDepth >= miniT) {
            state.squatsCompleted += 1;
            incrementCombo();
            addScore(50, 0.5, ACTION_LINE_Y - 0.1, 'GOOD!', '#39ff14');
            spawnBurst(0.5, ACTION_LINE_Y, '#39ff14', 10);
            assets.playSfx('sfxSquat', () => audio.playSquatTier(1));
            spawnCoinRibbon(laneFromX(input.bodyCenterX), 4, ACTION_LINE_Y - 0.12, 0.08);
          } else {
            handleSoftBump(0.5, ACTION_LINE_Y);
          }
        }

        if (g.y > 1.1) {
          state.squatGates.splice(i, 1);
        }
      }

      if (state.setSpawnedCount >= state.phaseRepTotal && state.squatGates.length === 0) {
        advanceNextPhase();
      }
      return;
    }

    if (state.phaseId === 'turboLunges') {
      if (inGracePause) return;
      if (!state.lungePad) {
        spawnNextLungePad(0);
      }
      const pad = state.lungePad;
      if (!pad) return;
      const targetX = LANE_CENTERS[pad.spec.lane];
      const padY = 0.58;

      if (pad.phase === 'active') {
        pad.timer += dt;

        const leftOnPad = Math.abs(input.leftFoot.x - targetX) < 0.16 && input.leftFoot.y < 0.66;
        const rightOnPad = Math.abs(input.rightFoot.x - targetX) < 0.16 && input.rightFoot.y < 0.66;
        const leftAtBase = input.leftFoot.y >= 0.62;
        const rightAtBase = input.rightFoot.y >= 0.62;

        let matchedFoot = null;
        if (pad.spec.foot === 'left' && leftOnPad && rightAtBase) matchedFoot = 'left';
        if (pad.spec.foot === 'right' && rightOnPad && leftAtBase) matchedFoot = 'right';
        if (pad.spec.foot === 'either') {
          if (leftOnPad) matchedFoot = 'left';
          else if (rightOnPad) matchedFoot = 'right';
        }

        if (matchedFoot) {
          state.lungesCompleted += 1;
          if (matchedFoot === 'left') state.leftLungesCompleted += 1;
          else state.rightLungesCompleted += 1;

          const basePts = 120 + (input.squatDepth >= 0.08 ? 50 : 0);
          const finalPts = pad.spec.isPower ? basePts * 2 : basePts;
          incrementCombo();
          addScore(
            finalPts,
            targetX,
            padY - 0.06,
            pad.spec.isPower ? '2X POWER LUNGE!' : 'TURBO LUNGE!',
            pad.spec.color
          );
          spawnBurst(targetX, padY, pad.spec.color, 18);
          assets.playSfx('sfxLunge', () => audio.playLungeBoost());

          pad.phase = 'return_wait';
          pad.returnTimer = 0;
        } else if (pad.timer >= pad.maxTime) {
          // Auto-advance after 4.5s without penalty
          state.popups.push({
            text: 'NEXT REP',
            x: targetX,
            y: padY,
            color: '#a8b4c8',
            timer: 0.7,
            maxTimer: 0.7,
          });
          advanceLungeRep(pad.repIndex + 1);
        }
      } else if (pad.phase === 'return_wait') {
        pad.returnTimer += dt;
        const bothReturned = input.leftFoot.y >= 0.65 && input.rightFoot.y >= 0.65;
        if (bothReturned || pad.returnTimer >= 1.8) {
          advanceLungeRep(pad.repIndex + 1);
        }
      }
      return;
    }

    if (state.phaseId === 'stripedHurdles') {
      if (!inGracePause) {
        state.setSpawnTimer -= dt;
      }
      if (!inGracePause && state.setSpawnTimer <= 0 && state.setSpawnedCount < state.phaseRepTotal) {
        state.setSpawnedCount += 1;
        state.hurdlesTotal += 1;
        state.hurdles.push({ y: -0.02, lane: null, resolved: false });
        state.setSpawnTimer = Math.max(1.75, 2.6 * lvlSpec.spacingMult);
      }

      if (state.setSpawnedCount >= state.phaseRepTotal && state.hurdles.length === 0) {
        advanceNextPhase();
      }
    }
  }

  function advanceLungeRep(nextRep) {
    state.phaseRepIndex = nextRep;
    if (nextRep >= state.phaseRepTotal) {
      state.lungePad = null;
      advanceNextPhase();
    } else {
      spawnNextLungePad(nextRep);
    }
  }

  function finishSession(activeShell) {
    if (state.screen === 'ended') return;
    state.screen = 'ended';
    assets.stopMusic();
    assets.startMusic('musicCooldown');
    voice.speak('Session complete! Great workout!');

    const dodgedPct =
      state.trainsSpawned > 0
        ? Math.max(0, Math.round(((state.trainsSpawned - state.trainsHit) / state.trainsSpawned) * 100))
        : 100;

    const avgSquatDepth =
      state.squatDepthSamples.length > 0
        ? Math.round(state.squatDepthSamples.reduce((a, b) => a + b, 0) / state.squatDepthSamples.length)
        : 0;

    const totalL = state.leftLungesCompleted;
    const totalR = state.rightLungesCompleted;
    const symmetryPct =
      totalL + totalR > 0 ? Math.round((1 - Math.abs(totalL - totalR) / (totalL + totalR)) * 100) : 100;

    const highSpec = getLevelSpec(state.highestLevelReached);
    activeShell.endSession({
      title: 'Session Complete',
      subtitle: `Neon Cardio Dash · ${settings.userMode === 'child' ? 'Child' : 'Adult'} Mode · Peak LVL ${state.highestLevelReached}`,
      metrics: [
        { label: 'Total Score', value: state.score.toLocaleString() },
        { label: 'Highest Level Reached', value: `LVL ${state.highestLevelReached} (${highSpec.label})` },
        { label: 'Total Coins Collected', value: `${state.coinsCollected} / ${state.coinsSpawned}` },
        { label: 'Best Combo Streak', value: `x${state.bestCombo}` },
        { label: 'Trains Dodged', value: `${dodgedPct}%` },
        { label: 'Jumping Jacks', value: `${state.jumpingJacksCompleted} / ${state.jumpingJacksTotal}` },
        { label: 'Squats Completed', value: `${state.squatsCompleted} / ${state.squatsTotal}` },
        { label: 'Avg Squat Depth', value: `${avgSquatDepth}% (${state.deepSquatsCount} Deep)` },
        { label: 'Turbo Lunges', value: `${state.lungesCompleted} / ${state.lungesTotal}` },
        { label: 'L / R Lunge Symmetry', value: `${symmetryPct}%` },
        { label: 'Hurdles Cleared', value: `${state.hurdlesCleared} / ${state.hurdlesTotal}` },
        { label: 'Lateral Distance', value: `${state.lateralDistanceMeters.toFixed(1)} m` },
      ],
    });
  }

  // ==================== 2.5D PERSPECTIVE PROJECTION & RENDERING (ZERO ctx.shadowBlur!) ====================

  const LUNGE_PAD_DEPTH_Z = 0.58;

  function getPerspectiveMetrics(W, H) {
    const p = Math.max(0, Math.min(1, settings.perspectiveStrength));
    const horizonY = H * (0.04 * p);
    const exp = 1 + p * 0.65;
    const minScale = 1 - p * 0.52;
    const uAction = Math.pow(ACTION_LINE_Y, exp);
    return { p, horizonY, exp, minScale, uAction };
  }

  function projectPoint(laneNormX, depthZ, W, H) {
    const { p, horizonY, exp, minScale, uAction } = getPerspectiveMetrics(W, H);
    if (p <= 0.001) {
      return {
        screenX: laneNormX * W,
        screenY: depthZ * H,
        scale: 1.0,
        u: depthZ,
      };
    }
    const u = depthZ >= 0 ? Math.pow(depthZ, exp) : depthZ * Math.pow(0.05, exp - 1);
    const screenY = horizonY + (H - horizonY) * u;
    const scale = Math.max(0.24, minScale + (1.0 - minScale) * (u / uAction));
    const screenX = W * 0.5 + (laneNormX - 0.5) * W * scale;
    return { screenX, screenY, scale, u };
  }

  function getLaneSlope(laneNormX, W, H) {
    const p0 = projectPoint(laneNormX, 0, W, H);
    const p1 = projectPoint(laneNormX, 1, W, H);
    const dy = Math.max(1, p1.screenY - p0.screenY);
    return (p1.screenX - p0.screenX) / dy;
  }

  function drawTracks(ctx, W, H, laneW) {
    // 3 Railway Tracks: Lane 1 Magenta, Lane 2 Cyan, Lane 3 Magenta (or Classic alternate)
    const laneColors = ['#ff2bd6', '#00f5ff', '#ff2bd6'];
    const SLICES = 32;
    const viewHRef = canvasRef && canvasRef.clientHeight > 0 ? canvasRef.clientHeight : H;
    const scrollDepth = state.railScrollDistance / Math.max(1, viewHRef);
    const wrap01 = (v) => ((v % 1) + 1) % 1;

    for (let lane = 0; lane < 3; lane++) {
      const color = laneColors[lane];
      const laneCenterNorm = LANE_CENTERS[lane];
      const trackKey =
        settings.trackStyle === 'classic'
          ? 'trackClassic'
          : lane === 1
            ? 'trackCyan'
            : 'trackMagenta';
      const sprite = assets.sprites[trackKey];

      if (sprite && sprite.naturalWidth > 0 && sprite.naturalHeight > 0) {
        const imgW = sprite.naturalWidth;
        const imgH = sprite.naturalHeight;
        const baseTileW = laneW * 0.86;
        const baseTileH = baseTileW * (imgH / imgW);
        const tileDepthSpan = Math.max(0.18, baseTileH / Math.max(1, H));

        // Dual-rail sheared perspective scanline warp:
        // Left half anchored at left steel rail (0.295*imgW), Right half at right steel rail (0.705*imgW)
        // so both left and right outer tracks render razor-straight with zero horizontal stair-stepping.
        const TRACK_SLICES = 48;
        const railNormOffset = 0.205 * (baseTileW / Math.max(1, W));
        const anchorL = laneCenterNorm - railNormOffset;
        const anchorR = laneCenterNorm + railNormOffset;
        const pOrigL = projectPoint(anchorL, 0, W, H);
        const pOrigR = projectPoint(anchorR, 0, W, H);
        const slopeL = getLaneSlope(anchorL, W, H);
        const slopeR = getLaneSlope(anchorR, W, H);

        const drawHalf = (anchorOrigin, slope, sxSrc, swSrc, relOffsetFromRail) => {
          ctx.save();
          ctx.transform(1, 0, slope, 1, anchorOrigin.screenX, anchorOrigin.screenY);

          for (let i = 0; i < TRACK_SLICES; i++) {
            const z0 = i / TRACK_SLICES;
            const z1 = (i + 1) / TRACK_SLICES;
            const pt0 = projectPoint(laneCenterNorm, z0, W, H);
            const pt1 = projectPoint(laneCenterNorm, z1, W, H);
            const ptMid = projectPoint(laneCenterNorm, (z0 + z1) * 0.5, W, H);

            const drawW = baseTileW * ptMid.scale;
            const localX = relOffsetFromRail * drawW;
            const destW = (swSrc / imgW) * drawW;
            const localY0 = pt0.screenY - anchorOrigin.screenY;
            const sliceH = Math.max(0.5, pt1.screenY - pt0.screenY);
            const dh = sliceH + 0.9;

            const vStart = wrap01((z0 - scrollDepth) / tileDepthSpan);
            const vSpan = Math.min(0.99, (z1 - z0) / tileDepthSpan);
            const vEnd = vStart + vSpan;

            if (vEnd <= 1.0) {
              const sy = Math.min(imgH - 1, Math.max(0, vStart * imgH));
              const sh = Math.max(1, Math.min(imgH - sy, vSpan * imgH));
              ctx.drawImage(sprite, sxSrc, sy, swSrc, sh, localX, localY0, destW, dh);
            } else {
              const vPart1 = 1.0 - vStart;
              const vPart2 = vEnd - 1.0;
              const frac1 = vPart1 / vSpan;
              const splitY = localY0 + sliceH * frac1;

              const sy1 = Math.min(imgH - 1, Math.max(0, vStart * imgH));
              const sh1 = Math.max(1, imgH - sy1);
              if (vPart1 * imgH >= 0.5) {
                ctx.drawImage(sprite, sxSrc, sy1, swSrc, sh1, localX, localY0, destW, sliceH * frac1 + 0.9);
              }
              if (vPart2 * imgH >= 0.5) {
                const sh2 = Math.max(1, Math.min(imgH, vPart2 * imgH));
                ctx.drawImage(sprite, sxSrc, 0, swSrc, sh2, localX, splitY, destW, sliceH * (1 - frac1) + 0.9);
              }
            }
          }

          ctx.restore();
        };

        // Left half: sprite x [0 .. 0.506*imgW], rail at 0.295*imgW -> left edge at -0.295*drawW
        drawHalf(pOrigL, slopeL, 0, imgW * 0.506, -0.295);
        // Right half: sprite x [0.494*imgW .. imgW], rail at 0.705*imgW -> split edge at -0.211*drawW
        drawHalf(pOrigR, slopeR, imgW * 0.494, imgW * 0.506, -0.211);
      } else {
        const railHalfNorm = (1 / 3) * 0.34;
        const topLeft = projectPoint(laneCenterNorm - railHalfNorm, 0, W, H);
        const topRight = projectPoint(laneCenterNorm + railHalfNorm, 0, W, H);
        const botLeft = projectPoint(laneCenterNorm - railHalfNorm, 1, W, H);
        const botRight = projectPoint(laneCenterNorm + railHalfNorm, 1, W, H);

        // Subtle perspective lane floor trapezoid tint
        ctx.save();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.035;
        ctx.beginPath();
        ctx.moveTo(topLeft.screenX, topLeft.screenY);
        ctx.lineTo(topRight.screenX, topRight.screenY);
        ctx.lineTo(botRight.screenX, botRight.screenY);
        ctx.lineTo(botLeft.screenX, botLeft.screenY);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Perspective-spaced horizontal sleeper ties scrolling downward
        const numTies = 14;
        ctx.save();
        ctx.strokeStyle = color;
        for (let t = 0; t < numTies; t++) {
          const tz = (t + state.railScrollOffset) / numTies;
          const ptL = projectPoint(laneCenterNorm - railHalfNorm - 0.015, tz, W, H);
          const ptR = projectPoint(laneCenterNorm + railHalfNorm + 0.015, tz, W, H);
          ctx.lineWidth = Math.max(1, 2.2 * ptL.scale);
          ctx.globalAlpha = 0.14 + 0.16 * ptL.scale;
          ctx.beginPath();
          ctx.moveTo(ptL.screenX, ptL.screenY);
          ctx.lineTo(ptR.screenX, ptR.screenY);
          ctx.stroke();
        }
        ctx.restore();

        // Converging glowing steel rails
        drawNeonLine(ctx, topLeft.screenX, topLeft.screenY, botLeft.screenX, botLeft.screenY, color, 2.5);
        drawNeonLine(ctx, topRight.screenX, topRight.screenY, botRight.screenX, botRight.screenY, color, 2.5);
      }
    }

    // Top 12% dark horizon fade gradient so tracks and trains emerge smoothly
    const horizonFadePt = projectPoint(0.5, 0.12, W, H);
    const fadeH = Math.max(H * 0.12, horizonFadePt.screenY);
    if (fadeH > 2) {
      const horizonGrad = ctx.createLinearGradient(0, 0, 0, fadeH);
      horizonGrad.addColorStop(0, 'rgba(0, 0, 0, 0.96)');
      horizonGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.58)');
      horizonGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = horizonGrad;
      ctx.fillRect(0, 0, W, fadeH);
    }

    // Telegraph Warning Strip (Top 15%) divider
    const warnPtL = projectPoint(0.02, TELEGRAPH_ZONE_BOTTOM, W, H);
    const warnPtR = projectPoint(0.98, TELEGRAPH_ZONE_BOTTOM, W, H);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(warnPtL.screenX, warnPtL.screenY);
    ctx.lineTo(warnPtR.screenX, warnPtR.screenY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Player Action Line (locked at depthZ = 0.82 where scale === 1.0)
    const actionY = projectPoint(0.5, ACTION_LINE_Y, W, H).screenY;
    drawNeonLine(ctx, 0, actionY, W, actionY, '#39ff14', 2.5);
  }

  function drawTrainEntity(ctx, lane, yBottomNorm, variantIndex, W, H, timeSec) {
    const variant = TRAIN_VARIANTS[variantIndex % TRAIN_VARIANTS.length];
    const laneNormX = LANE_CENTERS[lane];
    const pt = projectPoint(laneNormX, yBottomNorm, W, H);
    const s = pt.scale;

    const { trainW: baseW, trainH: baseH } = getTrainDimensions(W, H);
    const trainW = baseW * s;
    const trainH = baseH * s;
    const horizonAlpha = yBottomNorm < 0.12 ? Math.max(0.08, (yBottomNorm + 0.04) / 0.16) : 1;

    // Perspective headlight cones hugging the converging rails ahead of front bumper
    const pulse = 0.85 + 0.15 * Math.sin(timeSec * 14 + lane);
    const ptAhead = projectPoint(laneNormX, yBottomNorm + 0.22, W, H);
    const aheadSpread = trainW * 0.56 * (ptAhead.scale / Math.max(0.25, s));

    ctx.save();
    ctx.globalAlpha = horizonAlpha;
    const grad = ctx.createLinearGradient(pt.screenX, pt.screenY, ptAhead.screenX, ptAhead.screenY);
    grad.addColorStop(0, `rgba(255, 232, 150, ${(0.36 * pulse).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(255, 232, 150, 0)');
    ctx.fillStyle = grad;

    // Left & right twin headlight trapezoid beams
    [-1, 1].forEach((side) => {
      const originX = pt.screenX + side * trainW * 0.24;
      const farCenterX = ptAhead.screenX + side * aheadSpread * 0.45;
      ctx.beginPath();
      ctx.moveTo(originX - trainW * 0.08, pt.screenY - 2 * s);
      ctx.lineTo(originX + trainW * 0.08, pt.screenY - 2 * s);
      ctx.lineTo(farCenterX + aheadSpread * 0.34, ptAhead.screenY);
      ctx.lineTo(farCenterX - aheadSpread * 0.34, ptAhead.screenY);
      ctx.closePath();
      ctx.fill();
    });

    // Align outer-lane trains flush along their converging rail slope
    const rawSlope = lane === 1 ? 0 : getLaneSlope(laneNormX, W, H);
    const skewX = lane === 1 ? 0 : Math.max(-0.28, Math.min(0.28, rawSlope * 0.82));
    ctx.transform(1, 0, skewX, 1, pt.screenX, pt.screenY);

    // Local coordinates anchored at front-bottom nose (0, 0): x = -trainW/2, yTop = -trainH
    const lx = -trainW / 2;
    const lyTop = -trainH;

    // 3D Ground-contact shadow beneath train chassis
    ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
    ctx.beginPath();
    ctx.ellipse(0, -trainH * 0.44, trainW * 0.54, trainH * 0.50, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fillRect(lx - trainW * 0.04, lyTop + trainH * 0.04, trainW * 1.08, trainH * 0.98);

    // Subtle animated airflow speed streaks flanking the rushing train
    ctx.strokeStyle = variant.trim;
    ctx.lineWidth = Math.max(1.2, 2 * s);
    ctx.globalAlpha = 0.34 * horizonAlpha;
    const streakPhase = (timeSec * 3.5) % 1;
    for (let k = 0; k < 3; k++) {
      const frac = (streakPhase + k / 3) % 1;
      const sy = lyTop + frac * (trainH * 0.82);
      const slen = 34 * s;
      ctx.beginPath();
      ctx.moveTo(lx + trainW * 0.06, sy);
      ctx.lineTo(lx + trainW * 0.06, sy + slen);
      ctx.moveTo(lx + trainW * 0.94, sy);
      ctx.lineTo(lx + trainW * 0.94, sy + slen);
      ctx.stroke();
    }
    ctx.globalAlpha = horizonAlpha;

    const sprite = assets.sprites[variant.key];
    if (sprite) {
      ctx.drawImage(sprite, lx, lyTop, trainW, trainH);
      ctx.restore();
      return;
    }

    // Crisp vector silhouette train facing straight downward
    drawNeonRect(ctx, lx, lyTop, trainW, trainH, variant.body, 3 * s, 0.25, 14 * s);

    // Roof panel & ribs
    ctx.fillStyle = variant.roof;
    ctx.fillRect(lx + trainW * 0.14, lyTop + 10 * s, trainW * 0.72, trainH - 36 * s);
    ctx.strokeStyle = variant.trim;
    ctx.lineWidth = Math.max(1, 1.5 * s);
    for (let ry = lyTop + 26 * s; ry < -44 * s; ry += 22 * s) {
      ctx.beginPath();
      ctx.moveTo(lx + trainW * 0.2, ry);
      ctx.lineTo(lx + trainW * 0.8, ry);
      ctx.stroke();
    }

    // Front cab windshield at bottom end
    ctx.fillStyle = '#070b14';
    ctx.fillRect(lx + trainW * 0.14, -34 * s, trainW * 0.72, 18 * s);
    ctx.strokeStyle = variant.trim;
    ctx.strokeRect(lx + trainW * 0.14, -34 * s, trainW * 0.72, 18 * s);

    // Twin front headlights
    drawNeonCircle(ctx, lx + trainW * 0.24, -8 * s, 6 * s, '#ffd500', 2 * s, 0.8);
    drawNeonCircle(ctx, lx + trainW * 0.76, -8 * s, 6 * s, '#ffd500', 2 * s, 0.8);
    ctx.restore();
  }

  function drawCoinEntity(ctx, coin, W, H, timeSec) {
    const pt = projectPoint(LANE_CENTERS[coin.lane], coin.y, W, H);
    const s = pt.scale;
    const baseR = Math.min(28, Math.max(16, W * 0.026));
    const r = baseR * s;
    const horizonAlpha = coin.y < 0.12 ? Math.max(0.08, (coin.y + 0.04) / 0.16) : 1;

    const bobPhase = Math.sin(timeSec * 4.5 + coin.spinOffset);
    const bobOffset = bobPhase * 4.2 * s;
    const floatLift = 14 * s;
    const coinY = pt.screenY - floatLift + bobOffset;

    const scaleX = Math.max(0.16, Math.abs(Math.cos(timeSec * 5 + coin.spinOffset)));
    const signedScaleX = Math.cos(timeSec * 5 + coin.spinOffset);

    ctx.save();
    ctx.globalAlpha = horizonAlpha;

    // Grounded soft oval shadow on the rail below the hovering coin
    const shadowScale = 0.88 - bobPhase * 0.12;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.beginPath();
    ctx.ellipse(pt.screenX, pt.screenY, r * 0.76 * shadowScale, r * 0.28 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(pt.screenX, coinY);
    ctx.scale(signedScaleX >= 0 ? scaleX : -scaleX, 1);

    const sprite = assets.sprites.coin;
    if (sprite) {
      ctx.drawImage(sprite, -r, -r, r * 2, r * 2);
    } else {
      drawNeonCircle(ctx, 0, 0, r, '#ffd500', Math.max(1.5, 3 * s), 0.35);
      drawNeonCircle(ctx, 0, 0, r * 0.62, '#ffffff', Math.max(1, 1.5 * s), 0.1);
      drawNeonText(ctx, '$', 0, 1, '#ffd500', `700 ${Math.max(10, Math.round(r * 0.9))}px Outfit, sans-serif`);
    }
    ctx.restore();
  }

  function drawSquatGateEntity(ctx, gate, W, H) {
    // Ground-contact baseline at projected yBottom across the 3 converging tracks
    const ptCenter = projectPoint(0.5, gate.y, W, H);
    const s = ptCenter.scale;
    const ptLeft = projectPoint(0.04, gate.y, W, H);
    const ptRight = projectPoint(0.96, gate.y, W, H);
    const x = ptLeft.screenX;
    const w = Math.max(60, ptRight.screenX - ptLeft.screenX);

    const baseGateH = Math.min(H * 0.28, Math.max(140, H * 0.24));
    const gateH = baseGateH * s;
    const yBottom = ptCenter.screenY;
    const yTop = yBottom - gateH;
    const horizonAlpha = gate.y < 0.12 ? Math.max(0.1, (gate.y + 0.04) / 0.16) : 1;

    ctx.save();
    ctx.globalAlpha = horizonAlpha;

    // Glowing floor contact laser line + dark grounded shadow beneath pylons
    ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
    ctx.beginPath();
    ctx.ellipse(x + w * 0.09, yBottom, w * 0.09, 7 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x + w * 0.91, yBottom, w * 0.09, 7 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Glowing floor reflection strips extending forward beneath each pylon
    drawNeonLine(ctx, x + w * 0.03, yBottom + 3 * s, x + w * 0.16, yBottom + 3 * s, '#c44dff', 3 * s);
    drawNeonLine(ctx, x + w * 0.84, yBottom + 3 * s, x + w * 0.97, yBottom + 3 * s, '#c44dff', 3 * s);
    drawNeonLine(ctx, x + 20 * s, yBottom, x + w - 20 * s, yBottom, 'rgba(196, 77, 255, 0.72)', Math.max(1.5, 2.5 * s));

    const sprite = assets.sprites.squatGate;
    if (sprite && sprite.naturalWidth > 0 && sprite.naturalHeight > 0) {
      // Crop top/bottom transparent padding of squat_gate.png (y: 86..276 out of 288) and 3-slice pylons
      const sw = sprite.naturalWidth;
      const sh = sprite.naturalHeight;
      const srcY = Math.round(sh * 0.30);
      const srcH = Math.round(sh * 0.65);
      const leftPostSrcW = Math.round(sw * 0.175);
      const rightPostSrcW = Math.round(sw * 0.175);
      const beamSrcX = leftPostSrcW;
      const beamSrcW = sw - leftPostSrcW - rightPostSrcW;

      const spriteScale = gateH / srcH;
      const leftDestW = Math.min(w * 0.22, leftPostSrcW * spriteScale);
      const rightDestW = Math.min(w * 0.22, rightPostSrcW * spriteScale);
      const beamDestW = Math.max(10, w - leftDestW - rightDestW);

      // Left upright metallic pylon
      ctx.drawImage(sprite, 0, srcY, leftPostSrcW, srcH, x, yTop, leftDestW, gateH);
      // Center glowing purple chevron laser curtain spanning all 3 lanes
      ctx.drawImage(sprite, beamSrcX, srcY, beamSrcW, srcH, x + leftDestW - 2, yTop, beamDestW + 4, gateH);
      // Right upright metallic pylon
      ctx.drawImage(sprite, sw - rightPostSrcW, srcY, rightPostSrcW, srcH, x + w - rightDestW, yTop, rightDestW, gateH);
    } else {
      const postW = Math.min(76 * s, w * 0.12);
      [x, x + w - postW].forEach((px) => {
        drawNeonRect(ctx, px, yTop, postW, gateH, '#9d4edd', 2.5 * s, 0.35, 8 * s);
      });
      const beamX = x + postW - 4 * s;
      const beamW = w - postW * 2 + 8 * s;
      const beamH = gateH * 0.44;
      const beamY = yTop + gateH * 0.18;
      drawNeonRect(ctx, beamX, beamY, beamW, beamH, '#c44dff', 3 * s, 0.32, 8 * s);
      drawNeonLine(ctx, beamX + 8 * s, beamY + beamH * 0.3, beamX + beamW - 8 * s, beamY + beamH * 0.3, '#ff2bd6', 2.5 * s);
      drawNeonLine(ctx, beamX + 8 * s, beamY + beamH * 0.7, beamX + beamW - 8 * s, beamY + beamH * 0.7, '#ff2bd6', 2.5 * s);
    }

    const labelY = Math.max(68, yTop - 16 * s);
    const labelPx = Math.max(14, Math.round(24 * s));
    drawNeonText(ctx, 'SQUAT DOWN!', ptCenter.screenX, labelY, '#ff2bd6', `700 ${labelPx}px Outfit, sans-serif`);
    ctx.restore();
  }

  function drawHurdleEntity(ctx, hurdle, W, H) {
    // Ground-contact baseline at projected yBottom across single or all 3 converging tracks
    const isSingleLane = typeof hurdle.lane === 'number';
    const laneW = W / 3;
    const centerNormX = isSingleLane ? LANE_CENTERS[hurdle.lane] : 0.5;
    const ptCenter = projectPoint(centerNormX, hurdle.y, W, H);
    const s = ptCenter.scale;

    let x;
    let w;
    if (isSingleLane) {
      w = laneW * 0.88 * s;
      x = ptCenter.screenX - w / 2;
    } else {
      const ptLeft = projectPoint(0.04, hurdle.y, W, H);
      const ptRight = projectPoint(0.96, hurdle.y, W, H);
      x = ptLeft.screenX;
      w = Math.max(60, ptRight.screenX - ptLeft.screenX);
    }
    const centerX = ptCenter.screenX;

    const yBottom = ptCenter.screenY;
    const baseHurdleH = isSingleLane
      ? Math.min(H * 0.22, Math.max(96, H * 0.18))
      : Math.min(H * 0.26, Math.max(120, H * 0.23));
    const hurdleH = baseHurdleH * s;
    const yTop = yBottom - hurdleH;
    const horizonAlpha = hurdle.y < 0.12 ? Math.max(0.1, (hurdle.y + 0.04) / 0.16) : 1;

    ctx.save();
    ctx.globalAlpha = horizonAlpha;

    // Grounded shadow ovals beneath the hurdle stanchions + neon laser footprint
    ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
    ctx.beginPath();
    ctx.ellipse(x + w * 0.1, yBottom, w * 0.1, 6 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x + w * 0.9, yBottom, w * 0.1, 6 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    drawNeonLine(ctx, x + 12 * s, yBottom, x + w - 12 * s, yBottom, 'rgba(0, 245, 255, 0.55)', Math.max(1.5, 2 * s));

    const sprite = assets.sprites.hurdle;
    if (sprite && sprite.naturalWidth > 0 && sprite.naturalHeight > 0) {
      // 3-slice upright draw: preserve stanchion legs & cyan beacons cleanly at any width
      const sw = sprite.naturalWidth;
      const sh = sprite.naturalHeight;
      const leftPostSrcW = Math.round(sw * 0.168);
      const rightPostSrcW = Math.round(sw * 0.176);
      const barSrcX = leftPostSrcW;
      const barSrcW = sw - leftPostSrcW - rightPostSrcW;

      const spriteScale = hurdleH / sh;
      const leftDestW = Math.min(w * 0.24, leftPostSrcW * spriteScale);
      const rightDestW = Math.min(w * 0.24, rightPostSrcW * spriteScale);
      const barDestW = Math.max(10, w - leftDestW - rightDestW);

      ctx.drawImage(sprite, 0, 0, leftPostSrcW, sh, x, yTop, leftDestW, hurdleH);
      ctx.drawImage(sprite, barSrcX, 0, barSrcW, sh, x + leftDestW - 2, yTop, barDestW + 4, hurdleH);
      ctx.drawImage(sprite, sw - rightPostSrcW, 0, rightPostSrcW, sh, x + w - rightDestW, yTop, rightDestW, hurdleH);
    } else {
      // Procedural upright 3D-style barrier fallback matching uploaded hurdle silhouette
      const postW = Math.min((isSingleLane ? 34 : 72) * s, w * 0.13);
      const barH = hurdleH * 0.34;
      const barY = yTop + hurdleH * 0.22;

      [x, x + w - postW].forEach((px) => {
        drawNeonRect(ctx, px, yTop + 18 * s, postW, hurdleH - 18 * s, '#2980ff', 2.5 * s, 0.38, 8 * s);
        drawNeonCircle(ctx, px + postW / 2, yTop + 12 * s, (isSingleLane ? 7 : 10) * s, '#00f5ff', 2.5 * s, 0.7);
      });

      const barX = x + postW - 4 * s;
      const barW = w - postW * 2 + 8 * s;
      ctx.save();
      ctx.beginPath();
      ctx.rect(barX, barY, barW, barH);
      ctx.clip();
      const stripeW = Math.max(10, (isSingleLane ? 24 : 36) * s);
      for (let sx = barX - barH; sx < barX + barW + barH; sx += stripeW) {
        ctx.fillStyle = Math.floor((sx - barX) / stripeW) % 2 === 0 ? '#ff3131' : '#f5f8ff';
        ctx.beginPath();
        ctx.moveTo(sx, barY);
        ctx.lineTo(sx + stripeW, barY);
        ctx.lineTo(sx + stripeW - 18 * s, barY + barH);
        ctx.lineTo(sx - 18 * s, barY + barH);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      drawNeonRect(ctx, barX, barY, barW, barH, '#ff3131', 2.5 * s, 0, 6 * s);
    }

    const label = settings.hurdleStyle === 'high_knee' ? 'HIGH KNEES!' : 'JUMP HURDLE!';
    const labelY = Math.max(68, yTop - 16 * s);
    const labelPx = Math.max(12, Math.round((isSingleLane ? 18 : 22) * s));
    drawNeonText(ctx, label, centerX, labelY, '#ffd500', `700 ${labelPx}px Outfit, sans-serif`);
    ctx.restore();
  }

  function drawLungePadEntity(ctx, pad, W, H, laneW) {
    // Positioned at depthZ = 0.58 (~25-30 cm ahead of the Action Line)
    const pt = projectPoint(LANE_CENTERS[pad.spec.lane], LUNGE_PAD_DEPTH_Z, W, H);
    const s = pt.scale;
    const cx = pt.screenX;
    const cy = pt.screenY;

    const foreshorten = 1 - settings.perspectiveStrength * 0.25;
    const padW = Math.min(laneW * 0.78, 236) * s;
    const padH = padW * foreshorten;
    const color = pad.spec.color;

    // Grounded metallic plate rim shadow underneath the flat floor pad
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 5 * s, padW * 0.52, padH * 0.48, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const sprite = assets.sprites.lungePad;
    if (sprite) {
      ctx.drawImage(sprite, cx - padW / 2, cy - padH / 2, padW, padH);
    } else {
      drawNeonRect(ctx, cx - padW / 2, cy - padH / 2, padW, padH, color, 3 * s, 0.16, 16 * s);
      // Glowing forward chevron flattened to match floor angle
      const chevH = 16 * foreshorten * s;
      drawNeonLine(ctx, cx - 26 * s, cy + chevH, cx, cy - chevH, color, 3 * s);
      drawNeonLine(ctx, cx, cy - chevH, cx + 26 * s, cy + chevH, color, 3 * s);
    }

    // Perspective-warped elliptical countdown ring around the plate
    const ringRx = padW * 0.58;
    const ringRy = ringRx * foreshorten;
    const pct = pad.phase === 'active' ? Math.max(0, 1 - pad.timer / pad.maxTime) : 1;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(3, 6 * s);
    ctx.globalAlpha = 0.88;
    ctx.beginPath();
    ctx.ellipse(cx, cy, ringRx, ringRy, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
    ctx.stroke();
    ctx.restore();

    const mainText = pad.phase === 'return_wait' ? 'STEP BACK!' : pad.spec.label;
    drawNeonText(
      ctx,
      mainText,
      cx,
      cy - ringRy - 20 * s,
      color,
      `700 ${Math.max(16, Math.round(25 * s))}px Outfit, sans-serif`
    );
  }

  function drawSquatDepthGauges(ctx, W, H) {
    const barW = 14;
    const barH = H * 0.46;
    const topY = H * 0.27;
    const depth = Math.min(0.45, state.currentSquatDepth);
    const fillRatio = Math.min(1, depth / 0.36);

    const isChild = settings.userMode === 'child';
    const deepT = isChild ? 0.28 : 0.32;
    const fillColor = depth >= deepT ? '#ffd500' : depth >= 0.18 ? '#00f5ff' : '#39ff14';

    [14, W - 14 - barW].forEach((bx) => {
      drawNeonRect(ctx, bx, topY, barW, barH, '#c44dff', 2, 0.08, 6);
      const fillH = barH * fillRatio;
      ctx.fillStyle = fillColor;
      ctx.fillRect(bx + 2, topY + barH - fillH, barW - 4, fillH);
    });
  }

  function drawPlayerFootHalos(ctx, W, H) {
    const ptL = projectPoint(state.liveFootLeft.x, state.liveFootLeft.y, W, H);
    const ptR = projectPoint(state.liveFootRight.x, state.liveFootRight.y, W, H);
    const lx = ptL.screenX;
    const ly = ptL.screenY;
    const rx = ptR.screenX;
    const ry = ptR.screenY;
    const foreshortenY = 1 - settings.perspectiveStrength * 0.22;

    if (state.shieldActive && settings.userMode === 'child') {
      const midX = (lx + rx) * 0.5;
      const midY = (ly + ry) * 0.5;
      const midS = (ptL.scale + ptR.scale) * 0.5;
      drawNeonCircle(ctx, midX, midY, 56 * midS, '#00f5ff', 2, 0.08);
    }

    const lLiftScale = (1 + Math.min(0.45, state.liveLeftLift * 2)) * ptL.scale;
    const rLiftScale = (1 + Math.min(0.45, state.liveRightLift * 2)) * ptR.scale;

    ctx.save();
    ctx.translate(lx, ly);
    ctx.scale(1, foreshortenY);
    drawNeonCircle(ctx, 0, 0, 24 * lLiftScale, '#00f5ff', 3, 0.28);
    ctx.restore();
    drawNeonText(ctx, 'L', lx, ly, '#ffffff', `700 ${Math.max(13, Math.round(18 * ptL.scale))}px "JetBrains Mono", monospace`);

    ctx.save();
    ctx.translate(rx, ry);
    ctx.scale(1, foreshortenY);
    drawNeonCircle(ctx, 0, 0, 24 * rLiftScale, '#ff2bd6', 3, 0.28);
    ctx.restore();
    drawNeonText(ctx, 'R', rx, ry, '#ffffff', `700 ${Math.max(13, Math.round(18 * ptR.scale))}px "JetBrains Mono", monospace`);
  }

  function fillRoundedRect(ctx, x, y, w, h, radius, fillStyle) {
    const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
    ctx.save();
    ctx.beginPath();
    if (r === 0) {
      ctx.rect(x, y, w, h);
    } else {
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
    ctx.fillStyle = fillStyle;
    ctx.fill();
    ctx.restore();
  }

  function drawHud(ctx, W, H, timeSec) {
    // Front-edge HUD band (y: 0.02..0.11 on projector; drops slightly below quick buttons on narrow screens)
    const isWide = W >= 900;
    const hudTop = isWide ? Math.max(10, Math.round(H * 0.02)) : 56;
    const hudH = Math.max(54, Math.min(82, Math.round(H * 0.088)));
    const leftX = 14;
    const rightReserve = isWide ? 268 : 14;
    const usableW = Math.max(280, W - leftX - rightReserve);

    const gap = usableW >= 700 ? 14 : 6;
    const leftW =
      usableW >= 700 ? Math.min(240, Math.round(usableW * 0.26)) : Math.floor(usableW * 0.28);
    const rightW =
      usableW >= 700 ? Math.min(255, Math.round(usableW * 0.27)) : Math.floor(usableW * 0.30);
    const availableCenter = Math.max(120, usableW - leftW - rightW - gap * 2);
    const centerW = Math.min(380, availableCenter);
    const rightX = leftX + usableW - rightW;
    const centerZoneStart = leftX + leftW + gap;
    const centerX = Math.max(centerZoneStart, Math.round((centerZoneStart + rightX - gap - centerW) * 0.5));

    const lvlSpec = getLevelSpec(state.level);
    const barPad = leftW < 150 ? 8 : 10;

    // 1. Left Pill — LEVEL + Horizontal Progress Bar
    fillRoundedRect(ctx, leftX, hudTop, leftW, hudH, 12, 'rgba(0, 0, 0, 0.78)');
    drawNeonRect(ctx, leftX, hudTop, leftW, hudH, '#00f5ff', 2, 0.12, 12);

    const lvlFontSize = Math.min(Math.round(hudH * 0.35), Math.round(leftW * 0.16));
    drawNeonText(
      ctx,
      `LVL ${state.level}`,
      leftX + barPad,
      hudTop + hudH * 0.36,
      '#00f5ff',
      `700 ${lvlFontSize}px Outfit, sans-serif`,
      'left'
    );
    if (leftW >= 150) {
      drawNeonText(
        ctx,
        lvlSpec.label.toUpperCase(),
        leftX + leftW - barPad,
        hudTop + hudH * 0.36,
        '#a8b4c8',
        `600 ${Math.max(10, Math.min(13, Math.round(hudH * 0.17)))}px "JetBrains Mono", monospace`,
        'right'
      );
    }

    const barX = leftX + barPad;
    const barW = leftW - barPad * 2;
    const barH = 8;
    const barY = hudTop + hudH - 16;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(barX, barY, barW, barH);

    const phaseOrder = getEnabledPhaseOrder();
    const phaseIdx = Math.max(0, phaseOrder.indexOf(state.phaseId));
    const subProgress =
      state.phaseId === 'cardioWave'
        ? Math.min(1, state.phaseTimer / Math.max(1, state.phaseDuration))
        : Math.min(1, state.phaseRepIndex / Math.max(1, state.phaseRepTotal));
    const circuitProgress = Math.max(0.04, Math.min(1, (phaseIdx + subProgress) / Math.max(1, phaseOrder.length)));

    const fillRatio = !settings.autoLevelUp ? 1 : circuitProgress;
    ctx.fillStyle = state.level >= 10 ? '#ffd500' : !settings.autoLevelUp ? '#a8b4c8' : '#39ff14';
    ctx.fillRect(barX, barY, barW * fillRatio, barH);

    // 2. Center Pill — POINTS (Largest Number) + Pulsing COMBO Tag
    const pulseActive = state.comboPulseTimer > 0;
    const pulseScale = pulseActive ? 1 + 0.08 * Math.sin((state.comboPulseTimer / 0.35) * Math.PI) : 1;
    fillRoundedRect(ctx, centerX, hudTop, centerW, hudH, 12, 'rgba(0, 0, 0, 0.78)');
    drawNeonRect(ctx, centerX, hudTop, centerW, hudH, '#ffd500', 2.2, 0.12, 12);

    const scoreStr = String(state.score).padStart(5, '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const comboStr = `x${state.combo} COMBO`;
    const scoreFont = Math.max(16, Math.min(Math.round(hudH * 0.50), Math.round(centerW * 0.13)));
    const comboFont = Math.max(10, Math.min(Math.round(hudH * 0.22), Math.round(centerW * 0.068)));

    drawNeonText(
      ctx,
      scoreStr,
      centerX + centerW * 0.37,
      hudTop + hudH * 0.52,
      '#ffd500',
      `700 ${scoreFont}px "JetBrains Mono", monospace`,
      'center'
    );

    ctx.save();
    ctx.translate(centerX + centerW * 0.78, hudTop + hudH * 0.52);
    ctx.scale(pulseScale, pulseScale);
    drawNeonText(
      ctx,
      comboStr,
      0,
      0,
      state.combo >= 4 ? '#ff2bd6' : '#39ff14',
      `700 ${comboFont}px Outfit, sans-serif`,
      'center'
    );
    ctx.restore();

    // 3. Right Pill — TIME & PHASE
    fillRoundedRect(ctx, rightX, hudTop, rightW, hudH, 12, 'rgba(0, 0, 0, 0.78)');
    drawNeonRect(ctx, rightX, hudTop, rightW, hudH, '#ff2bd6', 2, 0.10, 12);

    const mins = Math.floor(state.timeRemaining / 60);
    const secs = Math.floor(state.timeRemaining % 60);
    const timerStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const repVal = `${Math.min(state.phaseRepIndex + 1, state.phaseRepTotal)}/${state.phaseRepTotal}`;
    const phaseShort = {
      cardioWave: 'RAILS',
      jumpingJacks: `JACKS • ${repVal}`,
      squatGates: `SQUAT • ${repVal}`,
      turboLunges: `LUNGE • ${repVal}`,
      stripedHurdles: `HURDLE • ${repVal}`,
    };
    const phaseChip = phaseShort[state.phaseId] || 'RAILS';

    drawNeonText(
      ctx,
      timerStr,
      rightX + rightW * 0.5,
      hudTop + hudH * 0.36,
      state.timeRemaining <= 10 ? '#ff3131' : '#39ff14',
      `700 ${Math.min(Math.round(hudH * 0.36), Math.round(rightW * 0.18))}px "JetBrains Mono", monospace`,
      'center'
    );
    drawNeonText(
      ctx,
      phaseChip,
      rightX + rightW * 0.5,
      hudTop + hudH * 0.75,
      '#ffd500',
      `700 ${Math.max(10, Math.min(Math.round(hudH * 0.20), Math.round(rightW * 0.095)))}px Outfit, sans-serif`,
      'center'
    );

    // 4. Front-Edge LEVEL COMPLETED! Triumph Banner (never flashes whole floor white)
    if (state.levelUpBannerTimer > 0) {
      const alpha = Math.min(1, state.levelUpBannerTimer / 0.45) * (0.80 + 0.20 * Math.sin(timeSec * 16));
      const bw = Math.min(520, W * 0.86);
      const bh = 58;
      const bx = W / 2 - bw / 2;
      const by = hudTop + hudH + 10;
      const doneLvl = state.completedLevelBanner || Math.max(1, state.level - 1);
      const headline = `LEVEL ${doneLvl} COMPLETED!`;
      const subline =
        state.levelBannerMode === 'completed_up'
          ? `NEXT: LEVEL ${state.level} \u2022 ${lvlSpec.label.toUpperCase()} (${lvlSpec.speedMult.toFixed(2)}x SPEED)`
          : `AWESOME PACE! \u2022 ${lvlSpec.speedMult.toFixed(2)}x SPEED`;

      ctx.save();
      ctx.globalAlpha = alpha;
      fillRoundedRect(ctx, bx, by, bw, bh, 12, 'rgba(0, 0, 0, 0.88)');
      drawNeonRect(ctx, bx, by, bw, bh, '#ffd500', 2.5, 0.18, 12);
      drawNeonText(
        ctx,
        headline,
        W / 2,
        by + 20,
        '#ffd500',
        `700 ${Math.min(22, Math.round(bw * 0.048))}px Outfit, sans-serif`,
        'center'
      );
      drawNeonText(
        ctx,
        subline,
        W / 2,
        by + 42,
        '#39ff14',
        `700 ${Math.max(11, Math.min(15, Math.round(bw * 0.03)))}px "JetBrains Mono", monospace`,
        'center'
      );
      ctx.restore();
    }
  }

  function drawDebugPip(ctx, W, H, rawPlayerState) {
    if (!settings.debugPip) return;
    const pipW = 192;
    const pipH = 144;
    const px = 14;
    const py = H - pipH - 14;

    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(px, py, pipW, pipH);

    const video = cameraManager.getVideoElement();
    if (cameraManager.isActive() && video.videoWidth > 0) {
      ctx.save();
      if (cameraManager.isMirrored()) {
        ctx.translate(px + pipW, py);
        ctx.scale(-1, 1);
        ctx.drawImage(video, 0, 0, pipW, pipH);
      } else {
        ctx.drawImage(video, px, py, pipW, pipH);
      }
      ctx.restore();
    }

    drawNeonRect(ctx, px, py, pipW, pipH, '#00f5ff', 1.5, 0, 6);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
    ctx.fillRect(px, py + pipH - 42, pipW, 42);
    const fps = rawPlayerState ? rawPlayerState.fps : 0;
    const sq = Math.round(state.currentSquatDepth * 100);
    drawNeonText(
      ctx,
      `FPS:${fps} SQ:${sq}%`,
      px + 8,
      py + pipH - 28,
      '#39ff14',
      '600 12px "JetBrains Mono", monospace',
      'left'
    );
    drawNeonText(
      ctx,
      `L(${state.liveFootLeft.x.toFixed(2)},${state.liveFootLeft.y.toFixed(2)}) R(${state.liveFootRight.x.toFixed(2)},${state.liveFootRight.y.toFixed(2)})`,
      px + 8,
      py + pipH - 12,
      '#00f5ff',
      '600 11px "JetBrains Mono", monospace',
      'left'
    );
    ctx.restore();
  }

  function renderReadyOverlay(ctx, W, H) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(0, 0, W, H);

    drawNeonText(ctx, 'NEON CARDIO DASH', W / 2, H * 0.28, '#00f5ff', '700 46px Outfit, sans-serif');
    drawNeonText(
      ctx,
      `${settings.userMode === 'child' ? 'Child' : 'Adult'} Mode · Start LVL ${settings.startingLevel} · ${
        settings.hurdleStyle === 'high_knee' ? 'High-Knee Safe' : 'Jump Hurdles'
      } · ${settings.sessionDurationSec}s · ${settings.repsPerSet} Reps/Set`,
      W / 2,
      H * 0.37,
      '#a8b4c8',
      '600 18px "Plus Jakarta Sans", sans-serif'
    );

    const btnW = Math.min(300, W * 0.72);
    const btnH = 62;
    const sx = W / 2 - btnW / 2;
    const sy = H * 0.48;
    hitboxes.startBtn = { x: sx, y: sy, w: btnW, h: btnH };
    drawNeonRect(ctx, sx, sy, btnW, btnH, '#39ff14', 3, 0.22, 12);
    drawNeonText(ctx, 'START GAME', W / 2, sy + btnH / 2, '#ffffff', '700 24px Outfit, sans-serif');

    const cx = W / 2 - btnW / 2;
    const cy = sy + btnH + 18;
    const ch = 48;
    hitboxes.calibBtn = { x: cx, y: cy, w: btnW, h: ch };
    drawNeonRect(ctx, cx, cy, btnW, ch, '#00f5ff', 2, 0.1, 10);
    drawNeonText(ctx, '3s Stance Calibration + Start', W / 2, cy + ch / 2, '#00f5ff', '600 17px Outfit, sans-serif');

    drawNeonText(
      ctx,
      'Keyboard Test: A/D or Arrows = Move · X = Straddle · S/Down = Squat · Space = Jump · Q/E = Lunge',
      W / 2,
      H * 0.88,
      '#76849b',
      '500 14px "Plus Jakarta Sans", sans-serif'
    );
  }

  // ==================== THERAPIST DRAWER CONTROLS ====================

  function mountDrawerControls(container, activeShell) {
    const renderControls = () => {
      container.innerHTML = `
        <div>
          <span class="drawer-section-label">User Mode</span>
          <div class="drawer-segmented">
            <button type="button" class="drawer-seg-btn ${settings.userMode === 'child' ? 'is-active' : ''}" data-mode="child">Child</button>
            <button type="button" class="drawer-seg-btn ${settings.userMode === 'adult' ? 'is-active' : ''}" data-mode="adult">Adult</button>
          </div>
        </div>

        <div>
          <span class="drawer-section-label">Hurdle Style</span>
          <div class="drawer-segmented">
            <button type="button" class="drawer-seg-btn ${settings.hurdleStyle === 'jump' ? 'is-active' : ''}" data-hurdle="jump">Jump</button>
            <button type="button" class="drawer-seg-btn ${settings.hurdleStyle === 'high_knee' ? 'is-active' : ''}" data-hurdle="high_knee">High-Knee (Joint-Safe)</button>
          </div>
        </div>

        <div>
          <span class="drawer-section-label">Track Style</span>
          <div class="drawer-segmented">
            <button type="button" class="drawer-seg-btn ${settings.trackStyle === 'neon' ? 'is-active' : ''}" data-track-style="neon">Neon</button>
            <button type="button" class="drawer-seg-btn ${settings.trackStyle === 'classic' ? 'is-active' : ''}" data-track-style="classic">Classic</button>
          </div>
        </div>

        <div class="drawer-slider-row">
          <div class="drawer-slider-head">
            <span>Track Speed</span>
            <strong id="cdSpeedVal">${settings.speedMultiplier.toFixed(1)}x</strong>
          </div>
          <input type="range" class="drawer-range" id="cdSpeedSlider" min="0.5" max="1.8" step="0.1" value="${settings.speedMultiplier}" />
        </div>

        <div class="drawer-slider-row">
          <div class="drawer-slider-head">
            <span>3D Perspective Angle</span>
            <strong id="cdPerspectiveVal">${Math.round(settings.perspectiveStrength * 100)}%</strong>
          </div>
          <input type="range" class="drawer-range" id="cdPerspectiveSlider" min="0" max="100" step="5" value="${Math.round(settings.perspectiveStrength * 100)}" />
        </div>

        <div>
          <span class="drawer-section-label">Starting Level (${settings.startingLevel} · ${getLevelSpec(settings.startingLevel).label} ${getLevelSpec(settings.startingLevel).speedMult.toFixed(2)}x)</span>
          <div class="drawer-segmented">
            ${LEVEL_PROGRESSION.map(
              (lvl) =>
                `<button type="button" class="drawer-seg-btn ${settings.startingLevel === lvl.level ? 'is-active' : ''}" data-start-level="${lvl.level}">${lvl.level}</button>`
            ).join('')}
          </div>
        </div>

        <div>
          <span class="drawer-section-label">Auto Level-Up</span>
          <div class="drawer-segmented">
            <button type="button" class="drawer-seg-btn ${settings.autoLevelUp ? 'is-active' : ''}" data-auto-level="on">ON</button>
            <button type="button" class="drawer-seg-btn ${!settings.autoLevelUp ? 'is-active' : ''}" data-auto-level="off">OFF (Lock Level)</button>
          </div>
        </div>

        <div>
          <span class="drawer-section-label">Session Timer</span>
          <div class="drawer-segmented">
            ${[60, 120, 180, 300]
              .map(
                (sec) =>
                  `<button type="button" class="drawer-seg-btn ${settings.sessionDurationSec === sec ? 'is-active' : ''}" data-timer="${sec}">${sec}s</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="drawer-slider-row">
          <div class="drawer-slider-head">
            <span>Reps per Set</span>
            <strong id="cdRepsVal">${settings.repsPerSet}</strong>
          </div>
          <input type="range" class="drawer-range" id="cdRepsSlider" min="3" max="10" step="1" value="${settings.repsPerSet}" />
        </div>

        <div>
          <span class="drawer-section-label">Enabled Exercises</span>
          <div class="drawer-toggle-grid">
            ${[
              ['cardioWave', 'Cardio Rail Waves'],
              ['jumpingJacks', 'Jumping Jacks'],
              ['squatGates', 'Squat Gates'],
              ['turboLunges', 'Turbo Lunges'],
              ['stripedHurdles', 'Striped Hurdles'],
            ]
              .map(
                ([key, label]) => `
              <label class="drawer-check-row">
                <span>${label}</span>
                <input type="checkbox" data-phase="${key}" ${settings.phasesEnabled[key] ? 'checked' : ''} />
              </label>
            `
              )
              .join('')}
          </div>
        </div>

        <div class="drawer-slider-row">
          <div class="drawer-slider-head">
            <span>Music Volume</span>
            <strong id="cdMusicVal">${Math.round(settings.musicVolume * 100)}%</strong>
          </div>
          <input type="range" class="drawer-range" id="cdMusicSlider" min="0" max="1" step="0.05" value="${settings.musicVolume}" />
        </div>

        <div class="drawer-toggle-grid">
          <label class="drawer-check-row">
            <span>SFX Sound Effects</span>
            <input type="checkbox" id="cdSfxToggle" ${settings.sfxEnabled ? 'checked' : ''} />
          </label>
          <label class="drawer-check-row">
            <span>AI Voice Coach</span>
            <input type="checkbox" id="cdVoiceToggle" ${settings.voiceCoachEnabled ? 'checked' : ''} />
          </label>
          <label class="drawer-check-row">
            <span>Debug Camera PIP</span>
            <input type="checkbox" id="cdPipToggle" ${settings.debugPip ? 'checked' : ''} />
          </label>
        </div>

        <button type="button" class="drawer-btn" id="cdFinishEarlyBtn">Finish &amp; View Summary</button>
      `;

      container.querySelectorAll('[data-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          settings.userMode = btn.dataset.mode;
          if (settings.userMode === 'child') {
            settings.hurdleStyle = 'jump';
            if (state) state.shieldActive = true;
          }
          renderControls();
        });
      });

      container.querySelectorAll('[data-hurdle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          settings.hurdleStyle = btn.dataset.hurdle;
          renderControls();
        });
      });

      container.querySelectorAll('[data-track-style]').forEach((btn) => {
        btn.addEventListener('click', () => {
          settings.trackStyle = btn.dataset.trackStyle;
          renderControls();
        });
      });

      container.querySelectorAll('[data-start-level]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextLvl = Number(btn.dataset.startLevel) || 1;
          settings.startingLevel = nextLvl;
          if (state) {
            state.level = nextLvl;
            state.highestLevelReached = Math.max(state.highestLevelReached, nextLvl);
            state.levelPointsProgress = 0;
          }
          renderControls();
        });
      });

      container.querySelectorAll('[data-auto-level]').forEach((btn) => {
        btn.addEventListener('click', () => {
          settings.autoLevelUp = btn.dataset.autoLevel === 'on';
          renderControls();
        });
      });

      container.querySelectorAll('[data-timer]').forEach((btn) => {
        btn.addEventListener('click', () => {
          settings.sessionDurationSec = Number(btn.dataset.timer);
          if (state && state.screen === 'ready') {
            state.timeRemaining = settings.sessionDurationSec;
          }
          renderControls();
        });
      });

      const speedSlider = container.querySelector('#cdSpeedSlider');
      speedSlider.addEventListener('input', () => {
        settings.speedMultiplier = Number(speedSlider.value);
        container.querySelector('#cdSpeedVal').textContent = `${settings.speedMultiplier.toFixed(1)}x`;
      });

      const perspectiveSlider = container.querySelector('#cdPerspectiveSlider');
      perspectiveSlider.addEventListener('input', () => {
        const pct = Number(perspectiveSlider.value);
        settings.perspectiveStrength = Math.max(0, Math.min(1, pct / 100));
        container.querySelector('#cdPerspectiveVal').textContent = `${pct}%`;
        savePerspectiveStrength(settings.perspectiveStrength);
      });

      const repsSlider = container.querySelector('#cdRepsSlider');
      repsSlider.addEventListener('input', () => {
        settings.repsPerSet = Number(repsSlider.value);
        container.querySelector('#cdRepsVal').textContent = String(settings.repsPerSet);
        if (state) state.phaseRepTotal = settings.repsPerSet;
      });

      container.querySelectorAll('[data-phase]').forEach((cb) => {
        cb.addEventListener('change', () => {
          settings.phasesEnabled[cb.dataset.phase] = cb.checked;
        });
      });

      const musicSlider = container.querySelector('#cdMusicSlider');
      musicSlider.addEventListener('input', () => {
        settings.musicVolume = Number(musicSlider.value);
        assets.setMusicVolume(settings.musicVolume);
        container.querySelector('#cdMusicVal').textContent = `${Math.round(settings.musicVolume * 100)}%`;
      });

      container.querySelector('#cdSfxToggle').addEventListener('change', (e) => {
        settings.sfxEnabled = e.target.checked;
        assets.sfxEnabled = settings.sfxEnabled;
      });

      container.querySelector('#cdVoiceToggle').addEventListener('change', (e) => {
        settings.voiceCoachEnabled = e.target.checked;
        voice.setEnabled(settings.voiceCoachEnabled);
      });

      container.querySelector('#cdPipToggle').addEventListener('change', (e) => {
        settings.debugPip = e.target.checked;
      });

      container.querySelector('#cdFinishEarlyBtn').addEventListener('click', () => {
        const backdrop = activeShell.root.querySelector('#runnerDrawerBackdrop');
        if (backdrop) {
          backdrop.hidden = true;
          backdrop.setAttribute('aria-hidden', 'true');
        }
        activeShell.drawerOpen = false;
        finishSession(activeShell);
      });
    };

    renderControls();
  }

  // ==================== INPUT LISTENERS ====================

  function onKeyDown(e) {
    if (shell.isPaused()) return;
    keysHeld.add(e.code);
    keyState.lastActiveAt = performance.now();

    if (state.screen === 'ready') {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        beginStartSequence(true);
      }
      return;
    }

    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      keyState.lane = Math.max(0, keyState.lane - 1);
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      keyState.lane = Math.min(2, keyState.lane + 1);
    } else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      keyState.jumpImpulseSec = 0.48;
    } else if (e.code === 'KeyQ' || e.code === 'Digit1') {
      keyState.lungeImpulseFoot = 'left';
      keyState.lungeImpulseSec = 0.55;
    } else if (e.code === 'KeyE' || e.code === 'Digit2') {
      keyState.lungeImpulseFoot = 'right';
      keyState.lungeImpulseSec = 0.55;
    }
  }

  function onKeyUp(e) {
    keysHeld.delete(e.code);
  }

  function onCanvasPointerDown(e) {
    if (shell.isPaused() || !state || state.screen !== 'ready' || !canvasRef) return;
    const rect = canvasRef.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    const hit = (box) => box && px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h;
    if (hit(hitboxes.startBtn)) {
      beginStartSequence(true);
    } else if (hit(hitboxes.calibBtn)) {
      beginStartSequence(false);
    }
  }

  // ==================== LIFECYCLE HOOKS ====================

  return {
    mountDrawerControls,

    init(ctx) {
      canvasRef = ctx.canvas;
      state = createInitialState();
      assets.preload();
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      canvasRef.addEventListener('pointerdown', onCanvasPointerDown);
    },

    update(dt, rawPlayerState, activeShell) {
      if (!state) return;

      if (state.screen === 'stance_calib') {
        updateStanceCalibration(dt, rawPlayerState);
        return;
      }

      if (state.screen === 'countdown') {
        state.countdownTimer -= dt;
        const ceilVal = Math.ceil(state.countdownTimer);
        if (ceilVal < state.lastCountdownInt && ceilVal >= 1) {
          state.lastCountdownInt = ceilVal;
          audio.playCountdown(false);
        }
        if (state.countdownTimer <= 0) {
          audio.playCountdown(true);
          startGameplay();
        }
        return;
      }

      if (state.screen === 'playing') {
        updateGameplay(dt, rawPlayerState, activeShell);
      }
    },

    render(ctx, width, height, rawPlayerState, activeShell) {
      if (!state) return;

      // Sync music ducking/pausing cleanly when shell pauses or mutes
      const pausedNow = activeShell.isPaused();
      if (pausedNow !== wasShellPaused) {
        wasShellPaused = pausedNow;
        assets.setDucked(pausedNow);
      }

      const laneW = width / 3;
      const timeSec = performance.now() / 1000;

      ctx.save();
      if (state.shakeTimer > 0) {
        const sx = (Math.random() - 0.5) * 6; // Subtle 3px shake
        const sy = (Math.random() - 0.5) * 6;
        ctx.translate(sx, sy);
      }

      // 1. Railway Tracks & Zones
      drawTracks(ctx, width, height, laneW);

      // 2. Telegraph Red Warning Arrows (Top 15%)
      state.warnings.forEach((w) => {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 18);
        const ptWarn = projectPoint(LANE_CENTERS[w.lane], TELEGRAPH_ZONE_BOTTOM * 0.62, width, height);
        const wr = Math.max(14, 24 * ptWarn.scale);
        ctx.save();
        ctx.globalAlpha = 0.45 + 0.55 * pulse;
        drawNeonCircle(ctx, ptWarn.screenX, ptWarn.screenY, wr, '#ff3131', Math.max(2, 3 * ptWarn.scale), 0.25);
        drawNeonText(
          ctx,
          '!',
          ptWarn.screenX,
          ptWarn.screenY + 1,
          '#ffffff',
          `700 ${Math.max(16, Math.round(28 * ptWarn.scale))}px Outfit, sans-serif`
        );
        ctx.restore();
      });

      // 3. Coins (2.5D hovering spin + ground shadow, far-to-near painter order)
      const sortedCoins = state.coins.length > 1 ? [...state.coins].sort((a, b) => a.y - b.y) : state.coins;
      sortedCoins.forEach((c) => drawCoinEntity(ctx, c, width, height, timeSec));

      // 4. Lunge Pad (2.5D flat floor plate at depthZ = 0.58)
      if (state.lungePad && state.phaseId === 'turboLunges') {
        drawLungePadEntity(ctx, state.lungePad, width, height, laneW);
      }

      // 5. Trains with 2.5D rail alignment, ground shadows & perspective headlights (far-to-near)
      const sortedTrains = state.trains.length > 1 ? [...state.trains].sort((a, b) => a.y - b.y) : state.trains;
      sortedTrains.forEach((t) => drawTrainEntity(ctx, t.lane, t.y, t.variantIndex, width, height, timeSec));

      // 6. Squat Gates & Hurdles (far-to-near)
      const sortedGates =
        state.squatGates.length > 1 ? [...state.squatGates].sort((a, b) => a.y - b.y) : state.squatGates;
      sortedGates.forEach((g) => drawSquatGateEntity(ctx, g, width, height));

      const sortedHurdles =
        state.hurdles.length > 1 ? [...state.hurdles].sort((a, b) => a.y - b.y) : state.hurdles;
      sortedHurdles.forEach((h) => drawHurdleEntity(ctx, h, width, height));

      // 7. Live Squat Depth Gauge Bars during Squat Gates
      if (state.phaseId === 'squatGates' || state.currentSquatDepth > 0.05) {
        drawSquatDepthGauges(ctx, width, height);
      }

      // 8. Live Neon Foot Halos (L Cyan, R Magenta)
      drawPlayerFootHalos(ctx, width, height);

      // 9. Particle Bursts & Popups (projected into 2.5D floor coordinates)
      state.particles.forEach((p) => {
        const pt = projectPoint(p.x, p.y, width, height);
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(pt.screenX, pt.screenY, Math.max(1.5, p.size * pt.scale), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      state.popups.forEach((pop) => {
        const pt = projectPoint(pop.x, pop.y, width, height);
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, pop.timer / pop.maxTimer));
        drawNeonText(
          ctx,
          pop.text,
          pt.screenX,
          pt.screenY,
          pop.color,
          `700 ${Math.max(18, Math.round(28 * pt.scale))}px Outfit, sans-serif`
        );
        ctx.restore();
      });

      // 10. Minimal Top HUD & Debug PIP
      drawHud(ctx, width, height, timeSec);
      drawDebugPip(ctx, width, height, rawPlayerState);

      ctx.restore();

      // 11. Pre-game Overlays
      if (state.screen === 'ready') {
        renderReadyOverlay(ctx, width, height);
      } else if (state.screen === 'stance_calib') {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(0, 0, width, height);
        const pct = Math.min(100, Math.round((state.calibSamples.length / 30) * 100));
        drawNeonText(ctx, 'STAND TALL IN NEUTRAL STANCE', width / 2, height * 0.42, '#00f5ff', '700 32px Outfit, sans-serif');
        drawNeonText(
          ctx,
          `Calibrating body proportions... ${pct}%`,
          width / 2,
          height * 0.52,
          '#ffd500',
          '600 22px "JetBrains Mono", monospace'
        );
      } else if (state.screen === 'countdown') {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.fillRect(0, 0, width, height);
        const num = Math.max(1, Math.ceil(state.countdownTimer));
        drawNeonText(ctx, String(num), width / 2, height * 0.48, '#ffd500', '700 96px Outfit, sans-serif');
        drawNeonText(ctx, 'GET READY!', width / 2, height * 0.34, '#00f5ff', '700 28px Outfit, sans-serif');
      }
    },

    onResize() {
      // Responsive normalized coordinates scale dynamically on resize
    },

    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (canvasRef) {
        canvasRef.removeEventListener('pointerdown', onCanvasPointerDown);
      }
      voice.stop();
      assets.dispose();
    },
  };
}
