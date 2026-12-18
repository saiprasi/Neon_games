import { audioEngine } from '../core/audio.js';
import {
  drawMirrorSkeletonOnCanvas,
  getSavedHeadsetRoomCode,
  renderPairingQrToCanvas,
  trackerLink,
} from '../core/trackerLink.js';

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js';
const GLTF_LOADER_URL = 'https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/loaders/GLTFLoader.js';
const USD_LOADER_URL = 'https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/loaders/USDLoader.js';
const ROOM_ENV_URL = 'https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/environments/RoomEnvironment.js';

const XR_ASSETS = {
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
  },
  usdz: {
    squatGate: ['/assets/squat_gate.usdz', '/assets/models/squat_gate.usdz'],
    lungePad: ['/assets/lunge_pad.usdz', '/assets/models/lunge_pad.usdz'],
    coin: ['/assets/coin.usdz', '/assets/coins.usdz', '/assets/models/coin.usdz', '/assets/models/coins.usdz'],
    train: ['/assets/train.usdz', '/assets/models/train.usdz'],
    hurdle: ['/assets/hurdle.usdz', '/assets/models/hurdle.usdz'],
  },
  audio: {
    musicGameplay: '/audio/music_gameplay.mp3',
    sfxCoin: '/audio/sfx_coin.mp3',
    sfxJump: '/audio/sfx_jump.mp3',
    sfxStraddle: '/audio/sfx_straddle.mp3',
    sfxSquat: '/audio/sfx_squat.mp3',
    sfxLunge: '/audio/sfx_lunge.mp3',
    sfxTrainHorn: '/audio/sfx_train_horn.mp3',
    sfxBump: '/audio/sfx_bump.mp3',
    sfxSetClear: '/audio/sfx_set_clear.mp3',
  },
};

const USDZ_SLOT_META = [
  { key: 'squatGate', label: 'Squat Gate', defaultFile: 'squat_gate.usdz' },
  { key: 'lungePad', label: 'Lunge Pad', defaultFile: 'lunge_pad.usdz' },
  { key: 'coin', label: 'Coins', defaultFile: 'coin.usdz' },
  { key: 'train', label: 'Train (4 Colors)', defaultFile: 'train.usdz' },
  { key: 'hurdle', label: 'Hurdle', defaultFile: 'hurdle.usdz' },
];

const STORAGE_MATLESS_CALIB = 'xr_matless_calib_v1';
const FT_TO_M = 0.3048;
const DEFAULT_CORRIDOR_WIDTH_FT = 5.0;
const MIN_CORRIDOR_WIDTH_FT = 3.5;
const MAX_CORRIDOR_WIDTH_FT = 6.5;
const PHONE_TRIPOD_RANGE_M = 4.0 * FT_TO_M; // 4 ft = 1.2192 m
const MAT_WIDTH_M = DEFAULT_CORRIDOR_WIDTH_FT * FT_TO_M;
const MAT_DEPTH_M = 0.87;
const LANE_WIDTH_M = MAT_WIDTH_M / 3;
const LANE_X_METERS = [-LANE_WIDTH_M, 0, LANE_WIDTH_M];
const RUNWAY_LEN_M = 7.5;

const TRAIN_SPECS = [
  { key: 'trainOrange', name: 'Orange', hex: 0xff7b1c, css: '#ff7b1c' },
  { key: 'trainCyan', name: 'Cyan', hex: 0x00e5ff, css: '#00e5ff' },
  { key: 'trainRed', name: 'Red', hex: 0xff2942, css: '#ff2942' },
  { key: 'trainGreen', name: 'Green', hex: 0x39ff14, css: '#39ff14' },
];

const XR_LEVELS = [
  { level: 1, label: 'Warm-Up', speedMult: 0.65 },
  { level: 2, label: 'Easy Stride', speedMult: 0.78 },
  { level: 3, label: 'Steady Pace', speedMult: 0.90 },
  { level: 4, label: 'Active Rail', speedMult: 1.02 },
  { level: 5, label: 'Brisk Cardio', speedMult: 1.15 },
  { level: 6, label: 'Fast Track', speedMult: 1.28 },
  { level: 7, label: 'Turbo Dash', speedMult: 1.42 },
  { level: 8, label: 'High Intensity', speedMult: 1.56 },
  { level: 9, label: 'Hyper Rail', speedMult: 1.70 },
  { level: 10, label: 'Max Speed', speedMult: 1.85 },
];

const LEVEL_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

function getXrLevelSpec(levelNum) {
  const idx = Math.max(0, Math.min(XR_LEVELS.length - 1, Math.round(levelNum || 1) - 1));
  return XR_LEVELS[idx];
}

const LUNGE_SEQUENCE = [
  { foot: 'left', lane: 1, label: 'L FOOT', cue: 'Left leg center!', hex: 0x00f5ff, css: '#00f5ff', isPower: false },
  { foot: 'right', lane: 1, label: 'R FOOT', cue: 'Right leg center!', hex: 0xff2bd6, css: '#ff2bd6', isPower: false },
  { foot: 'left', lane: 0, label: 'L FOOT', cue: 'Left leg left!', hex: 0x00f5ff, css: '#00f5ff', isPower: false },
  { foot: 'right', lane: 2, label: 'R FOOT', cue: 'Right leg right!', hex: 0xff2bd6, css: '#ff2bd6', isPower: false },
  { foot: 'either', lane: 1, label: '2X BONUS', cue: 'Power lunge!', hex: 0xffd500, css: '#ffd500', isPower: true },
];

let threeCachePromise = null;
async function loadThreeDeps() {
  if (!threeCachePromise) {
    threeCachePromise = Promise.all([
      import(/* @vite-ignore */ THREE_URL),
      import(/* @vite-ignore */ GLTF_LOADER_URL),
      import(/* @vite-ignore */ USD_LOADER_URL),
      import(/* @vite-ignore */ ROOM_ENV_URL),
    ]).then(([THREE, gltfMod, usdMod, envMod]) => ({
      THREE,
      GLTFLoader: gltfMod.GLTFLoader,
      USDLoader: usdMod.USDLoader,
      RoomEnvironment: envMod.RoomEnvironment,
    }));
  }
  return threeCachePromise;
}

class XRVoiceCoach {
  constructor(onDuck = () => {}) {
    this.enabled = true;
    this.onDuck = onDuck;
    this.supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    this.selectedVoice = null;
    this._timer = null;
    if (this.supported) {
      this._pick();
    }
  }

  _pick() {
    if (!this.supported) return;
    const list = window.speechSynthesis.getVoices() || [];
    this.selectedVoice =
      list.find((v) => /google us english/i.test(v.name)) ||
      list.find((v) => /^en[-_](us|gb)/i.test(v.lang)) ||
      list.find((v) => /^en/i.test(v.lang)) ||
      list[0] ||
      null;
  }

  unlock() {
    if (!this.supported) return;
    this._pick();
    try {
      const warm = new SpeechSynthesisUtterance(' ');
      warm.volume = 0;
      window.speechSynthesis.speak(warm);
    } catch {
      // Ignore
    }
  }

  speak(text) {
    if (!this.enabled || !this.supported || !text) return;
    if (!this.selectedVoice) this._pick();
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      if (this.selectedVoice) u.voice = this.selectedVoice;
      u.rate = 1.1;
      u.pitch = 1.05;
      const done = () => {
        if (this._timer) {
          clearTimeout(this._timer);
          this._timer = null;
        }
        this.onDuck(false);
      };
      u.onstart = () => this.onDuck(true);
      u.onend = done;
      u.onerror = done;
      this.onDuck(true);
      if (this._timer) clearTimeout(this._timer);
      this._timer = setTimeout(done, Math.max(1500, text.length * 85));
      window.speechSynthesis.speak(u);
    } catch {
      this.onDuck(false);
    }
  }

  stop() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this.onDuck(false);
    if (this.supported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }
}

class XRAudioBank {
  constructor() {
    this.buffers = {};
    this.musicSource = null;
    this.musicGain = null;
    this.musicVol = 0.42;
    this.ducked = false;
    this.disposed = false;
  }

  async preload() {
    this.disposed = false;
    await Promise.all(
      Object.entries(XR_ASSETS.audio).map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('text/html') || ct.includes('application/json')) return;
          const raw = await res.arrayBuffer();
          if (raw.byteLength < 128) return;
          const ctx = audioEngine.unlock();
          if (!ctx) return;
          this.buffers[key] = await ctx.decodeAudioData(raw);
        } catch {
          // Optional MP3 absent — Web Audio synth fallback handles it
        }
      })
    );
  }

  setDucked(ducked) {
    this.ducked = Boolean(ducked);
    if (this.musicGain && audioEngine.ctx) {
      const target = audioEngine.isMuted() ? 0 : this.musicVol * (this.ducked ? 0.6 : 1);
      this.musicGain.gain.setTargetAtTime(target, audioEngine.ctx.currentTime, 0.08);
    }
  }

  startMusic() {
    if (this.disposed || this.musicSource || !this.buffers.musicGameplay) return;
    const ctx = audioEngine.unlock();
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.buffers.musicGameplay;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = audioEngine.isMuted() ? 0 : this.musicVol * (this.ducked ? 0.6 : 1);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(0);
    this.musicSource = src;
    this.musicGain = gain;
  }

  stopMusic() {
    if (this.musicSource) {
      try {
        this.musicSource.stop();
        this.musicSource.disconnect();
      } catch {
        // Ignore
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
  }

  playSfx(key, fallbackFn) {
    if (audioEngine.isMuted()) return;
    const buf = this.buffers[key];
    const ctx = audioEngine.ctx;
    if (buf && ctx && ctx.state === 'running') {
      try {
        const src = ctx.createBufferSource();
        const g = ctx.createGain();
        g.gain.value = 0.7;
        src.buffer = buf;
        src.connect(g);
        g.connect(ctx.destination);
        src.start(0);
        return;
      } catch {
        // Fallback
      }
    }
    if (typeof fallbackFn === 'function') fallbackFn();
  }

  playTriumphFanfare() {
    if (audioEngine.isMuted()) return;
    const ctx = audioEngine.unlock();
    if (this.musicGain && ctx) {
      const t = ctx.currentTime;
      const duckTarget = this.musicVol * 0.22;
      const restoreTarget = this.musicVol * (this.ducked ? 0.6 : 1.0);
      this.musicGain.gain.setTargetAtTime(duckTarget, t, 0.05);
      this.musicGain.gain.setTargetAtTime(restoreTarget, t + 2.0, 0.25);
    }
    this.playSfx('sfxSetClear', null);
    audioEngine.playTriumphFanfare();
  }

  dispose() {
    this.disposed = true;
    this.stopMusic();
  }
}

/**
 * WebXR Passthrough Mixed Reality + Cyber VR Neon Cardio Dash Launcher & Engine.
 * Lazy-loads Three.js ONLY when XR mode is activated.
 */
export class CardioDashXRRunner {
  constructor(rootEl, { onSwitchMode, onExitToHub } = {}) {
    this.root = rootEl;
    this.onSwitchMode = onSwitchMode || (() => {});
    this.onExitToHub = onExitToHub || (() => {});

    this.THREE = null;
    this.GLTFLoader = null;
    this.USDLoader = null;
    this.RoomEnvironment = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.xrSession = null;
    this.sessionMode = 'immersive-ar'; // 'immersive-ar' | 'immersive-vr' | 'preview'

    this.audioBank = new XRAudioBank();
    this.voice = new XRVoiceCoach((d) => this.audioBank.setDucked(d));

    this.settings = {
      userMode: 'adult', // 'adult' | 'child'
      hurdleStyle: 'jump', // 'jump' | 'high_knee'
      speedMultiplier: 1.0,
      startPhase: 'cardioWave',
      sessionDurationSec: 120,
      repsPerSet: 5,
    };

    this.worldGroup = null;
    this.vrEnvGroup = null;
    this.textures = {};
    this.customUsdzBuffers = {};
    this.loadedUsdzTemplates = {};
    this.usdzLoadReport = {};
    this.assetsLoading = false;
    this.pools = {};
    this.runwayLayout = null;
    this.hudBoard = null;
    this.summaryBoard = null;
    this.lobbyPanel = null;
    this.lobbyView = 'qr'; // 'qr' | 'mirror'
    this.settingsExpanded = false;

    this._qrOffscreenCanvas = document.createElement('canvas');
    this._qrOffscreenCanvas.width = 256;
    this._qrOffscreenCanvas.height = 256;
    this._qrRenderedCode = '';

    this._mirrorSubCanvas = document.createElement('canvas');
    this._mirrorSubCanvas.width = 480;
    this._mirrorSubCanvas.height = 280;

    this._xrControllers = [];
    this._pointerReticle = null;
    this._hoveredHitId = null;
    this._gazeHitId = null;
    this._gazeDwell = { id: null, elapsed: 0, fired: false };
    this._raycaster = null;
    this._tempMatrix = null;

    this.matlessCalib = this._loadMatlessCalib();
    this.calibAnchor = { x: 0, z: 0, yaw: 0 };
    this._pendingAutoAnchor = true;
    this._autoAnchorFramesLeft = 4;
    this._gamepadPrevButtons = new Map();
    this._nextTrainVariantIdx = 0;
    this._grayTexCache = new Map();
    this._exitInitiatedByApp = false;
    this._exitToastTimer = null;
    this._lastFrameErrorAt = 0;

    this.state = null;
    this.paused = false;
    this.standingHeadY = this.matlessCalib.standingHeadY || 1.58;

    this._phoneEverConnected = false;
    this._phoneWasLive = false;
    this._phoneFallbackAnnounced = false;

    this.keysHeld = new Set();
    this.kbState = {
      lane: 1,
      squatHold: 0,
      jumpTimer: 0,
      lungeTimer: 0,
      lungeFoot: null,
      lastActiveAt: 0,
    };

    this._lastFrameMs = 0;
    this._lastStatsMs = 0;
    this._lastHudSignature = '';
    this._lastLobbySignature = '';
    this._lastMirrorRedrawMs = 0;
    this._unsubStatus = null;
    this._unsubCmd = null;
    this._disposables = [];

    this._vecA = null;
    this._vecB = null;
    this._matInv = null;

    this._onResizeBound = () => this._handleResize();
    this._onKeyDownBound = (e) => this._handleKeyDown(e);
    this._onKeyUpBound = (e) => this._handleKeyUp(e);
    this._onPreviewPointerMoveBound = (e) => this._handlePreviewPointerMove(e);
    this._onPreviewPointerDownBound = (e) => this._handlePreviewPointerDown(e);
  }

  _defaultMatlessCalib() {
    return {
      widthFt: DEFAULT_CORRIDOR_WIDTH_FT,
      nudgeX: 0,
      nudgeZ: 0,
      yawTrimRad: 0,
      standingHeadY: 1.58,
      calibrated: false,
    };
  }

  _loadMatlessCalib() {
    const def = this._defaultMatlessCalib();
    try {
      const raw = localStorage.getItem(STORAGE_MATLESS_CALIB);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      return {
        widthFt: Math.max(MIN_CORRIDOR_WIDTH_FT, Math.min(MAX_CORRIDOR_WIDTH_FT, Number(parsed.widthFt) || def.widthFt)),
        nudgeX: Math.max(-0.8, Math.min(0.8, Number(parsed.nudgeX) || 0)),
        nudgeZ: Math.max(-0.8, Math.min(0.8, Number(parsed.nudgeZ) || 0)),
        yawTrimRad: Math.max(-0.6, Math.min(0.6, Number(parsed.yawTrimRad) || 0)),
        standingHeadY: Math.max(0.8, Math.min(2.2, Number(parsed.standingHeadY) || 1.58)),
        calibrated: Boolean(parsed.calibrated),
      };
    } catch {
      return def;
    }
  }

  _saveMatlessCalib(markCalibrated = true) {
    if (markCalibrated) this.matlessCalib.calibrated = true;
    this.matlessCalib.savedAt = Date.now();
    try {
      localStorage.setItem(STORAGE_MATLESS_CALIB, JSON.stringify(this.matlessCalib));
    } catch {
      // Ignore storage errors
    }
  }

  _getMatWidthM() {
    return this.matlessCalib.widthFt * FT_TO_M;
  }

  _getLaneWidthM() {
    return this._getMatWidthM() / 3;
  }

  _getLaneX(idx) {
    return (idx - 1) * this._getLaneWidthM();
  }

  async _ensureHeadsetLobbyCode() {
    try {
      const activeCode = await trackerLink.ensureHeadsetHostActive();
      await this._renderQrForCode(activeCode);
      return activeCode;
    } catch (err) {
      console.error('Headset PeerJS lobby error:', err);
      const fallbackCode = getSavedHeadsetRoomCode() || trackerLink.roomCode || '';
      if (fallbackCode) {
        await this._renderQrForCode(fallbackCode);
      }
      return fallbackCode;
    }
  }

  async _renderQrForCode(code) {
    if (!code || code === this._qrRenderedCode) return;
    this._qrRenderedCode = code;
    await renderPairingQrToCanvas(this._qrOffscreenCanvas, code, { size: 256 });
    const setupQrCanvas = this.root?.querySelector('#xrSetupQrCanvas');
    if (setupQrCanvas) {
      const ctx = setupQrCanvas.getContext('2d');
      ctx.clearRect(0, 0, setupQrCanvas.width, setupQrCanvas.height);
      ctx.drawImage(this._qrOffscreenCanvas, 0, 0, setupQrCanvas.width, setupQrCanvas.height);
    }
    this._lastLobbySignature = '';
  }

  async open({ autoStartMode = null, preSession = null } = {}) {
    this.destroy(false);
    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('runner-open');

    const initialCode = getSavedHeadsetRoomCode() || '----';

    this.root.innerHTML = `
      <div class="xr-setup-shell" id="xrSetupShell">
        <header class="xr-setup-header">
          <button type="button" class="runner-ctrl-btn" id="xrBackBtn">&larr; Hub</button>
          <div class="mode-switcher-bar is-compact" role="group" aria-label="Play Mode">
            <button type="button" class="mode-switch-btn" data-play-mode="projector">2D Projector</button>
            <button type="button" class="mode-switch-btn is-active" data-play-mode="xr">MR / VR Headset</button>
            <button type="button" class="mode-switch-btn" data-play-mode="tracker">Phone Tracker</button>
          </div>
        </header>

        <main class="xr-setup-main">
          <div class="xr-hero-head">
            <h1 class="xr-title">Neon Cardio Dash · Mixed Reality &amp; VR</h1>
            <p class="xr-subtitle">
              Tap Enter AR or Enter VR to jump straight in. Runway auto-anchors on your floor with instant solo play or scannable QR tripod phone pairing.
            </p>
            <span class="xr-asset-subtle-status" id="xrAssetStatus" hidden>Loading 3D assets...</span>
          </div>

          <section class="xr-launch-bar">
            <button type="button" class="btn-solid-lime xr-launch-btn" id="btnLaunchAR">
              Enter AR (Passthrough)
            </button>
            <button type="button" class="btn-solid-cyan xr-launch-btn" id="btnLaunchVR">
              Enter VR (Cyber Arena)
            </button>
            <button type="button" class="btn-outline xr-launch-btn" id="btnLaunchPreview3D">
              3D Browser Preview
            </button>
          </section>
          <p class="xr-cap-status" id="xrCapabilityMsg">Checking WebXR headset capabilities...</p>
          <div class="xr-session-toast" id="xrSessionToast" role="status" aria-live="polite" hidden></div>

          <div class="xr-cards-grid">
            <section class="tracker-card">
              <span class="tracker-label">PHONE QR PAIRING (OPTIONAL · SOLO READY)</span>
              <div class="xr-qr-preview-wrap">
                <canvas id="xrSetupQrCanvas" class="xr-qr-canvas" width="148" height="148"></canvas>
                <div>
                  <div class="tracker-big-code tabular-nums" id="xrLobbyCodeText" style="font-size:2.1rem;">${initialCode}</div>
                  <div class="xr-pair-status" id="xrPairStatus">Opening headset lobby (weheal-...)</div>
                </div>
              </div>
            </section>

            <section class="tracker-card">
              <span class="tracker-label">SESSION OPTIONS</span>
              <div class="xr-settings-row">
                <div class="drawer-segmented">
                  <button type="button" class="drawer-seg-btn ${this.settings.userMode === 'adult' ? 'is-active' : ''}" data-xr-mode="adult">Adult</button>
                  <button type="button" class="drawer-seg-btn ${this.settings.userMode === 'child' ? 'is-active' : ''}" data-xr-mode="child">Child</button>
                </div>
                <div class="drawer-segmented">
                  <button type="button" class="drawer-seg-btn ${this.settings.hurdleStyle === 'jump' ? 'is-active' : ''}" data-xr-hurdle="jump">Jump</button>
                  <button type="button" class="drawer-seg-btn ${this.settings.hurdleStyle === 'high_knee' ? 'is-active' : ''}" data-xr-hurdle="high_knee">High-Knee</button>
                </div>
              </div>
              <div class="drawer-slider-row" style="margin-top: 10px;">
                <div class="drawer-slider-head">
                  <span>Runway Speed</span>
                  <strong id="xrSpeedVal" class="tabular-nums">${this.settings.speedMultiplier.toFixed(1)}x</strong>
                </div>
                <input type="range" class="drawer-range" id="xrSpeedSlider" min="0.5" max="1.8" step="0.1" value="${this.settings.speedMultiplier}" />
              </div>
              <div style="margin-top: 10px;">
                <span class="drawer-section-label">Starting Phase</span>
                <div class="drawer-segmented">
                  <button type="button" class="drawer-seg-btn ${this.settings.startPhase === 'cardioWave' ? 'is-active' : ''}" data-xr-phase="cardioWave">Auto Circuit</button>
                  <button type="button" class="drawer-seg-btn ${this.settings.startPhase === 'squatGates' ? 'is-active' : ''}" data-xr-phase="squatGates">Squat Gates</button>
                  <button type="button" class="drawer-seg-btn ${this.settings.startPhase === 'turboLunges' ? 'is-active' : ''}" data-xr-phase="turboLunges">Turbo Lunges</button>
                  <button type="button" class="drawer-seg-btn ${this.settings.startPhase === 'stripedHurdles' ? 'is-active' : ''}" data-xr-phase="stripedHurdles">Hurdles</button>
                </div>
              </div>
            </section>
          </div>

          <details class="xr-advanced-details">
            <summary class="xr-advanced-summary">Advanced Model Overrides (Bundled .usdz models auto-load silently)</summary>
            <div class="xr-usdz-grid" style="margin-top:10px;">
              ${USDZ_SLOT_META.map((slot) => {
                const custom = this.customUsdzBuffers[slot.key];
                return `
                <div class="xr-usdz-slot" data-usdz-slot="${slot.key}">
                  <div class="xr-usdz-info">
                    <strong>${slot.label}</strong>
                    <span class="xr-usdz-status ${custom ? 'is-custom' : ''}" id="usdzStatus_${slot.key}">
                      ${custom ? `Custom: ${custom.name}` : `Bundled: ${slot.defaultFile}`}
                    </span>
                  </div>
                  <div class="xr-usdz-actions">
                    <label class="btn-outline xr-upload-btn">
                      <span>Override</span>
                      <input type="file" accept=".usdz,.usd,.usda,.usdc,.glb,.gltf" data-usdz-input="${slot.key}" hidden />
                    </label>
                    <button type="button" class="btn-outline xr-reset-btn" data-usdz-reset="${slot.key}" ${custom ? '' : 'hidden'}>Reset</button>
                  </div>
                </div>
                `;
              }).join('')}
            </div>
          </details>
        </main>
      </div>

      <div id="xrViewportLayer" class="xr-viewport-layer" hidden>
        <div id="xrDomOverlay" class="xr-dom-overlay">
          <button type="button" class="runner-ctrl-btn" id="xrStartOverlayBtn">Start</button>
          <button type="button" class="runner-ctrl-btn" id="xrOverlayPanelBtn">Mirror</button>
          <button type="button" class="runner-ctrl-btn" id="xrYawLeftOverlayBtn">&#8634;</button>
          <button type="button" class="runner-ctrl-btn" id="xrYawRightOverlayBtn">&#8635;</button>
          <button type="button" class="runner-ctrl-btn" id="xrRecenterOverlayBtn">Recenter</button>
          <button type="button" class="runner-ctrl-btn" id="xrExitSessionBtn">Exit</button>
        </div>
      </div>
    `;

    this._bindSetupUiEvents();
    this._ensureHeadsetLobbyCode();

    if (autoStartMode) {
      await this.launchSession(autoStartMode, preSession);
      return;
    }

    await this._checkXrSupport();
  }

  async _checkXrSupport() {
    const capEl = this.root.querySelector('#xrCapabilityMsg');
    const arBtn = this.root.querySelector('#btnLaunchAR');
    const vrBtn = this.root.querySelector('#btnLaunchVR');

    if (!navigator.xr) {
      capEl.textContent = 'WebXR headset browser not detected — use 3D Browser Preview here or open on Quest / Android XR.';
      arBtn.disabled = true;
      vrBtn.disabled = true;
      return;
    }

    const [arOk, vrOk] = await Promise.all([
      navigator.xr.isSessionSupported('immersive-ar').catch(() => false),
      navigator.xr.isSessionSupported('immersive-vr').catch(() => false),
    ]);

    arBtn.disabled = !arOk;
    vrBtn.disabled = !vrOk;

    if (arOk && vrOk) {
      capEl.textContent = 'Headset ready: Enter AR or Enter VR directly.';
      capEl.classList.add('is-ok');
    } else if (arOk) {
      capEl.textContent = 'Passthrough AR ready.';
      capEl.classList.add('is-ok');
    } else if (vrOk) {
      capEl.textContent = 'Enclosed VR ready.';
      capEl.classList.add('is-ok');
    } else {
      capEl.textContent = 'No XR headset active — 3D Browser Preview available.';
    }
  }

  _bindSetupUiEvents() {
    this.root.querySelector('#xrBackBtn').addEventListener('click', () => {
      this.destroy(false);
      this.onExitToHub();
    });

    this.root.querySelectorAll('[data-play-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.playMode;
        if (mode !== 'xr') {
          this.destroy(true);
          this.onSwitchMode(mode);
        }
      });
    });

    const pairStatusEl = this.root.querySelector('#xrPairStatus');
    const codeTextEl = this.root.querySelector('#xrLobbyCodeText');

    const updatePairText = (snap) => {
      if (codeTextEl && snap.roomCode) {
        codeTextEl.textContent = snap.roomCode;
      }
      if (snap.roomCode) {
        this._renderQrForCode(snap.roomCode);
      }
      if (pairStatusEl) {
        if (snap.connected) {
          const rtt = snap.rttMs !== null ? ` · LIVE ${snap.rttMs} ms` : ' · LIVE';
          pairStatusEl.textContent = `Phone paired (weheal-${snap.roomCode})${rtt}`;
          pairStatusEl.className = 'xr-pair-status is-live';
        } else if (snap.status === 'waiting') {
          pairStatusEl.textContent = `Scan QR or join weheal-${snap.roomCode} (Optional)`;
          pairStatusEl.className = 'xr-pair-status';
        } else if (snap.status === 'error') {
          pairStatusEl.textContent = snap.errorMsg || 'Lobby error — Solo mode still active.';
          pairStatusEl.className = 'xr-pair-status is-error';
        }
      }
      this._lastLobbySignature = '';
    };

    this._unsubStatus = trackerLink.subscribeStatus(updatePairText);
    updatePairText(trackerLink.getStatusSnapshot());

    this.root.querySelectorAll('[data-xr-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        this.settings.userMode = b.dataset.xrMode;
        this.root.querySelectorAll('[data-xr-mode]').forEach((x) => x.classList.toggle('is-active', x === b));
      });
    });

    this.root.querySelectorAll('[data-xr-hurdle]').forEach((b) => {
      b.addEventListener('click', () => {
        this.settings.hurdleStyle = b.dataset.xrHurdle;
        this.root.querySelectorAll('[data-xr-hurdle]').forEach((x) => x.classList.toggle('is-active', x === b));
        this._lastLobbySignature = '';
      });
    });

    const speedSlider = this.root.querySelector('#xrSpeedSlider');
    const speedVal = this.root.querySelector('#xrSpeedVal');
    speedSlider.addEventListener('input', () => {
      this.settings.speedMultiplier = Number(speedSlider.value);
      speedVal.textContent = `${this.settings.speedMultiplier.toFixed(1)}x`;
      this._lastLobbySignature = '';
    });

    this.root.querySelectorAll('[data-xr-phase]').forEach((b) => {
      b.addEventListener('click', () => {
        this.settings.startPhase = b.dataset.xrPhase;
        this.root.querySelectorAll('[data-xr-phase]').forEach((x) => x.classList.toggle('is-active', x === b));
      });
    });

    this.root.querySelector('#btnLaunchAR').addEventListener('click', () => this.launchSession('immersive-ar'));
    this.root.querySelector('#btnLaunchVR').addEventListener('click', () => this.launchSession('immersive-vr'));
    this.root.querySelector('#btnLaunchPreview3D').addEventListener('click', () => this.launchSession('preview'));

    this.root.querySelector('#xrStartOverlayBtn').addEventListener('click', () => {
      if (!this.state) return;
      if (this.state.screen === 'ready') this._executeLobbyAction('start');
      else if (this.state.screen === 'level_prompt') this._executeLobbyAction('nextLevelYes');
      else if (this.state.screen === 'ended') this._executeLobbyAction('start');
      else {
        this.paused = !this.paused;
        this._lastLobbySignature = '';
      }
    });
    this.root.querySelector('#xrYawLeftOverlayBtn').addEventListener('click', () => {
      this._executeLobbyAction('yaw-');
    });
    this.root.querySelector('#xrYawRightOverlayBtn').addEventListener('click', () => {
      this._executeLobbyAction('yaw+');
    });
    this.root.querySelector('#xrRecenterOverlayBtn').addEventListener('click', () => this.recenterWorldToPlayer(true, true));
    this.root.querySelector('#xrOverlayPanelBtn').addEventListener('click', () => {
      if (!this.state) return;
      if (this.state.screen === 'level_prompt') {
        this._executeLobbyAction('nextLevelNo');
        return;
      }
      if (this.state.screen === 'playing' || this.state.screen === 'countdown') {
        this.paused = !this.paused;
        this._lastLobbySignature = '';
      } else {
        this.lobbyView = this.lobbyView === 'qr' ? 'mirror' : 'qr';
        this._lastLobbySignature = '';
      }
    });
    this.root.querySelector('#xrExitSessionBtn').addEventListener('click', () => this.endXrSession());

    // Optional collapsed Advanced Model Override inputs
    const handleCustomFile = async (slotKey, file) => {
      if (!file) return;
      const statusEl = this.root.querySelector(`#usdzStatus_${slotKey}`);
      const resetBtn = this.root.querySelector(`[data-usdz-reset="${slotKey}"]`);
      try {
        if (statusEl) {
          statusEl.textContent = `Parsing ${file.name}...`;
          statusEl.className = 'xr-usdz-status';
        }
        const buffer = await file.arrayBuffer();
        const deps = await loadThreeDeps();
        this.THREE = deps.THREE;
        this.GLTFLoader = deps.GLTFLoader;
        this.USDLoader = deps.USDLoader;
        this.RoomEnvironment = deps.RoomEnvironment;
        await this._parseModelFromBuffer(file.name, buffer.slice(0));
        this.customUsdzBuffers[slotKey] = { name: file.name, size: file.size, buffer };
        if (statusEl) {
          statusEl.textContent = `Custom: ${file.name}`;
          statusEl.className = 'xr-usdz-status is-custom';
        }
        if (resetBtn) resetBtn.hidden = false;
      } catch (err) {
        console.warn(`Custom override parse failed for ${file.name}:`, err);
        if (statusEl) {
          statusEl.textContent = `Invalid model: ${err?.message || 'Parse failed'}`;
          statusEl.className = 'xr-usdz-status is-error';
        }
      }
    };

    this.root.querySelectorAll('input[data-usdz-input]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (file) handleCustomFile(inp.dataset.usdzInput, file);
        inp.value = '';
      });
    });

    this.root.querySelectorAll('button[data-usdz-reset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.usdzReset;
        delete this.customUsdzBuffers[key];
        const meta = USDZ_SLOT_META.find((m) => m.key === key);
        const statusEl = this.root.querySelector(`#usdzStatus_${key}`);
        if (statusEl && meta) {
          statusEl.textContent = `Bundled: ${meta.defaultFile}`;
          statusEl.className = 'xr-usdz-status';
        }
        btn.hidden = true;
      });
    });

    this._unsubCmd = trackerLink.onCommand((cmd) => this._handleRemoteCommand(cmd));
  }

  _handleRemoteCommand(cmd) {
    if (!cmd) return;
    if (cmd.action === 'recenter') {
      this.recenterWorldToPlayer(true);
    } else if (cmd.action === 'start') {
      if (!this.state) return;
      if (this.state.screen === 'ready') this._startFromLobby();
      else if (this.state.screen === 'ended') this._resetAndStart();
      else this.paused = false;
    } else if (cmd.action === 'pause') {
      this.paused = true;
    } else if (cmd.action === 'skipPhase') {
      this._skipOrAdvancePhase();
    } else if (cmd.action === 'settings' && cmd.payload) {
      if (cmd.payload.hurdleStyle) {
        this.settings.hurdleStyle = cmd.payload.hurdleStyle;
        this.voice.speak(cmd.payload.hurdleStyle === 'high_knee' ? 'High knee mode enabled.' : 'Jump mode enabled.');
      }
      if (typeof cmd.payload.speedMultiplier === 'number') {
        this.settings.speedMultiplier = Math.max(0.5, Math.min(1.8, cmd.payload.speedMultiplier));
      }
      this._lastLobbySignature = '';
    }
  }

  async launchSession(mode, preSession = null) {
    this.sessionMode = mode;
    audioEngine.unlock();
    this.voice.unlock();

    const setupShell = this.root.querySelector('#xrSetupShell');
    const viewportLayer = this.root.querySelector('#xrViewportLayer');
    const capEl = this.root.querySelector('#xrCapabilityMsg');
    const assetStatusEl = this.root.querySelector('#xrAssetStatus');

    this._exitInitiatedByApp = false;
    const toastEl = this.root.querySelector('#xrSessionToast');
    if (toastEl) toastEl.hidden = true;
    if (this._exitToastTimer) {
      clearTimeout(this._exitToastTimer);
      this._exitToastTimer = null;
    }

    // Request WebXR session immediately on user gesture before async Three.js/USDZ loads
    let session = preSession || null;
    if (mode !== 'preview' && !session) {
      try {
        const overlayRoot = this.root.querySelector('#xrDomOverlay');
        const sessionInit = {
          optionalFeatures: ['local-floor', 'hand-tracking', ...(mode === 'immersive-ar' && overlayRoot ? ['dom-overlay'] : [])],
        };
        if (mode === 'immersive-ar' && overlayRoot) {
          sessionInit.domOverlay = { root: overlayRoot };
        }
        session = await navigator.xr.requestSession(mode, sessionInit);
      } catch (err) {
        console.error('Failed to request WebXR session:', err);
        if (capEl) capEl.textContent = `XR launch failed: ${err?.message || 'Session declined or unsupported.'}`;
        return;
      }
    }

    if (assetStatusEl) {
      assetStatusEl.hidden = false;
      assetStatusEl.textContent = 'Loading 3D assets...';
    }
    this.assetsLoading = true;

    try {
      const { THREE, GLTFLoader, USDLoader, RoomEnvironment } = await loadThreeDeps();
      this.THREE = THREE;
      this.GLTFLoader = GLTFLoader;
      this.USDLoader = USDLoader;
      this.RoomEnvironment = RoomEnvironment;
      this._vecA = new THREE.Vector3();
      this._vecB = new THREE.Vector3();
      this._matInv = new THREE.Matrix4();
      this._raycaster = new THREE.Raycaster();
      this._tempMatrix = new THREE.Matrix4();

      // Ensure headset host lobby is running so QR & 4-digit code are ready immediately
      this._ensureHeadsetLobbyCode();

      await Promise.all([this.audioBank.preload(), this._buildSceneAndPools()]);
      this.assetsLoading = false;
      if (assetStatusEl) assetStatusEl.hidden = true;

      setupShell.hidden = true;
      viewportLayer.hidden = false;

      if (mode === 'preview') {
        this.camera.position.set(0, 1.56, 1.25);
        this.camera.lookAt(0, 1.15, -1.6);
        this.vrEnvGroup.visible = true;
        this.scene.background = new THREE.Color(0x03050a);
        window.addEventListener('resize', this._onResizeBound);
        window.addEventListener('keydown', this._onKeyDownBound);
        window.addEventListener('keyup', this._onKeyUpBound);
        this.renderer.domElement.addEventListener('pointermove', this._onPreviewPointerMoveBound);
        this.renderer.domElement.addEventListener('pointerdown', this._onPreviewPointerDownBound);
        this._resetState();
        this._pendingAutoAnchor = false;
        this._lastFrameMs = performance.now();
        this.renderer.setAnimationLoop((t) => this._frameLoop(t));
        return;
      }

      this.xrSession = session;

      if (mode === 'immersive-ar') {
        this.scene.background = null;
        this.vrEnvGroup.visible = false;
        this.renderer.setClearColor(0x000000, 0);
      } else {
        this.scene.background = new THREE.Color(0x03050a);
        this.vrEnvGroup.visible = true;
        this.renderer.setClearColor(0x03050a, 1);
      }

      this._attachXrControllerPointers();

      session.addEventListener('select', (ev) => {
        this._handleXrSelect(ev);
      });

      session.addEventListener('squeeze', () => {
        if (!this.state) return;
        if (this.state.screen === 'playing') {
          this.paused = !this.paused;
          this._lastLobbySignature = '';
        } else {
          this.recenterWorldToPlayer(true);
        }
      });

      session.addEventListener('end', () => {
        const initiatedByExitBtn = Boolean(this._exitInitiatedByApp);
        this._exitInitiatedByApp = false;
        const msg = initiatedByExitBtn
          ? 'XR session ended: Initiated by app Exit button.'
          : 'XR session ended externally by browser/OS (system button, headset sleep, or boundary).';
        console.info(`[CardioDashXR] ${msg}`);
        this._onXrSessionEnded(msg, initiatedByExitBtn);
      });

      await this.renderer.xr.setSession(session);
      this._resetState();
      this._pendingAutoAnchor = true;
      this._autoAnchorFramesLeft = 4;
      this._lastFrameMs = performance.now();
      this.renderer.setAnimationLoop((t, frame) => this._frameLoop(t, frame));
    } catch (err) {
      this.assetsLoading = false;
      if (assetStatusEl) assetStatusEl.hidden = true;
      console.error('Failed to launch XR session:', err);
      if (session) {
        try {
          this._exitInitiatedByApp = true;
          await session.end();
        } catch {
          // Ignore
        }
      }
      setupShell.hidden = false;
      viewportLayer.hidden = true;
      if (capEl) capEl.textContent = `XR launch failed: ${err?.message || 'Unable to initialize 3D engine.'}`;
    }
  }

  _onXrSessionEnded(reasonMsg = '', initiatedByExitBtn = false) {
    this.xrSession = null;
    if (this.renderer) {
      this.renderer.setAnimationLoop(null);
    }
    this.audioBank.stopMusic();
    this.voice.stop();
    const setupShell = this.root.querySelector('#xrSetupShell');
    const viewportLayer = this.root.querySelector('#xrViewportLayer');
    if (setupShell) setupShell.hidden = false;
    if (viewportLayer) viewportLayer.hidden = true;

    if (reasonMsg) {
      const toastEl = this.root.querySelector('#xrSessionToast');
      if (toastEl) {
        toastEl.textContent = reasonMsg;
        toastEl.className = `xr-session-toast ${initiatedByExitBtn ? 'is-app-exit' : 'is-external'}`;
        toastEl.hidden = false;
        if (this._exitToastTimer) clearTimeout(this._exitToastTimer);
        this._exitToastTimer = setTimeout(() => {
          toastEl.hidden = true;
        }, 9000);
      }
    }
  }

  async endXrSession() {
    this._exitInitiatedByApp = true;
    if (this.xrSession) {
      try {
        await this.xrSession.end();
      } catch {
        this._exitInitiatedByApp = false;
        this._onXrSessionEnded('XR session ended: Initiated by app Exit button.', true);
      }
    } else {
      this._exitInitiatedByApp = false;
      window.removeEventListener('resize', this._onResizeBound);
      window.removeEventListener('keydown', this._onKeyDownBound);
      window.removeEventListener('keyup', this._onKeyUpBound);
      if (this.renderer?.domElement) {
        this.renderer.domElement.removeEventListener('pointermove', this._onPreviewPointerMoveBound);
        this.renderer.domElement.removeEventListener('pointerdown', this._onPreviewPointerDownBound);
      }
      this._onXrSessionEnded('3D Preview session ended by Exit button.', true);
    }
  }

  async _buildSceneAndPools() {
    const THREE = this.THREE;
    const viewportLayer = this.root.querySelector('#xrViewportLayer');

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.xr.enabled = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setClearColor(0x000000, 0);
    viewportLayer.prepend(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 45);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTarget = pmrem.fromScene(new this.RoomEnvironment(), 0.04);
    this.scene.environment = envTarget.texture;
    this._disposables.push(envTarget);
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xc2f8ff, 0x1a1034, 1.35);
    this.scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.45);
    keyLight.position.set(1.6, 4.5, 2.8);
    this.scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x00f5ff, 0.75);
    rimLight.position.set(-2.0, 2.5, -4.0);
    this.scene.add(rimLight);

    const texLoader = new THREE.TextureLoader();
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    await Promise.all(
      Object.entries(XR_ASSETS.sprites).map(
        ([key, url]) =>
          new Promise((resolve) => {
            texLoader.load(
              url,
              (tex) => {
                tex.colorSpace = THREE.SRGBColorSpace;
                tex.anisotropy = maxAniso;
                if (key === 'trackCyan' || key === 'trackMagenta') {
                  tex.wrapS = THREE.ClampToEdgeWrapping;
                  tex.wrapT = THREE.RepeatWrapping;
                  tex.repeat.set(1, 10.8);
                }
                this.textures[key] = tex;
                this._disposables.push(tex);
                resolve();
              },
              undefined,
              () => resolve()
            );
          })
      )
    );

    // Auto-load all bundled .usdz assets silently
    this.loadedUsdzTemplates = {};
    this.usdzLoadReport = {};
    await Promise.all(
      USDZ_SLOT_META.map(async ({ key }) => {
        try {
          const modelGroup = await this._loadModelForSlot(key);
          if (modelGroup) {
            this.loadedUsdzTemplates[key] = modelGroup;
            this.usdzLoadReport[key] = 'loaded';
          } else {
            this.usdzLoadReport[key] = 'fallback';
          }
        } catch (err) {
          console.error(`USDZ asset error [${key}]:`, err);
          this.usdzLoadReport[key] = 'error';
        }
      })
    );

    this.worldGroup = new THREE.Group();
    this.worldGroup.position.set(0, 0.005, 0);
    this.scene.add(this.worldGroup);

    this._buildVrCyberTunnel();
    this._buildFloorRunwayAndPortal();
    this._buildEntityPools();
    this._buildFootRings();
    this._buildFloatingHudAndLobby();
    this._applyMatlessLayout();
  }

  _attachXrControllerPointers() {
    if (!this.renderer || !this.scene || !this.THREE) return;
    const THREE = this.THREE;
    this._xrControllers = [];

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -3.2),
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0.78,
    });
    this._disposables.push(lineGeo, lineMat);

    for (let i = 0; i < 2; i++) {
      const ctrl = this.renderer.xr.getController(i);
      const line = new THREE.Line(lineGeo, lineMat);
      line.name = `xrRay_${i}`;
      ctrl.add(line);
      this.scene.add(ctrl);
      this._xrControllers.push({ ctrl, line });
    }

    const retGeo = new THREE.SphereGeometry(0.016, 12, 12);
    const retMat = new THREE.MeshBasicMaterial({ color: 0x39ff14 });
    this._pointerReticle = new THREE.Mesh(retGeo, retMat);
    this._pointerReticle.visible = false;
    this.scene.add(this._pointerReticle);
    this._disposables.push(retGeo, retMat);
  }

  async _parseModelFromBuffer(fileName, buffer) {
    const lower = (fileName || '').toLowerCase();
    if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
      const gltfLoader = new this.GLTFLoader();
      const gltf = await new Promise((resolve, reject) => gltfLoader.parse(buffer, '', resolve, reject));
      return gltf?.scene || null;
    }
    const usdLoader = new this.USDLoader();
    const group = await new Promise((resolve, reject) => {
      let settled = false;
      let immediateGroup = null;
      const timer = setTimeout(() => {
        if (!settled && immediateGroup) {
          settled = true;
          resolve(immediateGroup);
        }
      }, 5000);
      try {
        immediateGroup = usdLoader.parse(
          buffer,
          '',
          (loadedGroup) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(loadedGroup || immediateGroup);
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        );
        if (!immediateGroup) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('Empty USDZ scene'));
        }
      } catch (err) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    if (!group) throw new Error('Empty USDZ scene');
    return group;
  }

  async _loadModelForSlot(slotKey) {
    const custom = this.customUsdzBuffers[slotKey];
    if (custom && custom.buffer) {
      return this._parseModelFromBuffer(custom.name, custom.buffer.slice(0));
    }

    const candidates = XR_ASSETS.usdz[slotKey] || [];
    let lastError = null;
    for (const url of candidates) {
      try {
        const res = await fetch(url, { method: 'GET' });
        if (!res.ok) {
          lastError = new Error(`HTTP ${res.status} on ${url}`);
          continue;
        }
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/json')) {
          lastError = new Error(`Unexpected content-type "${ct}" for ${url}`);
          continue;
        }
        const ab = await res.arrayBuffer();
        if (!ab || ab.byteLength < 16) {
          lastError = new Error(`Empty response buffer for ${url}`);
          continue;
        }
        const headerSample = new TextDecoder('ascii').decode(new Uint8Array(ab.slice(0, 16))).trim().toLowerCase();
        if (headerSample.startsWith('<!doc') || headerSample.startsWith('<html')) {
          lastError = new Error(`HTML fallback payload received for ${url}`);
          continue;
        }
        return await this._parseModelFromBuffer(url, ab);
      } catch (err) {
        lastError = err;
      }
    }
    if (lastError) {
      console.error(`Failed loading USDZ asset for ${slotKey} (${candidates.join(', ')}):`, lastError);
    }
    return null;
  }

  _prepareUsdzMaterials(root, { alphaCutout = false, emissiveHex = null, emissiveIntensity = 0.28, doubleSide = true } = {}) {
    const THREE = this.THREE;
    const clonedMats = [];
    root.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      const nextMats = mats.map((m) => {
        const c = m.clone();
        if (doubleSide) c.side = THREE.DoubleSide;
        if (alphaCutout) {
          c.transparent = false;
          c.alphaTest = 0.32;
          c.depthWrite = true;
        }
        if (emissiveHex !== null && c.emissive && !c.emissiveMap) {
          c.emissive.setHex(emissiveHex);
          c.emissiveIntensity = emissiveIntensity;
        }
        c.needsUpdate = true;
        this._disposables.push(c);
        clonedMats.push(c);
        return c;
      });
      child.material = Array.isArray(child.material) ? nextMats : nextMats[0];
    });
    return clonedMats;
  }

  _normalizeUsdzModel(rawTemplate, opts = {}) {
    const THREE = this.THREE;
    const rawClone = rawTemplate.clone(true);
    const wrapper = new THREE.Group();
    wrapper.add(rawClone);

    rawClone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rawClone);
    const size = new THREE.Vector3();
    box.getSize(size);
    if (size.x < 1e-5 && size.y < 1e-5 && size.z < 1e-5) return null;

    if (opts.alignLongAxisZ && size.x > size.z * 1.15) {
      rawClone.rotation.y = Math.PI / 2;
    } else if (opts.alignLongAxisX && size.z > size.x * 1.15) {
      rawClone.rotation.y = Math.PI / 2;
    }
    if (opts.standUprightCoin && size.y < Math.min(size.x, size.z) * 0.48) {
      rawClone.rotation.x = Math.PI / 2;
    }

    rawClone.updateMatrixWorld(true);
    box.setFromObject(rawClone);
    box.getSize(size);

    const sx = Math.max(size.x, 1e-4);
    const sy = Math.max(size.y, 1e-4);
    const sz = Math.max(size.z, 1e-4);

    if (opts.fitAxes === 'box-exact') {
      const scaleX = (opts.targetW || 1) / sx;
      const scaleY = (opts.targetH || 1) / sy;
      const scaleZ = (opts.targetD || 1) / sz;
      rawClone.scale.set(
        rawClone.scale.x * scaleX,
        rawClone.scale.y * scaleY,
        rawClone.scale.z * scaleZ
      );
    } else if (opts.fitAxes === 'box-width') {
      const scaleX = (opts.targetW || 1) / sx;
      const scaleY = Math.min((opts.targetH || 1) / sy, scaleX * 1.4);
      const scaleZ = Math.min((opts.targetD || 1) / sz, scaleY * 1.35);
      rawClone.scale.set(
        rawClone.scale.x * scaleX,
        rawClone.scale.y * scaleY,
        rawClone.scale.z * scaleZ
      );
    } else {
      const uniform = Math.min(
        (opts.targetW || 1) / sx,
        (opts.targetH || 1) / sy,
        (opts.targetD || 1) / sz
      );
      rawClone.scale.multiplyScalar(uniform);
    }

    rawClone.updateMatrixWorld(true);
    box.setFromObject(rawClone);
    const center = box.getCenter(new THREE.Vector3());
    rawClone.position.x -= center.x;
    rawClone.position.z -= center.z;
    if (opts.centerY) {
      rawClone.position.y -= center.y;
    } else {
      rawClone.position.y -= box.min.y - (opts.groundAtY || 0);
    }

    wrapper.updateMatrixWorld(true);
    const finalBox = new THREE.Box3().setFromObject(wrapper);
    const finalSize = new THREE.Vector3();
    finalBox.getSize(finalSize);
    return { group: wrapper, box: finalBox, size: finalSize };
  }

  _toGrayscaleRecolorTexture(srcTex) {
    if (!srcTex || !srcTex.image) return null;
    if (this._grayTexCache.has(srcTex.uuid)) {
      return this._grayTexCache.get(srcTex.uuid);
    }
    const img = srcTex.image;
    const w = Math.min(256, img.naturalWidth || img.videoWidth || img.width || 0);
    const h = Math.min(256, img.naturalHeight || img.videoHeight || img.height || 0);
    if (!w || !h) return null;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
        // Normalize luminance upward so colored tinting never turns red/yellow maps muddy or black
        const boosted = Math.min(255, Math.round(92 + (lum / 255) * 163));
        d[i] = boosted;
        d[i + 1] = boosted;
        d[i + 2] = boosted;
      }
      ctx.putImageData(imgData, 0, 0);

      const grayTex = new this.THREE.CanvasTexture(canvas);
      grayTex.colorSpace = this.THREE.SRGBColorSpace;
      grayTex.wrapS = srcTex.wrapS;
      grayTex.wrapT = srcTex.wrapT;
      grayTex.repeat.copy(srcTex.repeat);
      grayTex.offset.copy(srcTex.offset);
      grayTex.needsUpdate = true;
      this._grayTexCache.set(srcTex.uuid, grayTex);
      this._disposables.push(grayTex);
      return grayTex;
    } catch {
      return null;
    }
  }

  _createUsdzTrainVariant(template, spec) {
    const THREE = this.THREE;
    const norm = this._normalizeUsdzModel(template, {
      targetW: 0.46,
      targetH: 0.72,
      targetD: 1.65,
      alignLongAxisZ: true,
      groundAtY: 0,
    });
    if (!norm) return null;

    const tintColor = new THREE.Color(spec.hex);
    const white = new THREE.Color(0xffffff);
    const vividColor = tintColor.clone().lerp(white, 0.14);
    const root = norm.group;

    root.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      const childName = (child.name || '').toLowerCase();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      const clonedMats = mats.map((m) => {
        const c = m.clone();
        const matName = `${childName} ${(m.name || '').toLowerCase()}`;
        const isDarkTrim = /wheel|tire|bogie|glass|window|leather|voltmeter|gauge|black/i.test(matName);

        if (!isDarkTrim) {
          if (c.map) {
            const grayMap = this._toGrayscaleRecolorTexture(c.map);
            if (grayMap) c.map = grayMap;
          }
          if (c.color) {
            c.color.copy(vividColor);
          }
          if (c.emissive) {
            c.emissive.copy(tintColor);
            c.emissiveIntensity = 0.34;
          }
          if (typeof c.metalness === 'number') {
            c.metalness = Math.min(c.metalness, 0.42);
          }
          if (typeof c.roughness === 'number') {
            c.roughness = Math.max(c.roughness, 0.32);
          }
        }
        c.needsUpdate = true;
        this._disposables.push(c);
        return c;
      });
      child.material = Array.isArray(child.material) ? clonedMats : clonedMats[0];
    });

    // Subtle colored neon side under-rails so each of the 4 colors reads vividly along the track
    const railGeo = new THREE.BoxGeometry(0.022, 0.028, Math.max(0.95, norm.size.z * 0.92));
    const railMat = new THREE.MeshBasicMaterial({ color: spec.hex });
    this._disposables.push(railGeo, railMat);
    [-0.21, 0.21].forEach((rx) => {
      const bar = new THREE.Mesh(railGeo, railMat);
      bar.position.set(rx, 0.022, 0);
      root.add(bar);
    });

    const frontZ = Math.max(0.45, norm.box.max.z);
    const orbGeo = new THREE.SphereGeometry(0.036, 10, 10);
    const orbMat = new THREE.MeshBasicMaterial({ color: 0xfff0a8 });
    const coneGeo = new THREE.ConeGeometry(0.24, 1.35, 16, 1, true);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffe885,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    [-0.11, 0.11].forEach((hx) => {
      const orb = new THREE.Mesh(orbGeo, orbMat);
      orb.position.set(hx, Math.min(0.22, norm.size.y * 0.35), frontZ + 0.01);
      root.add(orb);

      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.rotation.x = -Math.PI / 2;
      cone.position.set(hx, 0.08, frontZ + 0.66);
      root.add(cone);
    });

    return root;
  }

  _buildVrCyberTunnel() {
    const THREE = this.THREE;
    const g = new THREE.Group();
    g.visible = false;

    const grid = new THREE.GridHelper(24, 32, 0x00f5ff, 0x162238);
    grid.position.y = -0.004;
    g.add(grid);

    const archGeo = new THREE.TorusGeometry(2.6, 0.025, 8, 28, Math.PI);
    const archMat = new THREE.MeshBasicMaterial({ color: 0x1d3557, transparent: true, opacity: 0.45 });
    for (let z = -1.5; z >= -8.5; z -= 1.75) {
      const rib = new THREE.Mesh(archGeo, archMat);
      rib.position.set(0, 0, z);
      g.add(rib);
    }

    this.vrEnvGroup = g;
    this.worldGroup.add(g);
  }

  _buildFloorRunwayAndPortal() {
    const THREE = this.THREE;

    const ribbons = [];
    const railEdges = [];
    const ribbonGeo = new THREE.PlaneGeometry(0.46, RUNWAY_LEN_M);
    const railStripGeo = new THREE.PlaneGeometry(0.018, RUNWAY_LEN_M);

    for (let idx = 0; idx < 3; idx++) {
      const lx = this._getLaneX(idx);
      const isCenter = idx === 1;
      const tex = isCenter ? this.textures.trackCyan : this.textures.trackMagenta;
      const laneHex = isCenter ? 0x00f5ff : 0xff2bd6;

      const mat = new THREE.MeshBasicMaterial({
        map: tex || null,
        color: tex ? 0xffffff : laneHex,
        transparent: true,
        opacity: tex ? 0.92 : 0.25,
        depthWrite: false,
      });
      const ribbon = new THREE.Mesh(ribbonGeo, mat);
      ribbon.rotation.x = -Math.PI / 2;
      ribbon.position.set(lx, 0.002, -RUNWAY_LEN_M / 2);
      this.worldGroup.add(ribbon);
      ribbons.push(ribbon);

      const railMat = new THREE.MeshBasicMaterial({ color: laneHex, transparent: true, opacity: 0.72, depthWrite: false });
      const leftEdge = new THREE.Mesh(railStripGeo, railMat);
      leftEdge.rotation.x = -Math.PI / 2;
      leftEdge.position.set(lx - 0.22, 0.004, -RUNWAY_LEN_M / 2);
      this.worldGroup.add(leftEdge);

      const rightEdge = new THREE.Mesh(railStripGeo, railMat);
      rightEdge.rotation.x = -Math.PI / 2;
      rightEdge.position.set(lx + 0.22, 0.004, -RUNWAY_LEN_M / 2);
      this.worldGroup.add(rightEdge);
      railEdges.push([leftEdge, rightEdge]);
    }

    const perimMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff, transparent: true, opacity: 0.88, depthWrite: false });
    const frontBackGeo = new THREE.PlaneGeometry(1, 0.024);
    const sideGeo = new THREE.PlaneGeometry(0.024, MAT_DEPTH_M);

    const actionBar = new THREE.Mesh(
      frontBackGeo,
      new THREE.MeshBasicMaterial({ color: 0x39ff14, transparent: true, opacity: 0.95, depthWrite: false })
    );
    actionBar.rotation.x = -Math.PI / 2;
    actionBar.position.set(0, 0.006, 0);
    this.worldGroup.add(actionBar);

    const frontEdge = new THREE.Mesh(frontBackGeo, perimMat);
    frontEdge.rotation.x = -Math.PI / 2;
    frontEdge.position.set(0, 0.006, -MAT_DEPTH_M);
    this.worldGroup.add(frontEdge);

    const sideBars = [-1, 1].map((sign) => {
      const side = new THREE.Mesh(sideGeo, perimMat);
      side.rotation.x = -Math.PI / 2;
      side.position.set(sign * (this._getMatWidthM() / 2), 0.006, -MAT_DEPTH_M / 2);
      this.worldGroup.add(side);
      return side;
    });

    const phoneTickBar = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.018),
      new THREE.MeshBasicMaterial({ color: 0xffd500, transparent: true, opacity: 0.52, depthWrite: false })
    );
    phoneTickBar.rotation.x = -Math.PI / 2;
    phoneTickBar.position.set(0, 0.005, -PHONE_TRIPOD_RANGE_M);
    this.worldGroup.add(phoneTickBar);

    const phoneTickTex = this._makeTextBadgeTexture('4 FT · PHONE', '#ffd500', 'rgba(0,0,0,0.65)');
    const phoneTickLabel = new THREE.Mesh(
      new THREE.PlaneGeometry(0.36, 0.09),
      new THREE.MeshBasicMaterial({ map: phoneTickTex, transparent: true, opacity: 0.65, depthWrite: false })
    );
    phoneTickLabel.rotation.x = -Math.PI / 2;
    phoneTickLabel.position.set(0, 0.006, -PHONE_TRIPOD_RANGE_M - 0.08);
    this.worldGroup.add(phoneTickLabel);

    this.runwayLayout = {
      ribbons,
      railEdges,
      actionBar,
      frontEdge,
      sideBars,
      phoneTickBar,
      phoneTickLabel,
    };

    const portal = new THREE.Group();
    portal.position.set(0, 0, -RUNWAY_LEN_M);
    const pylonGeo = new THREE.BoxGeometry(0.16, 1.85, 0.22);
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0x0d1528, metalness: 0.8, roughness: 0.25, emissive: 0x004466 });
    [-0.92, 0.92].forEach((px, i) => {
      const pylon = new THREE.Mesh(pylonGeo, pylonMat);
      pylon.position.set(px, 0.925, 0);
      portal.add(pylon);
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 1.75, 0.24),
        new THREE.MeshBasicMaterial({ color: i === 0 ? 0xff2bd6 : 0x00f5ff })
      );
      trim.position.set(px, 0.92, 0);
      portal.add(trim);
    });
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.18, 0.24), pylonMat);
    lintel.position.set(0, 1.88, 0);
    portal.add(lintel);

    const veil = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 1.78),
      new THREE.MeshBasicMaterial({ color: 0x030816, transparent: true, opacity: 0.86, side: THREE.DoubleSide })
    );
    veil.position.set(0, 0.9, -0.05);
    portal.add(veil);
    this.worldGroup.add(portal);
  }

  _applyMatlessLayout() {
    const matW = this._getMatWidthM();
    const laneW = this._getLaneWidthM();
    const laneRatio = laneW / LANE_WIDTH_M;
    const matRatio = matW / MAT_WIDTH_M;

    if (this.runwayLayout) {
      const { ribbons, railEdges, actionBar, frontEdge, sideBars } = this.runwayLayout;
      const trackVisW = Math.min(0.62, laneW * 0.90);
      const trackScale = trackVisW / 0.46;
      const halfTrack = trackVisW * 0.5;

      ribbons.forEach((ribbon, idx) => {
        const lx = this._getLaneX(idx);
        ribbon.position.x = lx;
        ribbon.scale.x = trackScale;
        const pair = railEdges[idx];
        if (pair) {
          pair[0].position.x = lx - halfTrack;
          pair[1].position.x = lx + halfTrack;
        }
      });

      actionBar.scale.x = matW;
      frontEdge.scale.x = matW;
      sideBars[0].position.x = -matW / 2;
      sideBars[1].position.x = matW / 2;
    }

    if (this.pools.singleHurdles) {
      this.pools.singleHurdles.forEach((h) => {
        h.mesh.scale.x = laneRatio;
      });
    }
    if (this.pools.fullHurdles) {
      this.pools.fullHurdles.forEach((h) => {
        h.mesh.scale.x = matRatio;
      });
    }
    if (this.pools.squatGates) {
      this.pools.squatGates.forEach((sg) => {
        sg.mesh.scale.x = matRatio;
      });
    }
    if (this.pools.depthBars) {
      this.pools.depthBars.forEach((b, idx) => {
        const sx = (idx === 0 ? -1 : 1) * (matW / 2 + 0.14);
        b.frame.position.x = sx;
        b.fill.position.x = sx;
      });
    }
    if (this.pools.warnBeacons) {
      this.pools.warnBeacons.forEach((w, idx) => {
        w.position.x = this._getLaneX(idx);
      });
    }
  }

  _createBuiltInTrainGroup(spec) {
    const THREE = this.THREE;
    const g = new THREE.Group();
    const w = 0.44;
    const h = 0.65;
    const len = 1.65;

    const bogieMat = new THREE.MeshStandardMaterial({ color: 0x161b26, metalness: 0.85, roughness: 0.42 });
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.12, len * 0.96), bogieMat);
    chassis.position.set(0, 0.06, 0);
    g.add(chassis);

    const bodyTex = this.textures[spec.key] || null;
    const bodyMat = new THREE.MeshStandardMaterial({
      color: bodyTex ? 0xffffff : spec.hex,
      map: bodyTex,
      roughness: 0.35,
      metalness: 0.45,
      emissive: spec.hex,
      emissiveIntensity: 0.18,
    });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(w, h - 0.14, len), bodyMat);
    hull.position.set(0, 0.12 + (h - 0.14) / 2, 0);
    g.add(hull);

    const edgeWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.008, h - 0.12, len + 0.008)),
      new THREE.LineBasicMaterial({ color: spec.hex, transparent: true, opacity: 0.88 })
    );
    edgeWire.position.copy(hull.position);
    g.add(edgeWire);

    const podGeo = new THREE.BoxGeometry(w * 0.56, 0.06, 0.28);
    [-0.42, 0.08, 0.48].forEach((pz) => {
      const pod = new THREE.Mesh(podGeo, bogieMat);
      pod.position.set(0, h + 0.01, pz);
      g.add(pod);
    });

    const glassMat = new THREE.MeshStandardMaterial({ color: 0x050b16, roughness: 0.1, metalness: 0.9 });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.18, 0.03), glassMat);
    visor.position.set(0, 0.44, len / 2 + 0.005);
    g.add(visor);

    const orbGeo = new THREE.SphereGeometry(0.042, 10, 10);
    const orbMat = new THREE.MeshBasicMaterial({ color: 0xfff0a8 });
    const coneGeo = new THREE.ConeGeometry(0.28, 1.45, 16, 1, true);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffe885,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    [-0.12, 0.12].forEach((hx) => {
      const orb = new THREE.Mesh(orbGeo, orbMat);
      orb.position.set(hx, 0.2, len / 2 + 0.015);
      g.add(orb);

      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.rotation.x = -Math.PI / 2;
      cone.position.set(hx, 0.08, len / 2 + 0.72);
      g.add(cone);
    });

    return g;
  }

  _buildEntityPools() {
    const THREE = this.THREE;

    const trainPool = [];
    for (let i = 0; i < 8; i++) {
      const vIdx = i % TRAIN_SPECS.length;
      const spec = TRAIN_SPECS[vIdx];
      let meshGroup = null;
      if (this.loadedUsdzTemplates.train) {
        meshGroup = this._createUsdzTrainVariant(this.loadedUsdzTemplates.train, spec);
      }
      if (!meshGroup) {
        meshGroup = this._createBuiltInTrainGroup(spec);
      }
      meshGroup.visible = false;
      this.worldGroup.add(meshGroup);
      trainPool.push({ mesh: meshGroup, variantIndex: vIdx, inUse: false });
    }

    const coinPool = [];
    const coinGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.032, 20);
    coinGeo.rotateX(Math.PI / 2);
    const coinSideMat = new THREE.MeshStandardMaterial({ color: 0xffd500, metalness: 0.88, roughness: 0.2, emissive: 0x664400 });
    const coinFaceMat = new THREE.MeshBasicMaterial({ map: this.textures.coin || null, color: this.textures.coin ? 0xffffff : 0xffd500 });
    for (let i = 0; i < 56; i++) {
      let coinObj = null;
      if (this.loadedUsdzTemplates.coin) {
        const norm = this._normalizeUsdzModel(this.loadedUsdzTemplates.coin, {
          targetW: 0.28,
          targetH: 0.28,
          targetD: 0.28,
          standUprightCoin: true,
          centerY: true,
        });
        if (norm) coinObj = norm.group;
      }
      if (!coinObj) {
        coinObj = new THREE.Mesh(coinGeo, [coinSideMat, coinFaceMat, coinFaceMat]);
      }
      coinObj.visible = false;
      this.worldGroup.add(coinObj);
      coinPool.push({ mesh: coinObj, inUse: false });
    }

    const createHurdleMesh = (widthM) => {
      if (this.loadedUsdzTemplates.hurdle) {
        const norm = this._normalizeUsdzModel(this.loadedUsdzTemplates.hurdle, {
          targetW: widthM,
          targetH: 0.34,
          targetD: 0.32,
          alignLongAxisX: true,
          fitAxes: widthM > 0.8 ? 'box-width' : 'uniform',
          groundAtY: 0,
        });
        if (norm) {
          norm.group.visible = false;
          this.worldGroup.add(norm.group);
          return norm.group;
        }
      }

      const hg = new THREE.Group();
      const postMat = new THREE.MeshStandardMaterial({ color: 0x1e56a0, metalness: 0.65, roughness: 0.35 });
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff });
      const barMat = new THREE.MeshBasicMaterial({
        map: this.textures.hurdle || null,
        color: this.textures.hurdle ? 0xffffff : 0xff3131,
        transparent: true,
        side: THREE.DoubleSide,
      });

      const postGeo = new THREE.BoxGeometry(0.055, 0.32, 0.06);
      const beaconGeo = new THREE.SphereGeometry(0.03, 10, 10);
      [-widthM / 2 + 0.03, widthM / 2 - 0.03].forEach((px) => {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(px, 0.16, 0);
        hg.add(post);
        const beacon = new THREE.Mesh(beaconGeo, beaconMat);
        beacon.position.set(px, 0.34, 0);
        hg.add(beacon);
      });

      const bar = new THREE.Mesh(new THREE.PlaneGeometry(widthM - 0.04, 0.24), barMat);
      bar.position.set(0, 0.20, 0);
      hg.add(bar);
      hg.visible = false;
      this.worldGroup.add(hg);
      return hg;
    };

    const singleHurdlePool = Array.from({ length: 4 }, () => ({ mesh: createHurdleMesh(0.46), inUse: false }));
    const fullHurdlePool = Array.from({ length: 3 }, () => ({ mesh: createHurdleMesh(MAT_WIDTH_M), inUse: false }));

    const squatLabelTex = this._makeTextBadgeTexture('SQUAT DOWN', '#ff2bd6', 'rgba(18, 6, 34, 0.92)');
    const squatGatePool = [];
    for (let i = 0; i < 3; i++) {
      const sg = new THREE.Group();
      let modelWrap = null;

      if (this.loadedUsdzTemplates.squatGate) {
        const norm = this._normalizeUsdzModel(this.loadedUsdzTemplates.squatGate, {
          targetW: 2.15,
          targetH: 3.24,
          targetD: 0.50,
          alignLongAxisX: true,
          fitAxes: 'box-exact',
          groundAtY: 0,
        });
        if (norm) {
          this._prepareUsdzMaterials(norm.group, {
            alphaCutout: true,
            emissiveHex: 0x381260,
            emissiveIntensity: 0.45,
            doubleSide: true,
          });
          modelWrap = norm.group;
          sg.add(modelWrap);
        }
      }

      if (!modelWrap) {
        const pylonMat = new THREE.MeshStandardMaterial({ color: 0x1b1429, metalness: 0.78, roughness: 0.3, emissive: 0x4b1280, emissiveIntensity: 0.35 });
        const pylonGeo = new THREE.BoxGeometry(0.12, 3.30, 0.14);
        [-0.86, 0.86].forEach((px) => {
          const pylon = new THREE.Mesh(pylonGeo, pylonMat);
          pylon.position.set(px, 1.65, 0);
          sg.add(pylon);
        });
        const topBeam = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.24, 0.18), pylonMat);
        topBeam.position.set(0, 3.18, 0);
        sg.add(topBeam);
      }

      const laserBeam = new THREE.Mesh(
        new THREE.PlaneGeometry(1.74, modelWrap ? 0.14 : 0.42),
        new THREE.MeshBasicMaterial({
          map: modelWrap ? null : this.textures.squatGate || null,
          color: modelWrap ? 0xff2bd6 : this.textures.squatGate ? 0xffffff : 0xc44dff,
          transparent: true,
          opacity: modelWrap ? 0.78 : 0.9,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      laserBeam.position.set(0, 1.32, 0.04);
      sg.add(laserBeam);

      const banner = new THREE.Mesh(
        new THREE.PlaneGeometry(1.04, 0.26),
        new THREE.MeshBasicMaterial({ map: squatLabelTex, transparent: true, side: THREE.DoubleSide })
      );
      banner.position.set(0, 2.72, 0.06);
      sg.add(banner);

      sg.visible = false;
      this.worldGroup.add(sg);
      squatGatePool.push({ mesh: sg, modelWrap, laserBeam, banner, inUse: false });
    }

    const depthBars = [];
    [-0.88, 0.88].forEach((px) => {
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 1.4, 0.06),
        new THREE.MeshBasicMaterial({ color: 0x9d4edd, wireframe: true, transparent: true, opacity: 0.55 })
      );
      frame.position.set(px, 0.7, -0.35);
      frame.visible = false;
      this.worldGroup.add(frame);

      const fillGeo = new THREE.BoxGeometry(0.044, 1.0, 0.044);
      fillGeo.translate(0, 0.5, 0);
      const fillMat = new THREE.MeshBasicMaterial({ color: 0x39ff14 });
      const fill = new THREE.Mesh(fillGeo, fillMat);
      fill.position.set(px, 0.02, -0.35);
      fill.scale.y = 0.01;
      fill.visible = false;
      this.worldGroup.add(fill);
      depthBars.push({ frame, fill, fillMat });
    });

    const lungePadGroup = new THREE.Group();
    let lungePadMats = [];
    if (this.loadedUsdzTemplates.lungePad) {
      const norm = this._normalizeUsdzModel(this.loadedUsdzTemplates.lungePad, {
        targetW: 0.66,
        targetH: 0.34,
        targetD: 0.66,
        groundAtY: 0.005,
      });
      if (norm) {
        lungePadMats = this._prepareUsdzMaterials(norm.group, {
          alphaCutout: false,
          emissiveHex: 0x0b3324,
          emissiveIntensity: 0.45,
          doubleSide: true,
        });
        lungePadGroup.add(norm.group);
      }
    }
    if (lungePadMats.length === 0) {
      const padPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(0.48, 0.48),
        new THREE.MeshBasicMaterial({
          map: this.textures.lungePad || null,
          color: this.textures.lungePad ? 0xffffff : 0x39ff14,
          transparent: true,
          depthWrite: false,
        })
      );
      padPlane.rotation.x = -Math.PI / 2;
      padPlane.position.y = 0.012;
      lungePadGroup.add(padPlane);
    }

    const torusMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff });
    const lungeTorus = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.022, 8, 36), torusMat);
    lungeTorus.rotation.x = Math.PI / 2;
    lungeTorus.position.y = 0.024;
    lungePadGroup.add(lungeTorus);

    const lungeLabelCanvas = document.createElement('canvas');
    lungeLabelCanvas.width = 512;
    lungeLabelCanvas.height = 128;
    const lungeLabelTex = new THREE.CanvasTexture(lungeLabelCanvas);
    lungeLabelTex.colorSpace = THREE.SRGBColorSpace;
    const lungeLabelMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.17),
      new THREE.MeshBasicMaterial({ map: lungeLabelTex, transparent: true, side: THREE.DoubleSide })
    );
    lungeLabelMesh.position.set(0, 0.44, 0);
    lungePadGroup.add(lungeLabelMesh);
    lungePadGroup.visible = false;
    this.worldGroup.add(lungePadGroup);

    const particlePool = [];
    const pGeo = new THREE.BoxGeometry(0.038, 0.038, 0.038);
    for (let i = 0; i < 48; i++) {
      const pMat = new THREE.MeshBasicMaterial({ color: 0xffd500, transparent: true, opacity: 1 });
      const pm = new THREE.Mesh(pGeo, pMat);
      pm.visible = false;
      this.worldGroup.add(pm);
      particlePool.push({ mesh: pm, mat: pMat, active: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.6 });
    }

    const warnBeacons = LANE_X_METERS.map((lx) => {
      const wm = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.14, 0),
        new THREE.MeshBasicMaterial({ color: 0xff3131, transparent: true, opacity: 0.9 })
      );
      wm.position.set(lx, 0.55, -RUNWAY_LEN_M + 0.35);
      wm.visible = false;
      this.worldGroup.add(wm);
      return wm;
    });

    this.pools = {
      trains: trainPool,
      coins: coinPool,
      singleHurdles: singleHurdlePool,
      fullHurdles: fullHurdlePool,
      squatGates: squatGatePool,
      depthBars,
      lungePad: {
        group: lungePadGroup,
        mats: lungePadMats,
        torus: lungeTorus,
        torusMat,
        labelCanvas: lungeLabelCanvas,
        labelTex: lungeLabelTex,
        lastLabelText: '',
      },
      particles: particlePool,
      warnBeacons,
    };
  }

  _makeTextBadgeTexture(text, textColor = '#ffffff', bg = 'rgba(0,0,0,0.85)') {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = textColor;
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, c.width - 8, c.height - 8);
    ctx.fillStyle = textColor;
    ctx.font = '700 52px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, c.width / 2, c.height / 2);
    const tex = new this.THREE.CanvasTexture(c);
    tex.colorSpace = this.THREE.SRGBColorSpace;
    this._disposables.push(tex);
    return tex;
  }

  _buildFootRings() {
    const THREE = this.THREE;
    const buildRing = (label, hex, css) => {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.13, 0.018, 8, 28),
        new THREE.MeshBasicMaterial({ color: hex })
      );
      ring.rotation.x = Math.PI / 2;
      g.add(ring);

      const discTex = this._makeTextBadgeTexture(label, css, 'rgba(0, 0, 0, 0.65)');
      const disc = new THREE.Mesh(
        new THREE.PlaneGeometry(0.16, 0.16),
        new THREE.MeshBasicMaterial({ map: discTex, transparent: true, depthWrite: false })
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.004;
      g.add(disc);
      g.position.set(0, 0.015, 0);
      this.worldGroup.add(g);
      return g;
    };

    this.leftFootRing = buildRing('L', 0x00f5ff, '#00f5ff');
    this.rightFootRing = buildRing('R', 0xff2bd6, '#ff2bd6');
  }

  _buildFloatingHudAndLobby() {
    const THREE = this.THREE;

    // 1. Compact Floating 3D Lobby & Camera Mirror Panel (1.38m x 0.92m at y=1.28, z=-1.55)
    const lobbyCanvas = document.createElement('canvas');
    lobbyCanvas.width = 1152;
    lobbyCanvas.height = 768;
    const lobbyTex = new THREE.CanvasTexture(lobbyCanvas);
    lobbyTex.colorSpace = THREE.SRGBColorSpace;
    this._disposables.push(lobbyTex);

    const lobbyMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.38, 0.92),
      new THREE.MeshBasicMaterial({ map: lobbyTex, transparent: true, side: THREE.DoubleSide })
    );
    lobbyMesh.position.set(0, 1.28, -1.55);
    this.worldGroup.add(lobbyMesh);

    this.lobbyPanel = {
      canvas: lobbyCanvas,
      ctx: lobbyCanvas.getContext('2d'),
      tex: lobbyTex,
      mesh: lobbyMesh,
      hitboxes: [],
    };

    // 2. Active-Play Overhead HUD Panel (y=1.72, z=-2.65)
    const hudCanvas = document.createElement('canvas');
    hudCanvas.width = 1024;
    hudCanvas.height = 224;
    const hudTex = new THREE.CanvasTexture(hudCanvas);
    hudTex.colorSpace = THREE.SRGBColorSpace;
    this._disposables.push(hudTex);

    const hudMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.45, 0.32),
      new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, side: THREE.DoubleSide })
    );
    hudMesh.position.set(0, 1.72, -2.65);
    hudMesh.visible = false;
    this.worldGroup.add(hudMesh);

    this.hudBoard = { canvas: hudCanvas, ctx: hudCanvas.getContext('2d'), tex: hudTex, mesh: hudMesh };

    // 3. Session Summary Board
    const sumCanvas = document.createElement('canvas');
    sumCanvas.width = 1024;
    sumCanvas.height = 768;
    const sumTex = new THREE.CanvasTexture(sumCanvas);
    sumTex.colorSpace = THREE.SRGBColorSpace;
    this._disposables.push(sumTex);

    const sumMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.48, 1.11),
      new THREE.MeshBasicMaterial({ map: sumTex, transparent: true, side: THREE.DoubleSide })
    );
    sumMesh.position.set(0, 1.44, -2.15);
    sumMesh.visible = false;
    this.worldGroup.add(sumMesh);

    this.summaryBoard = { canvas: sumCanvas, ctx: sumCanvas.getContext('2d'), tex: sumTex, mesh: sumMesh };
  }

  recenterWorldToPlayer(announce = false, resetTrim = true, xrFrame = null) {
    if (!this.worldGroup || !this.THREE) return;

    let camX = 0;
    let camZ = 0;
    let yaw = this.calibAnchor.yaw || 0;
    let gotPose = false;

    if (xrFrame && this.renderer?.xr?.isPresenting) {
      const refSpace = this.renderer.xr.getReferenceSpace();
      const viewerPose = refSpace ? xrFrame.getViewerPose(refSpace) : null;
      if (viewerPose) {
        const p = viewerPose.transform.position;
        const o = viewerPose.transform.orientation;
        const q = new this.THREE.Quaternion(o.x, o.y, o.z, o.w);
        this._vecB.set(0, 0, -1).applyQuaternion(q);
        this._vecB.y = 0;
        camX = p.x;
        camZ = p.z;
        if (this._vecB.lengthSq() > 0.0001) {
          this._vecB.normalize();
          yaw = Math.atan2(-this._vecB.x, -this._vecB.z);
        }
        gotPose = true;
      }
    }

    if (!gotPose) {
      const cam = this.renderer && this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
      if (!cam) return;
      cam.updateMatrixWorld(true);
      cam.getWorldPosition(this._vecA);
      cam.getWorldDirection(this._vecB);
      camX = this._vecA.x;
      camZ = this._vecA.z;
      this._vecB.y = 0;
      if (this._vecB.lengthSq() > 0.0001) {
        this._vecB.normalize();
        yaw = Math.atan2(-this._vecB.x, -this._vecB.z);
      }
    }

    if (resetTrim) {
      this.matlessCalib.yawTrimRad = 0;
      this.matlessCalib.nudgeX = 0;
      this.matlessCalib.nudgeZ = 0;
      this._saveMatlessCalib(this.matlessCalib.calibrated);
    }

    this.calibAnchor = { x: camX, z: camZ, yaw };
    this._applyAnchorAndNudge();
    this._lastLobbySignature = '';

    if (announce) {
      try {
        audioEngine.playClick?.();
      } catch {
        // Ignore audio issues
      }
      this.voice.speak('Track straightened and recentered.');
    }
  }

  _applyAnchorAndNudge() {
    if (!this.worldGroup) return;
    const baseYaw = this.calibAnchor.yaw || 0;
    const totalYaw = baseYaw + (this.matlessCalib.yawTrimRad || 0);
    const nx = this.matlessCalib.nudgeX || 0;
    const nz = this.matlessCalib.nudgeZ || 0;
    const cosY = Math.cos(totalYaw);
    const sinY = Math.sin(totalYaw);
    const worldDx = nx * cosY + nz * sinY;
    const worldDz = -nx * sinY + nz * cosY;

    this.worldGroup.rotation.set(0, totalYaw, 0);
    this.worldGroup.position.set(this.calibAnchor.x + worldDx, 0.005, this.calibAnchor.z + worldDz);
    this.worldGroup.updateMatrixWorld(true);
  }

  _getLocalHeadPosition() {
    const cam = this.renderer && this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
    if (!cam || !this.worldGroup) return { x: 0, y: 1.58, z: 0 };
    cam.getWorldPosition(this._vecA);
    this.worldGroup.updateMatrixWorld();
    this._matInv.copy(this.worldGroup.matrixWorld).invert();
    this._vecA.applyMatrix4(this._matInv);
    return { x: this._vecA.x, y: this._vecA.y, z: this._vecA.z };
  }

  _areXrHandsOrControllersRaisedOverhead(headWorldY) {
    if (!this.renderer || !this.renderer.xr.isPresenting) {
      return this.keysHeld.has('KeyX');
    }
    let leftUp = false;
    let rightUp = false;
    for (let i = 0; i < 2; i++) {
      const ctrl = this.renderer.xr.getController(i);
      if (ctrl && ctrl.position) {
        if (ctrl.position.y > headWorldY + 0.08) {
          if (i === 0) leftUp = true;
          else rightUp = true;
        }
      }
    }
    return leftUp && rightUp;
  }

  _raycastPanelFromRay(origin, direction) {
    if (!this.lobbyPanel || !this.lobbyPanel.mesh.visible || !this._raycaster) return null;
    this.lobbyPanel.mesh.updateMatrixWorld(true);
    this._raycaster.set(origin, direction);
    const hits = this._raycaster.intersectObject(this.lobbyPanel.mesh, false);
    if (!hits || hits.length === 0 || !hits[0].uv) return null;
    const hit = hits[0];
    const px = hit.uv.x * this.lobbyPanel.canvas.width;
    const py = (1 - hit.uv.y) * this.lobbyPanel.canvas.height;
    let matchedId = null;
    for (const box of this.lobbyPanel.hitboxes) {
      if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) {
        matchedId = box.id;
        break;
      }
    }
    return { point: hit.point, hitId: matchedId };
  }

  _updateXrRayHover(dt = 0.016) {
    const panelVisible = Boolean(this.lobbyPanel && this.lobbyPanel.mesh.visible);
    if (!panelVisible) {
      this._hoveredHitId = null;
      this._gazeHitId = null;
      this._gazeDwell = { id: null, elapsed: 0, fired: false };
      if (this._pointerReticle) this._pointerReticle.visible = false;
      this._xrControllers.forEach(({ line }) => {
        if (line) line.visible = false;
      });
      return;
    }

    if (this.sessionMode === 'preview') return;

    let bestHit = null;
    for (const { ctrl, line } of this._xrControllers) {
      if (!ctrl || !line) continue;
      ctrl.updateMatrixWorld(true);
      const origin = new this.THREE.Vector3().setFromMatrixPosition(ctrl.matrixWorld);
      this._tempMatrix.identity().extractRotation(ctrl.matrixWorld);
      const dir = new this.THREE.Vector3(0, 0, -1).applyMatrix4(this._tempMatrix).normalize();

      const res = this._raycastPanelFromRay(origin, dir);
      const hasPose = ctrl.visible !== false && origin.lengthSq() > 0.0001;
      line.visible = hasPose;
      if (res && (!bestHit || (res.hitId && !bestHit.hitId))) {
        bestHit = res;
      }
    }

    // Head-gaze cursor fallback if no controller ray is hitting the panel
    let gazeRes = null;
    const cam = this.renderer && this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
    if (cam) {
      cam.updateMatrixWorld(true);
      cam.getWorldPosition(this._vecA);
      cam.getWorldDirection(this._vecB);
      gazeRes = this._raycastPanelFromRay(this._vecA, this._vecB);
    }

    // Never allow passive head-gaze to hover, reticle-highlight, or dwell-activate the Exit button
    const safeGazeHit = gazeRes?.hitId && gazeRes.hitId !== 'exit' ? gazeRes : null;
    const activeHit = bestHit?.hitId ? bestHit : safeGazeHit || bestHit;
    const nextHover = bestHit?.hitId ? bestHit.hitId : safeGazeHit?.hitId || null;
    this._gazeHitId = safeGazeHit?.hitId || null;

    if (nextHover !== this._hoveredHitId) {
      this._hoveredHitId = nextHover;
      this._lastLobbySignature = '';
    }

    // Hands-free head-gaze dwell activation (1.35s hold) — explicitly disabled for 'exit'
    if (!bestHit?.hitId && safeGazeHit?.hitId) {
      if (this._gazeDwell.id !== safeGazeHit.hitId) {
        this._gazeDwell = { id: safeGazeHit.hitId, elapsed: 0, fired: false };
      } else if (!this._gazeDwell.fired) {
        this._gazeDwell.elapsed += dt;
        if (this._gazeDwell.elapsed >= 1.35) {
          this._gazeDwell.fired = true;
          this._executeLobbyAction(safeGazeHit.hitId);
        }
      }
    } else {
      this._gazeDwell = { id: null, elapsed: 0, fired: false };
    }

    if (this._pointerReticle) {
      if (activeHit?.point) {
        this._pointerReticle.visible = true;
        this._pointerReticle.position.copy(activeHit.point);
      } else {
        this._pointerReticle.visible = false;
      }
    }
  }

  _handlePreviewPointerMove(e) {
    if (!this.lobbyPanel || !this.lobbyPanel.mesh.visible || !this._raycaster || !this.renderer) return;
    this.lobbyPanel.mesh.updateMatrixWorld(true);
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
    const hits = this._raycaster.intersectObject(this.lobbyPanel.mesh, false);
    let nextHover = null;
    if (hits.length > 0 && hits[0].uv) {
      const px = hits[0].uv.x * this.lobbyPanel.canvas.width;
      const py = (1 - hits[0].uv.y) * this.lobbyPanel.canvas.height;
      for (const box of this.lobbyPanel.hitboxes) {
        if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) {
          nextHover = box.id;
          break;
        }
      }
    }
    if (nextHover !== this._hoveredHitId) {
      this._hoveredHitId = nextHover;
      this._lastLobbySignature = '';
      this.renderer.domElement.style.cursor = nextHover ? 'pointer' : 'default';
    }
  }

  _handlePreviewPointerDown(e) {
    this._handlePreviewPointerMove(e);
    if (this._hoveredHitId) {
      this._executeLobbyAction(this._hoveredHitId);
    }
  }

  _handleXrSelect(ev) {
    if (this.lobbyPanel && this.lobbyPanel.mesh.visible) {
      let directRayHit = null;
      const rayMode = ev?.inputSource?.targetRayMode || 'tracked-pointer';

      // 1. Authoritative targetRaySpace pose directly from the WebXR select event (supports controllers & hand pinch)
      if (rayMode !== 'gaze' && ev?.frame && ev?.inputSource?.targetRaySpace && this.renderer?.xr?.isPresenting) {
        try {
          const refSpace = this.renderer.xr.getReferenceSpace();
          const rayPose = refSpace ? ev.frame.getPose(ev.inputSource.targetRaySpace, refSpace) : null;
          if (rayPose) {
            const m = this._tempMatrix.fromArray(rayPose.transform.matrix);
            const origin = new this.THREE.Vector3().setFromMatrixPosition(m);
            const rot = new this.THREE.Matrix4().extractRotation(m);
            const dir = new this.THREE.Vector3(0, 0, -1).applyMatrix4(rot).normalize();
            const res = this._raycastPanelFromRay(origin, dir);
            if (res?.hitId) {
              directRayHit = res;
            }
          }
        } catch {
          // Fall through to controller/gaze checks
        }
      }

      // 2. Active Three.js controller rays
      if (!directRayHit && this._raycaster && this._tempMatrix) {
        for (const { ctrl } of this._xrControllers) {
          if (!ctrl) continue;
          ctrl.updateMatrixWorld(true);
          const origin = new this.THREE.Vector3().setFromMatrixPosition(ctrl.matrixWorld);
          this._tempMatrix.identity().extractRotation(ctrl.matrixWorld);
          const dir = new this.THREE.Vector3(0, 0, -1).applyMatrix4(this._tempMatrix).normalize();
          const res = this._raycastPanelFromRay(origin, dir);
          if (res?.hitId) {
            directRayHit = res;
            break;
          }
        }
      }

      let clickedId = directRayHit?.hitId || null;

      // Require looking toward Exit when triggering Exit via hand pinch / controller ray
      if (clickedId === 'exit') {
        const cam = this.renderer && this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
        let lookingAtExit = true;
        if (cam && directRayHit?.point) {
          cam.updateMatrixWorld(true);
          cam.getWorldPosition(this._vecA);
          cam.getWorldDirection(this._vecB);
          const toTarget = directRayHit.point.clone().sub(this._vecA).normalize();
          lookingAtExit = this._vecB.dot(toTarget) >= 0.78;
        }
        if (!lookingAtExit) {
          clickedId = null;
        }
      }

      // 3. Non-exit fallback to hovered/gazed button (never trigger 'exit' from gaze fallback)
      if (!clickedId) {
        const fallbackId = this._hoveredHitId || this._gazeHitId;
        if (fallbackId && fallbackId !== 'exit') {
          clickedId = fallbackId;
        }
      }

      if (clickedId) {
        this._executeLobbyAction(clickedId);
      }
      return;
    }

    if (!this.state) return;
    if (this.state.screen === 'ended') {
      this._resetAndStart();
    }
  }

  _executeLobbyAction(actionId) {
    try {
      audioEngine.playClick?.();
    } catch {
      // Ignore audio errors
    }

    if (actionId === 'start') {
      if (this.state?.screen === 'ended') {
        this._resetAndStart();
      } else if (this.state?.screen === 'level_prompt') {
        this._acceptNextLevel();
      } else if (this.paused) {
        this.paused = false;
        this._lastLobbySignature = '';
      } else {
        this._startFromLobby();
      }
      return;
    }
    if (actionId === 'nextLevelYes') {
      this._acceptNextLevel();
      return;
    }
    if (actionId === 'nextLevelNo') {
      this._declineNextLevel();
      return;
    }
    if (actionId === 'toggleMirror') {
      this.settingsExpanded = false;
      this.lobbyView = this.lobbyView === 'qr' ? 'mirror' : 'qr';
      this._lastLobbySignature = '';
      return;
    }
    if (actionId === 'recenter') {
      this.recenterWorldToPlayer(true, true);
      return;
    }
    if (actionId === 'yaw-') {
      this._applySoloNudge(0, 0, 0.0872665); // +5 deg counterclockwise (straighten left)
      return;
    }
    if (actionId === 'yaw+') {
      this._applySoloNudge(0, 0, -0.0872665); // -5 deg clockwise (straighten right)
      return;
    }
    if (actionId === 'exit') {
      this.endXrSession();
      return;
    }
    if (actionId === 'toggleSettings') {
      this.settingsExpanded = !this.settingsExpanded;
      this._lastLobbySignature = '';
      return;
    }
    if (actionId === 'snapCalib') {
      trackerLink.setTrackerProfile({ corridorWidthFt: this.matlessCalib.widthFt });
      trackerLink.sendCommand('calibStance', { corridorWidthFt: this.matlessCalib.widthFt });
      const headLocal = this._getLocalHeadPosition();
      if (headLocal.y > 0.8 && headLocal.y < 2.2) {
        this.standingHeadY = headLocal.y;
        this.matlessCalib.standingHeadY = headLocal.y;
        this._saveMatlessCalib(true);
      }
      this.voice.speak('Pose baseline snapped.');
      this._lastLobbySignature = '';
      return;
    }
    if (actionId === 'width-') this._adjustWidthFt(-0.25);
    else if (actionId === 'width+') this._adjustWidthFt(0.25);
    else if (actionId === 'speed-') {
      this.settings.speedMultiplier = Math.max(0.5, Math.round((this.settings.speedMultiplier - 0.1) * 10) / 10);
      this._lastLobbySignature = '';
    } else if (actionId === 'speed+') {
      this.settings.speedMultiplier = Math.min(1.8, Math.round((this.settings.speedMultiplier + 0.1) * 10) / 10);
      this._lastLobbySignature = '';
    } else if (actionId === 'hurdleToggle') {
      this.settings.hurdleStyle = this.settings.hurdleStyle === 'jump' ? 'high_knee' : 'jump';
      this._lastLobbySignature = '';
    } else if (actionId === 'nudgeX-') this._applySoloNudge(-0.05, 0, 0);
    else if (actionId === 'nudgeX+') this._applySoloNudge(0.05, 0, 0);
    else if (actionId === 'nudgeZ-') this._applySoloNudge(0, -0.05, 0);
    else if (actionId === 'nudgeZ+') this._applySoloNudge(0, 0.05, 0);
    else if (actionId === 'nudgeReset') {
      this.matlessCalib = this._defaultMatlessCalib();
      this._saveMatlessCalib(false);
      this._applyMatlessLayout();
      this.recenterWorldToPlayer(true, true);
      this._lastLobbySignature = '';
    }
  }

  _startFromLobby() {
    if (!this.state) return;
    if (this.summaryBoard) this.summaryBoard.mesh.visible = false;
    const headLocal = this._getLocalHeadPosition();
    if (headLocal.y > 0.8 && headLocal.y < 2.2) {
      this.standingHeadY = headLocal.y;
      this.matlessCalib.standingHeadY = headLocal.y;
      this._saveMatlessCalib(true);
    }
    this.recenterWorldToPlayer(false);
    this._applyMatlessLayout();
    trackerLink.setTrackerProfile({ corridorWidthFt: this.matlessCalib.widthFt });
    if (trackerLink.isConnected()) {
      trackerLink.sendCommand('calibStance', { corridorWidthFt: this.matlessCalib.widthFt });
    }
    this.paused = false;
    this.settingsExpanded = false;
    this._startCountdown();
  }

  _adjustWidthFt(delta) {
    const next = Math.max(
      MIN_CORRIDOR_WIDTH_FT,
      Math.min(MAX_CORRIDOR_WIDTH_FT, Math.round((this.matlessCalib.widthFt + delta) * 4) / 4)
    );
    this.matlessCalib.widthFt = next;
    this._saveMatlessCalib(true);
    this._applyMatlessLayout();
    trackerLink.setTrackerProfile({ corridorWidthFt: next });
    trackerLink.sendCommand('settings', { corridorWidthFt: next });
    this._lastLobbySignature = '';
  }

  _applySoloNudge(dx, dz, dyaw) {
    this.matlessCalib.nudgeX = Math.max(-0.8, Math.min(0.8, (this.matlessCalib.nudgeX || 0) + dx));
    this.matlessCalib.nudgeZ = Math.max(-0.8, Math.min(0.8, (this.matlessCalib.nudgeZ || 0) + dz));
    this.matlessCalib.yawTrimRad = Math.max(-0.6, Math.min(0.6, (this.matlessCalib.yawTrimRad || 0) + dyaw));
    this._saveMatlessCalib(true);
    this._applyAnchorAndNudge();
    this._lastLobbySignature = '';
  }

  _acquirePoolSlot(poolArr) {
    for (const item of poolArr) {
      if (!item.inUse) {
        item.inUse = true;
        item.mesh.visible = true;
        return item;
      }
    }
    return null;
  }

  _releasePoolSlot(slot) {
    if (!slot) return;
    slot.inUse = false;
    slot.mesh.visible = false;
  }

  _spawnBurst3D(x, y, z, hex, count = 12) {
    let spawned = 0;
    for (const p of this.pools.particles) {
      if (p.active) continue;
      p.active = true;
      p.life = 0.55;
      p.maxLife = 0.55;
      p.mat.color.setHex(hex);
      p.mat.opacity = 1;
      p.mesh.position.set(x, y, z);
      p.mesh.visible = true;
      const ang = (Math.PI * 2 * spawned) / count;
      const spd = 0.7 + Math.random() * 0.9;
      p.vx = Math.cos(ang) * spd;
      p.vy = 0.8 + Math.random() * 0.9;
      p.vz = Math.sin(ang) * spd;
      spawned += 1;
      if (spawned >= count) break;
    }
  }

  _resetState() {
    if (this.pools.trains) this.pools.trains.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.coins) this.pools.coins.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.singleHurdles) this.pools.singleHurdles.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.fullHurdles) this.pools.fullHurdles.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.squatGates) this.pools.squatGates.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.warnBeacons) this.pools.warnBeacons.forEach((w) => (w.visible = false));
    if (this.pools.lungePad) this.pools.lungePad.group.visible = false;
    if (this.pools.depthBars) this.pools.depthBars.forEach((b) => { b.frame.visible = false; b.fill.visible = false; });
    if (this.summaryBoard) this.summaryBoard.mesh.visible = false;

    this.paused = false;
    this.settingsExpanded = false;
    this._phoneEverConnected = trackerLink.isConnected();
    this._phoneWasLive = trackerLink.isPoseLive(1500);
    this._phoneFallbackAnnounced = false;
    this._lastLobbySignature = '';
    this._nextTrainVariantIdx = 0;

    this.state = {
      screen: 'ready', // 'ready' | 'countdown' | 'playing' | 'level_prompt' | 'ended'
      level: 1,
      highestLevelReached: 1,
      completedLevel: 0,
      phasesCompletedInLevel: 0,
      elapsedSec: 0,
      countdownTimer: 3.0,
      lastCountdownInt: 4,
      score: 0,
      combo: 1,
      bestCombo: 1,
      bannerMsg: 'READY TO PLAY',

      phaseId: 'cardioWave',
      phaseTimer: 0,
      phaseDuration: 18,
      phaseRepIndex: 0,
      phaseRepTotal: this.settings.repsPerSet,
      waveSpawnTimer: 0.3,
      waveNextType: 'train',
      setSpawnTimer: 0.5,
      setSpawnedCount: 0,
      recoverySlowTimer: 0,

      coinsSpawned: 0,
      coinsCollected: 0,
      trainsSpawned: 0,
      trainsHit: 0,
      jumpingJacksTotal: 0,
      jumpingJacksCompleted: 0,
      squatsTotal: 0,
      squatsCompleted: 0,
      squatDepthCmSamples: [],
      deepSquatsCount: 0,
      lungesTotal: 0,
      lungesCompleted: 0,
      leftLungesCompleted: 0,
      rightLungesCompleted: 0,
      hurdlesTotal: 0,
      hurdlesCleared: 0,
      lateralMeters: 0,
      prevX: null,

      warnings: [],
      trains: [],
      coins: [],
      hurdles: [],
      squatGates: [],
      lungePad: null,
      jackBeat: null,
    };

    this._applyMatlessLayout();
    this._redrawLobbyPanel(performance.now());
  }

  _resetAndStart() {
    this._resetState();
    this._startFromLobby();
  }

  _startCountdown(durationSec = 3.0, speakCue = true) {
    this.state.screen = 'countdown';
    this.state.countdownTimer = durationSec;
    this.state.lastCountdownInt = Math.ceil(durationSec) + 1;
    const lvlSpec = getXrLevelSpec(this.state.level);
    this.state.bannerMsg = `LVL ${this.state.level} · ${lvlSpec.label.toUpperCase()}`;
    if (speakCue) {
      this.voice.speak('Get ready! 3, 2, 1, Go!');
    }
  }

  _startGameplay() {
    this.state.screen = 'playing';
    this.audioBank.startMusic();
    this._enterPhase(this.settings.startPhase || 'cardioWave');
  }

  _clearPhaseEntities() {
    const st = this.state;
    if (!st) return;
    if (this.pools.trains) this.pools.trains.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.coins) this.pools.coins.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.singleHurdles) this.pools.singleHurdles.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.fullHurdles) this.pools.fullHurdles.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.squatGates) this.pools.squatGates.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.warnBeacons) this.pools.warnBeacons.forEach((w) => (w.visible = false));
    if (this.pools.lungePad) this.pools.lungePad.group.visible = false;
    st.warnings = [];
    st.trains = [];
    st.coins = [];
    st.hurdles = [];
    st.squatGates = [];
    st.lungePad = null;
    st.jackBeat = null;
  }

  _skipOrAdvancePhase() {
    if (!this.state) return;
    if (this.state.screen === 'ended') {
      this._resetAndStart();
      return;
    }
    if (this.state.screen === 'level_prompt') {
      this._acceptNextLevel();
      return;
    }
    this.paused = false;
    if (this.state.screen !== 'playing') {
      this._startGameplay();
      return;
    }
    this._clearPhaseEntities();
    this._advanceNextPhase();
  }

  _enterPhase(phaseId) {
    const st = this.state;
    st.phaseId = phaseId;
    st.phaseTimer = 0;
    st.phaseRepIndex = 0;
    st.phaseRepTotal = this.settings.repsPerSet;
    st.waveSpawnTimer = 0.25;
    st.waveNextType = 'train';
    st.setSpawnTimer = 0.35;
    st.setSpawnedCount = 0;
    st.jackBeat = null;
    st.lungePad = null;
    this.pools.lungePad.group.visible = false;

    if (phaseId === 'cardioWave') {
      st.phaseDuration = 18;
      st.bannerMsg = 'CARDIO RAILS';
      this.voice.speak('Cardio rails! Dodge the trains!');
    } else if (phaseId === 'jumpingJacks') {
      st.bannerMsg = 'JUMPING JACKS';
      this.audioBank.playSfx('sfxSetClear', () => audioEngine.playSetBanner());
      this.voice.speak(`Jumping jacks! ${st.phaseRepTotal} reps!`);
      this._spawnJackBeat(0, 'A');
    } else if (phaseId === 'squatGates') {
      st.bannerMsg = 'SQUAT GATES';
      this.audioBank.playSfx('sfxSetClear', () => audioEngine.playSetBanner());
      this.voice.speak('Squat gates! Drop deep!');
    } else if (phaseId === 'turboLunges') {
      st.bannerMsg = 'TURBO LUNGES';
      this.audioBank.playSfx('sfxSetClear', () => audioEngine.playSetBanner());
      this.voice.speak('Turbo lunges! Step onto pad!');
      this._spawnNextLungePad(0);
    } else if (phaseId === 'stripedHurdles') {
      st.bannerMsg = 'STRIPED HURDLES';
      this.audioBank.playSfx('sfxSetClear', () => audioEngine.playSetBanner());
      this.voice.speak(this.settings.hurdleStyle === 'high_knee' ? 'Hurdles! High knees!' : 'Hurdles! Jump!');
    }
  }

  _advanceNextPhase() {
    const order = ['cardioWave', 'jumpingJacks', 'squatGates', 'turboLunges', 'stripedHurdles'];
    const st = this.state;
    st.phasesCompletedInLevel = (st.phasesCompletedInLevel || 0) + 1;
    if (st.phasesCompletedInLevel >= order.length) {
      this._completeCurrentLevel();
      return;
    }
    const idx = order.indexOf(st.phaseId);
    const nextIdx = (idx + 1) % order.length;
    this._enterPhase(order[nextIdx]);
  }

  _completeCurrentLevel() {
    if (!this.state) return;
    this._clearPhaseEntities();
    const st = this.state;
    st.completedLevel = st.level;
    st.screen = 'level_prompt';
    this.paused = false;
    this.settingsExpanded = false;
    this._hoveredHitId = null;

    this.audioBank.playTriumphFanfare();

    const lvlWord = LEVEL_WORDS[st.level - 1] || String(st.level);
    const nextLvl = Math.min(10, st.level + 1);
    const nextWord = LEVEL_WORDS[nextLvl - 1] || String(nextLvl);

    if (st.level >= 10) {
      st.bannerMsg = 'ALL 10 LEVELS COMPLETED!';
      this.voice.speak('Level ten completed! Amazing finish! Play another max speed round or finish?');
    } else {
      st.bannerMsg = `LEVEL ${st.level} COMPLETED!`;
      this.voice.speak(`Level ${lvlWord} completed! Would you like to go to level ${nextWord}?`);
    }

    this._lastLobbySignature = '';
    this._syncPanelVisibility();
    this._redrawLobbyPanel(performance.now());
  }

  _acceptNextLevel() {
    if (!this.state || this.state.screen !== 'level_prompt') return;
    const st = this.state;
    st.level = Math.min(10, st.level + 1);
    st.highestLevelReached = Math.max(st.highestLevelReached || 1, st.level);
    st.phasesCompletedInLevel = 0;

    const lvlSpec = getXrLevelSpec(st.level);
    const lvlWord = LEVEL_WORDS[st.level - 1] || String(st.level);
    st.bannerMsg = `LEVEL ${st.level} · ${lvlSpec.label.toUpperCase()}`;

    this.paused = false;
    this.settingsExpanded = false;
    this._hoveredHitId = null;
    this._lastLobbySignature = '';

    this.voice.speak(`Level ${lvlWord}! ${lvlSpec.label}. Speeding up!`);
    this._startCountdown(2.5, false);
    this._syncPanelVisibility();
  }

  _declineNextLevel() {
    if (!this.state) return;
    this._finishSession();
  }

  _resolveInputs(dt) {
    if (this.kbState.jumpTimer > 0) this.kbState.jumpTimer = Math.max(0, this.kbState.jumpTimer - dt);
    if (this.kbState.lungeTimer > 0) this.kbState.lungeTimer = Math.max(0, this.kbState.lungeTimer - dt);
    if (this.keysHeld.has('ArrowDown') || this.keysHeld.has('KeyS')) {
      this.kbState.squatHold = Math.min(0.55, this.kbState.squatHold + dt * 0.9);
    } else {
      this.kbState.squatHold = Math.max(0, this.kbState.squatHold - dt * 1.4);
    }

    const matW = this._getMatWidthM();
    const rawHead = this._getLocalHeadPosition();
    const safeHeadX = Number.isFinite(rawHead?.x) ? rawHead.x : 0;
    const safeHeadY = Number.isFinite(rawHead?.y) ? rawHead.y : this.standingHeadY;
    const safeHeadZ = Number.isFinite(rawHead?.z) ? rawHead.z : 0;

    const phoneConnected = trackerLink.isConnected();
    const phoneLive = trackerLink.isPoseLive(1500);
    if (phoneConnected || phoneLive) {
      this._phoneEverConnected = true;
    }

    if (this._phoneEverConnected && this.state && (this.state.screen === 'playing' || this.state.screen === 'countdown')) {
      if (!phoneLive && !this._phoneFallbackAnnounced) {
        this._phoneFallbackAnnounced = true;
        this._phoneWasLive = false;
        this.voice.speak('Phone tracker paused. Using headset tracking.');
      } else if (phoneLive && this._phoneFallbackAnnounced) {
        this._phoneFallbackAnnounced = false;
        this._phoneWasLive = true;
        this.voice.speak('Phone foot tracking restored.');
      }
    }

    const kbUsed = performance.now() - this.kbState.lastActiveAt < 2500;

    if (phoneLive && !kbUsed) {
      this._phoneWasLive = true;
      const p = trackerLink.getLatestPose();
      const lx = Number.isFinite(p?.l?.[0]) ? p.l[0] : 0.42;
      const ly = Number.isFinite(p?.l?.[1]) ? p.l[1] : 0.9;
      const rx = Number.isFinite(p?.r?.[0]) ? p.r[0] : 0.58;
      const ry = Number.isFinite(p?.r?.[1]) ? p.r[1] : 0.9;
      const headDropM = Math.max(0, Math.min(1.5, this.standingHeadY - safeHeadY));
      const headJumpM = Math.max(0, Math.min(1.2, safeHeadY - this.standingHeadY));

      return {
        phoneLive: true,
        phoneFallback: false,
        l: [lx, ly],
        r: [rx, ry],
        leftX_m: (lx - 0.5) * matW,
        leftZ_m: -(1 - ly) * MAT_DEPTH_M,
        rightX_m: (rx - 0.5) * matW,
        rightZ_m: -(1 - ry) * MAT_DEPTH_M,
        bodyX_m: ((lx + rx) * 0.5 - 0.5) * matW,
        headDropM,
        headJumpM,
        lKneeLift: Number.isFinite(p?.lKneeLift) ? p.lKneeLift : 0,
        rKneeLift: Number.isFinite(p?.rKneeLift) ? p.rKneeLift : 0,
        jumpLift: Number.isFinite(p?.jumpLift) ? p.jumpLift : 0,
        headZ_m: safeHeadZ,
        armsUp: this._areXrHandsOrControllersRaisedOverhead(this.camera.position.y),
      };
    }

    const previewOffsetX = this.sessionMode === 'preview' ? this._getLaneX(this.kbState.lane) : safeHeadX;
    const clampedBodyX = Math.max(-matW / 2, Math.min(matW / 2, previewOffsetX));
    const normX = clampedBodyX / matW + 0.5;
    const strideZ = this.kbState.lungeTimer > 0 ? -0.58 : safeHeadZ;

    const effectiveDropM =
      this.sessionMode === 'preview'
        ? this.kbState.squatHold
        : Math.max(0, Math.min(1.5, this.standingHeadY - safeHeadY));
    const effectiveJumpM =
      this.sessionMode === 'preview'
        ? this.kbState.jumpTimer > 0
          ? 0.16
          : 0
        : Math.max(0, Math.min(1.2, safeHeadY - this.standingHeadY));

    return {
      phoneLive: false,
      phoneFallback: Boolean(this._phoneFallbackAnnounced),
      l: [Math.max(0.05, normX - 0.08), this.keysHeld.has('KeyX') ? 0.5 : 0.92],
      r: [Math.min(0.95, normX + 0.08), this.keysHeld.has('KeyX') ? 0.5 : 0.92],
      leftX_m: clampedBodyX - 0.12,
      leftZ_m: this.kbState.lungeTimer > 0 && this.kbState.lungeFoot === 'left' ? -0.58 : 0,
      rightX_m: clampedBodyX + 0.12,
      rightZ_m: this.kbState.lungeTimer > 0 && this.kbState.lungeFoot === 'right' ? -0.58 : 0,
      bodyX_m: clampedBodyX,
      headDropM: effectiveDropM,
      headJumpM: effectiveJumpM,
      lKneeLift: effectiveJumpM > 0.1 ? 0.15 : 0,
      rKneeLift: effectiveJumpM > 0.1 ? 0.15 : 0,
      jumpLift: effectiveJumpM > 0.1 ? 0.15 : 0,
      headZ_m: strideZ,
      armsUp: this._areXrHandsOrControllersRaisedOverhead(this.camera.position.y),
    };
  }

  _pollXrGamepads() {
    if (!this.xrSession || !this.xrSession.inputSources || !this.state) return;
    const panelVisible = Boolean(this.lobbyPanel && this.lobbyPanel.mesh.visible);
    for (const src of this.xrSession.inputSources) {
      const gp = src.gamepad;
      if (!gp) continue;
      const handed = src.handedness || 'none';
      const prev = this._gamepadPrevButtons.get(handed) || [];
      const btns = gp.buttons || [];
      const justPressed = (idx) => Boolean(btns[idx]?.pressed && !prev[idx]);

      if (this.state.screen === 'playing') {
        if (justPressed(5)) {
          this.paused = !this.paused;
          this._lastLobbySignature = '';
        } else if (justPressed(3)) {
          this.recenterWorldToPlayer(true, true);
        }
      } else if (this.state.screen === 'level_prompt') {
        if (justPressed(4)) {
          this._acceptNextLevel();
        } else if (justPressed(5)) {
          this._declineNextLevel();
        } else if (justPressed(3)) {
          this.recenterWorldToPlayer(true, true);
        }
      } else if (justPressed(3)) {
        this.recenterWorldToPlayer(true, true);
      }

      if (panelVisible && gp.axes && gp.axes.length >= 3) {
        const axisX = gp.axes[2] || 0;
        if (Math.abs(axisX) > 0.28) {
          this._applySoloNudge(0, 0, -axisX * 0.022);
        }
      }

      this._gamepadPrevButtons.set(
        handed,
        btns.map((b) => Boolean(b?.pressed))
      );
    }
  }

  _laneFromMetersX(xm) {
    const laneW = this._getLaneWidthM();
    if (xm < -laneW * 0.5) return 0;
    if (xm > laneW * 0.5) return 2;
    return 1;
  }

  _spawnTrainWarn(lane) {
    const vIdx = this._nextTrainVariantIdx % TRAIN_SPECS.length;
    this._nextTrainVariantIdx += 1;
    this.state.warnings.push({ lane, timer: 0.52, variantIndex: vIdx, isJackTrain: false });
    this.pools.warnBeacons[lane].visible = true;
  }

  _spawnCoin(lane, z, y = 0.35) {
    const slot = this._acquirePoolSlot(this.pools.coins);
    if (!slot || !this.state) return false;
    this.state.coinsSpawned += 1;
    slot.mesh.position.set(this._getLaneX(lane), y, z);
    this.state.coins.push({ slot, lane, z, baseY: y, collected: false });
    return true;
  }

  _spawnCoinRibbon(lane, startZ, count, spacing = 0.65, y = 0.35) {
    for (let i = 0; i < count; i++) {
      this._spawnCoin(lane, startZ - i * spacing, y);
    }
  }

  _spawnCardioWaveTrainRow() {
    const trainLane = Math.floor(Math.random() * 3);
    const safeCandidates = [0, 1, 2].filter((l) => l !== trainLane);
    const firstSafe = safeCandidates[Math.floor(Math.random() * safeCandidates.length)];
    const otherSafe = safeCandidates.find((l) => l !== firstSafe) ?? firstSafe;

    this._spawnTrainWarn(trainLane);

    // Rich multi-track coin ribbons: first safe lane + zig-zag across into the second safe lane
    this._spawnCoinRibbon(firstSafe, -RUNWAY_LEN_M + 0.55, 5, 0.62, 0.35);
    this._spawnCoinRibbon(otherSafe, -RUNWAY_LEN_M - 0.85, 4, 0.62, 0.35);

    if (Math.random() < 0.4) {
      this.audioBank.playSfx('sfxTrainHorn', null);
    }
  }

  _spawnJackBeat(repIndex, beat) {
    this.state.jackBeat = { repIndex, beat, z: -RUNWAY_LEN_M, cleared: false };

    if (beat === 'A') {
      // Legs wide in both outside tracks [0, 2]: spawn a single-lane hurdle in the middle lane (1) instead of a train
      const hSlot = this._acquirePoolSlot(this.pools.singleHurdles);
      if (hSlot) {
        this.state.hurdlesTotal += 1;
        hSlot.mesh.position.set(this._getLaneX(1), 0.002, -RUNWAY_LEN_M);
        this.state.hurdles.push({
          slot: hSlot,
          lane: 1,
          z: -RUNWAY_LEN_M,
          resolved: false,
          isJackHurdle: true,
        });
      }
      // Coins along both outside tracks
      this._spawnCoinRibbon(0, -RUNWAY_LEN_M + 0.85, 3, 0.58, 0.35);
      this._spawnCoinRibbon(2, -RUNWAY_LEN_M + 0.85, 3, 0.58, 0.35);
    } else {
      // Feet together in center track [1]: two trains pass on left and right tracks [0, 2]
      [0, 2].forEach((ln) => {
        const vIdx = this._nextTrainVariantIdx % TRAIN_SPECS.length;
        this._nextTrainVariantIdx += 1;
        const slot =
          this._acquirePoolSlot(this.pools.trains.filter((t) => !t.inUse && t.variantIndex === vIdx)) ||
          this._acquirePoolSlot(this.pools.trains);
        if (slot) {
          this.state.trainsSpawned += 1;
          slot.mesh.position.set(this._getLaneX(ln), 0.002, -RUNWAY_LEN_M);
          this.state.trains.push({ slot, lane: ln, z: -RUNWAY_LEN_M, resolved: false, isJackTrain: true });
        }
      });
      // Rich coin trail down the center track
      this._spawnCoinRibbon(1, -RUNWAY_LEN_M + 0.9, 4, 0.58, 0.35);
    }

    this.voice.speak(beat === 'A' ? 'Straddle wide!' : 'Feet together!');
  }

  _spawnNextLungePad(repIndex) {
    const spec = LUNGE_SEQUENCE[repIndex % LUNGE_SEQUENCE.length];
    this.state.lungesTotal += 1;
    this.state.lungePad = { spec, repIndex, timer: 0, maxTime: 4.5, phase: 'active', returnTimer: 0 };

    const padUi = this.pools.lungePad;
    padUi.group.visible = true;
    padUi.group.position.set(this._getLaneX(spec.lane), 0.005, -0.58);
    padUi.torusMat.color.setHex(spec.hex);
    if (padUi.mats && padUi.mats.length > 0) {
      padUi.mats.forEach((m) => {
        if (m.emissive && !m.emissiveMap) {
          m.emissive.setHex(spec.hex);
          m.emissiveIntensity = 0.22;
        }
      });
    }
    this._updateLungeLabel(spec.label, spec.css);
    this.voice.speak(spec.cue);
  }

  _updateLungeLabel(text, cssColor) {
    const p = this.pools.lungePad;
    if (p.lastLabelText === text) return;
    p.lastLabelText = text;
    const ctx = p.labelCanvas.getContext('2d');
    ctx.clearRect(0, 0, 512, 128);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.86)';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = cssColor;
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, 504, 120);
    ctx.fillStyle = cssColor;
    ctx.font = '700 54px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 64);
    p.labelTex.needsUpdate = true;
  }

  _addScore(pts, x, y, z, hex) {
    const gained = Math.round(pts * this.state.combo);
    this.state.score += gained;
    this.state.combo = Math.min(8, this.state.combo + 1);
    if (this.state.combo > this.state.bestCombo) this.state.bestCombo = this.state.combo;
    this._spawnBurst3D(x, y, z, hex, 12);
  }

  _handleBump(x, z) {
    this.state.combo = 1;
    this.state.recoverySlowTimer = 1.4;
    this._spawnBurst3D(x, 0.3, z, 0xff3131, 14);
    this.audioBank.playSfx('sfxBump', () => audioEngine.playBump());
  }

  _frameLoop(nowMs, frame) {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000));
    this._lastFrameMs = nowMs;

    try {
      // Auto-anchor runway straight ahead on local-floor once WebXR viewer pose settles
      if (this._pendingAutoAnchor && this.renderer && this.renderer.xr.isPresenting) {
        if (this._autoAnchorFramesLeft > 0) {
          this._autoAnchorFramesLeft -= 1;
        } else {
          const refSpace = this.renderer.xr.getReferenceSpace();
          const viewerPose = frame && refSpace ? frame.getViewerPose(refSpace) : null;
          if (viewerPose) {
            this.recenterWorldToPlayer(false, true, frame);
            const headY = viewerPose.transform.position.y;
            if (headY > 0.8 && headY < 2.2 && !this.matlessCalib.calibrated) {
              this.standingHeadY = headY;
            }
            this._pendingAutoAnchor = false;
          } else {
            const xrCam = this.renderer.xr.getCamera();
            if (xrCam) {
              xrCam.updateMatrixWorld(true);
              xrCam.getWorldPosition(this._vecA);
              if (this._vecA.lengthSq() > 0.0001) {
                this.recenterWorldToPlayer(false, true, null);
                if (this._vecA.y > 0.8 && this._vecA.y < 2.2 && !this.matlessCalib.calibrated) {
                  this.standingHeadY = this._vecA.y;
                }
                this._pendingAutoAnchor = false;
              }
            }
          }
        }
      }

      const input = this._resolveInputs(dt);
      this._pollXrGamepads();

      this.leftFootRing.position.set(input.leftX_m, 0.015, input.leftZ_m);
      this.rightFootRing.position.set(input.rightX_m, 0.015, input.rightZ_m);

      for (const p of this.pools.particles) {
        if (!p.active) continue;
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          p.mesh.visible = false;
        } else {
          p.mesh.position.x += p.vx * dt;
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt;
          p.vy -= 2.4 * dt;
          p.mat.opacity = p.life / p.maxLife;
        }
      }

      if (!this.paused && this.state) {
        this._updateState(dt, input, nowMs);
      }

      if (trackerLink.isConnected() && nowMs - this._lastStatsMs >= 500 && this.state) {
        this._lastStatsMs = nowMs;
        const mins = Math.floor(this.state.elapsedSec / 60);
        const secs = Math.floor(this.state.elapsedSec % 60);
        trackerLink.sendStats({
          score: this.state.score,
          level: this.state.level,
          phase: `LV ${this.state.level} · ${this.state.bannerMsg}`,
          rep: `SET ${Math.min(this.state.phasesCompletedInLevel + 1, 5)}/5`,
          timer: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
          playing: this.state.screen === 'playing',
          paused: this.paused,
        });
      }

      this._syncPanelVisibility();
      this._updateXrRayHover(dt);
      this._redrawLobbyPanel(nowMs);
      this._redrawHud(input);
    } catch (err) {
      if (nowMs - this._lastFrameErrorAt > 2000) {
        this._lastFrameErrorAt = nowMs;
        console.error('[CardioDashXR] Frame error caught (WebXR session preserved):', err);
      }
    }

    try {
      this.renderer.render(this.scene, this.camera);
    } catch (renderErr) {
      if (nowMs - this._lastFrameErrorAt > 2000) {
        this._lastFrameErrorAt = nowMs;
        console.error('[CardioDashXR] Render error caught (WebXR session preserved):', renderErr);
      }
    }
  }

  _syncPanelVisibility() {
    if (!this.state || !this.lobbyPanel || !this.hudBoard) return;
    const isActivePlay = !this.paused && (this.state.screen === 'playing' || this.state.screen === 'countdown');
    const isLobbyActive =
      this.state.screen === 'ready' ||
      this.state.screen === 'level_prompt' ||
      this.state.screen === 'ended' ||
      this.paused;
    this.lobbyPanel.mesh.visible = isLobbyActive;
    this.hudBoard.mesh.visible = this.state.screen === 'countdown' || this.state.screen === 'playing';
    if (this.state.screen === 'ended' && this.summaryBoard) {
      this.lobbyPanel.mesh.position.set(0, 0.72, -1.55);
      this.summaryBoard.mesh.position.set(0, 1.62, -2.05);
    } else {
      this.lobbyPanel.mesh.position.set(0, 1.28, -1.55);
    }

    const startBtn = this.root.querySelector('#xrStartOverlayBtn');
    const panelBtn = this.root.querySelector('#xrOverlayPanelBtn');
    const exitBtn = this.root.querySelector('#xrExitSessionBtn');
    if (exitBtn) {
      // Hide DOM overlay Exit button during active gameplay so squatting never accidentally targets it
      exitBtn.hidden = isActivePlay;
    }
    if (startBtn && panelBtn) {
      if (this.state.screen === 'level_prompt') {
        startBtn.textContent = 'Yes · Next Lv';
        panelBtn.textContent = 'No · Finish';
      } else if (this.state.screen === 'ended') {
        startBtn.textContent = 'Play Again';
        panelBtn.textContent = this.lobbyView === 'qr' ? 'Mirror' : 'QR';
      } else if (this.state.screen === 'playing' || this.state.screen === 'countdown') {
        startBtn.textContent = this.paused ? 'Resume' : 'Pause';
        panelBtn.textContent = this.paused ? 'Mirror' : 'Menu';
      } else {
        startBtn.textContent = 'Start';
        panelBtn.textContent = this.lobbyView === 'qr' ? 'Mirror' : 'QR';
      }
    }
  }

  _redrawLobbyPanel(nowMs) {
    if (!this.lobbyPanel || !this.lobbyPanel.mesh.visible || !this.state) return;

    const snap = trackerLink.getStatusSnapshot();
    const isMirrorLive = this.lobbyView === 'mirror' && !this.settingsExpanded && this.state.screen !== 'level_prompt';
    if (isMirrorLive && nowMs - this._lastMirrorRedrawMs > 45) {
      this._lastMirrorRedrawMs = nowMs;
      this._lastLobbySignature = '';
    }

    const sig = `${this.state.screen}|${this.state.level}|${this.state.completedLevel}|${this.state.score}|${this.paused}|${this.lobbyView}|${this.settingsExpanded}|${this.assetsLoading}|${snap.roomCode}|${snap.connected}|${snap.rttMs}|${this._hoveredHitId}|${this.matlessCalib.widthFt}|${Math.round((this.matlessCalib.yawTrimRad || 0) * 100)}|${this.settings.speedMultiplier}|${this.settings.hurdleStyle}`;
    if (sig === this._lastLobbySignature) return;
    this._lastLobbySignature = sig;

    const { canvas: c, ctx, tex } = this.lobbyPanel;
    const W = c.width;
    const H = c.height;
    const hitboxes = [];
    const drawBtn = (id, x, y, w, h, label, { bg = '#0b1222', border = '#00f5ff', textColor = '#f5f8ff', font = '700 28px Outfit, sans-serif' } = {}) => {
      const hovered = this._hoveredHitId === id;
      ctx.fillStyle = hovered ? border : bg;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = hovered ? '#ffffff' : border;
      ctx.lineWidth = hovered ? 5 : 3;
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = hovered ? '#000000' : textColor;
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + w / 2, y + h / 2, w - 16);
      hitboxes.push({ id, x, y, w, h });
    };

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(4, 8, 18, 0.94)';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = this.state.screen === 'level_prompt' ? '#ffd500' : '#00f5ff';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    // Header strip
    ctx.fillStyle = this.state.screen === 'level_prompt' ? '#ffd500' : '#00f5ff';
    ctx.font = '700 34px Outfit, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      this.state.screen === 'level_prompt'
        ? `LEVEL ${this.state.completedLevel} COMPLETED!`
        : this.paused
          ? `PAUSED · LVL ${this.state.level} NEON CARDIO DASH`
          : 'NEON CARDIO DASH · XR',
      36,
      54
    );

    if (this.assetsLoading) {
      ctx.fillStyle = '#a8b4c8';
      ctx.font = '600 22px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText('Loading 3D assets...', W - 266, 54);
    }

    // Place Exit high in the top-right header (out of downward squat gaze)
    if (this.state.screen !== 'level_prompt') {
      drawBtn('exit', W - 244, 22, 132, 62, 'Exit', {
        bg: '#210a0d',
        border: '#ff3131',
        textColor: '#ff3131',
        font: '700 26px Outfit, sans-serif',
      });
      drawBtn('toggleSettings', W - 96, 22, 68, 62, '⚙', {
        bg: this.settingsExpanded ? '#00f5ff' : '#0b1222',
        border: '#00f5ff',
        textColor: this.settingsExpanded ? '#000000' : '#00f5ff',
        font: '700 34px Outfit, sans-serif',
      });
    } else {
      drawBtn('exit', W - 180, 22, 144, 62, 'Exit', {
        bg: '#210a0d',
        border: '#ff3131',
        textColor: '#ff3131',
        font: '700 26px Outfit, sans-serif',
      });
    }

    if (this.state.screen === 'level_prompt') {
      const currLvl = this.state.completedLevel || this.state.level;
      const nextLvl = Math.min(10, currLvl + 1);
      const currSpec = getXrLevelSpec(currLvl);
      const nextSpec = getXrLevelSpec(nextLvl);

      ctx.fillStyle = '#39ff14';
      ctx.font = '700 54px Outfit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        currLvl >= 10
          ? 'ALL 10 LEVELS CONQUERED!'
          : `LEVEL ${currLvl} · ${currSpec.label.toUpperCase()} CLEAR!`,
        W / 2,
        164
      );

      ctx.fillStyle = '#f5f8ff';
      ctx.font = '700 36px Outfit, sans-serif';
      ctx.fillText(
        currLvl >= 10
          ? 'Play another Max Speed level or finish your session?'
          : `Go to Level ${nextLvl} (${nextSpec.label} · ${nextSpec.speedMult.toFixed(2)}x speed)?`,
        W / 2,
        244
      );

      ctx.fillStyle = '#00f5ff';
      ctx.font = '600 28px "JetBrains Mono", monospace';
      ctx.fillText(
        `SCORE ${this.state.score.toLocaleString()}   ·   BEST COMBO x${this.state.bestCombo}`,
        W / 2,
        314
      );

      drawBtn('nextLevelYes', 88, 386, 466, 134, currLvl >= 10 ? 'YES · PLAY AGAIN' : `YES · LEVEL ${nextLvl}`, {
        bg: '#0c2c16',
        border: '#39ff14',
        textColor: '#39ff14',
        font: '700 40px Outfit, sans-serif',
      });

      drawBtn('nextLevelNo', 598, 386, 466, 134, 'NO · FINISH SESSION', {
        bg: '#2b0d14',
        border: '#ff3131',
        textColor: '#ff5252',
        font: '700 38px Outfit, sans-serif',
      });

      drawBtn('yaw-', 120, H - 118, 260, 78, '↺ Track Left', {
        bg: '#091826',
        border: '#00f5ff',
        textColor: '#00f5ff',
        font: '700 28px Outfit, sans-serif',
      });
      drawBtn('recenter', 426, H - 118, 300, 78, 'Recenter', {
        bg: '#1c1606',
        border: '#ffd500',
        textColor: '#ffd500',
        font: '700 28px Outfit, sans-serif',
      });
      drawBtn('yaw+', 772, H - 118, 260, 78, 'Track Right ↻', {
        bg: '#091826',
        border: '#00f5ff',
        textColor: '#00f5ff',
        font: '700 28px Outfit, sans-serif',
      });

      this.lobbyPanel.hitboxes = hitboxes;
      tex.needsUpdate = true;
      return;
    }

    // Center Area
    if (this.settingsExpanded) {
      ctx.fillStyle = '#ffd500';
      ctx.font = '700 28px Outfit, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('OPTIONAL RUNWAY & SPEED SETTINGS', 40, 140);

      ctx.fillStyle = '#f5f8ff';
      ctx.font = '600 26px "JetBrains Mono", monospace';
      ctx.fillText(`Lane Width: ${this.matlessCalib.widthFt.toFixed(2)} ft`, 40, 224);
      drawBtn('width-', 480, 194, 90, 58, '−', { border: '#00f5ff' });
      drawBtn('width+', 590, 194, 90, 58, '+', { border: '#00f5ff' });

      ctx.fillStyle = '#f5f8ff';
      ctx.textAlign = 'left';
      ctx.fillText(`Speed: ${this.settings.speedMultiplier.toFixed(1)}x`, 40, 306);
      drawBtn('speed-', 480, 276, 90, 58, '−', { border: '#00f5ff' });
      drawBtn('speed+', 590, 276, 90, 58, '+', { border: '#00f5ff' });

      ctx.fillStyle = '#f5f8ff';
      ctx.textAlign = 'left';
      ctx.fillText('Hurdle Mode:', 40, 388);
      drawBtn(
        'hurdleToggle',
        480,
        358,
        240,
        58,
        this.settings.hurdleStyle === 'high_knee' ? 'High-Knee' : 'Jump',
        { border: '#39ff14', textColor: '#39ff14' }
      );

      ctx.fillStyle = '#f5f8ff';
      ctx.textAlign = 'left';
      ctx.fillText('Floor Nudge:', 40, 474);
      drawBtn('nudgeX-', 340, 444, 96, 58, '← X', { border: '#a8b4c8' });
      drawBtn('nudgeX+', 450, 444, 96, 58, 'X →', { border: '#a8b4c8' });
      drawBtn('nudgeZ-', 560, 444, 96, 58, '↑ Z', { border: '#a8b4c8' });
      drawBtn('nudgeZ+', 670, 444, 96, 58, 'Z ↓', { border: '#a8b4c8' });
      drawBtn('nudgeReset', 784, 444, 150, 58, 'Reset', { border: '#ff3131', textColor: '#ff3131' });
    } else if (this.lobbyView === 'mirror') {
      // Live Phone Camera Mirror View + Snap Pose Calib
      ctx.save();
      ctx.translate(48, 124);
      const mw = 640;
      const mh = 374;
      drawMirrorSkeletonOnCanvas(ctx, mw, mh, trackerLink.getLatestPose(), { showCameraBg: false });
      ctx.strokeStyle = snap.connected ? '#39ff14' : '#76849b';
      ctx.lineWidth = 4;
      ctx.strokeRect(0, 0, mw, mh);
      ctx.restore();

      ctx.fillStyle = snap.connected ? '#39ff14' : '#ffd500';
      ctx.font = '700 28px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(snap.connected ? 'PHONE MIRROR LIVE' : 'NO PHONE PAIRED', 726, 168);

      ctx.fillStyle = '#a8b4c8';
      ctx.font = '500 22px Plus Jakarta Sans, sans-serif';
      ctx.fillText(
        snap.connected ? `Ping: ${snap.rttMs ?? '--'} ms · Code ${snap.roomCode}` : 'Switch to QR view to pair phone,',
        726,
        220,
        390
      );
      ctx.fillText(
        snap.connected ? 'Verify ankles inside green line' : 'or tap Start Game for solo play.',
        726,
        256,
        390
      );

      drawBtn('snapCalib', 726, 320, 360, 74, 'Snap Pose Calib', {
        bg: '#0d2219',
        border: '#39ff14',
        textColor: '#39ff14',
      });
    } else {
      // QR Pairing View
      const qrBoxSize = 310;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(52, 146, qrBoxSize, qrBoxSize);
      if (this._qrRenderedCode) {
        ctx.drawImage(this._qrOffscreenCanvas, 62, 156, qrBoxSize - 20, qrBoxSize - 20);
      }

      ctx.fillStyle = '#a8b4c8';
      ctx.font = '700 24px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText('SCAN QR ON TRIPOD PHONE', 406, 180);

      ctx.fillStyle = '#00f5ff';
      ctx.font = '700 76px "JetBrains Mono", monospace';
      ctx.fillText(snap.roomCode || '----', 406, 266);

      ctx.fillStyle = '#ffd500';
      ctx.font = '600 26px "JetBrains Mono", monospace';
      ctx.fillText(`Room: ${snap.peerId || 'weheal-....'}`, 406, 336);

      ctx.fillStyle = snap.connected ? '#39ff14' : '#f5f8ff';
      ctx.font = '600 24px Plus Jakarta Sans, sans-serif';
      ctx.fillText(
        snap.connected
          ? `Phone Connected (${snap.rttMs ?? '--'} ms) — Switch to Mirror to check framing`
          : 'Optional · Solo headset play works immediately without a phone.',
        406,
        406,
        700
      );
    }

    // Track straightening nudge bar above bottom action buttons
    const yawDeg = Math.round(((this.matlessCalib.yawTrimRad || 0) * 180) / Math.PI);
    drawBtn('yaw-', 36, H - 206, 224, 64, '↺ Track Left', {
      bg: '#091826',
      border: '#00f5ff',
      textColor: '#00f5ff',
      font: '700 24px Outfit, sans-serif',
    });
    ctx.fillStyle = '#a8b4c8';
    ctx.font = '600 22px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`TRACK ALIGNMENT ${yawDeg >= 0 ? `+${yawDeg}` : yawDeg}° (or Left/Right Stick)`, W / 2, H - 174);
    drawBtn('yaw+', W - 260, H - 206, 224, 64, 'Track Right ↻', {
      bg: '#091826',
      border: '#00f5ff',
      textColor: '#00f5ff',
      font: '700 24px Outfit, sans-serif',
    });

    // Main Compact 3-Button Bottom Row (Exit is safely in top header bar)
    const startLabel =
      this.state.screen === 'ended'
        ? 'Play Again'
        : this.paused
          ? 'Resume'
          : 'Start Game';
    const mirrorLabel = this.lobbyView === 'qr' ? 'Phone Mirror' : 'Phone QR';

    drawBtn('start', 36, H - 122, 340, 84, startLabel, {
      bg: '#39ff14',
      border: '#39ff14',
      textColor: '#000000',
      font: '700 32px Outfit, sans-serif',
    });
    drawBtn('toggleMirror', 406, H - 122, 340, 84, mirrorLabel, {
      bg: '#091826',
      border: '#00f5ff',
      textColor: '#00f5ff',
      font: '700 30px Outfit, sans-serif',
    });
    drawBtn('recenter', 776, H - 122, 340, 84, 'Recenter', {
      bg: '#1c1606',
      border: '#ffd500',
      textColor: '#ffd500',
      font: '700 30px Outfit, sans-serif',
    });

    this.lobbyPanel.hitboxes = hitboxes;
    tex.needsUpdate = true;
  }

  _updateState(dt, input, nowMs) {
    const st = this.state;

    if (st.screen === 'countdown') {
      st.countdownTimer -= dt;
      const c = Math.ceil(st.countdownTimer);
      if (c < st.lastCountdownInt && c >= 1) {
        st.lastCountdownInt = c;
        st.bannerMsg = `STARTING IN ${c}...`;
        audioEngine.playCountdown(false);
      }
      if (st.countdownTimer <= 0) {
        audioEngine.playCountdown(true);
        this._startGameplay();
      }
      return;
    }

    if (st.screen !== 'playing') return;

    st.elapsedSec = (st.elapsedSec || 0) + dt;
    if (st.recoverySlowTimer > 0) st.recoverySlowTimer = Math.max(0, st.recoverySlowTimer - dt);

    if (st.prevX !== null) {
      const dx = Math.abs(input.bodyX_m - st.prevX);
      if (dx > 0.008 && dx < 0.7) st.lateralMeters += dx;
    }
    st.prevX = input.bodyX_m;

    const lvlSpec = getXrLevelSpec(st.level);
    const pace = this.settings.speedMultiplier * lvlSpec.speedMult * (st.recoverySlowTimer > 0 ? 0.62 : 1);
    const trackSpeedM = 2.4 * pace;
    const trainSpeedM = 4.6 * pace;
    const hurdleSpeedM = 2.8 * pace;
    const coinSpeedM = 2.8 * pace;

    if (this.textures.trackCyan) this.textures.trackCyan.offset.y += (trackSpeedM * dt) / 0.69;
    if (this.textures.trackMagenta) this.textures.trackMagenta.offset.y += (trackSpeedM * dt) / 0.69;

    for (let i = st.warnings.length - 1; i >= 0; i--) {
      const w = st.warnings[i];
      w.timer -= dt;
      this.pools.warnBeacons[w.lane].rotation.y += dt * 8;
      if (w.timer <= 0) {
        this.pools.warnBeacons[w.lane].visible = false;
        const slot = this._acquirePoolSlot(this.pools.trains.filter((t) => !t.inUse && t.variantIndex === w.variantIndex)) ||
                     this._acquirePoolSlot(this.pools.trains);
        if (slot) {
          st.trainsSpawned += 1;
          slot.mesh.position.set(this._getLaneX(w.lane), 0.002, -RUNWAY_LEN_M);
          st.trains.push({ slot, lane: w.lane, z: -RUNWAY_LEN_M, resolved: false, isJackTrain: false });
        }
        st.warnings.splice(i, 1);
      }
    }

    const leftLane = this._laneFromMetersX(input.leftX_m);
    const rightLane = this._laneFromMetersX(input.rightX_m);
    const playerJumping = input.headJumpM >= 0.12 || input.jumpLift >= 0.11;

    for (let i = st.coins.length - 1; i >= 0; i--) {
      const c = st.coins[i];
      c.z += coinSpeedM * dt;
      c.slot.mesh.position.z = c.z;
      c.slot.mesh.position.y = (c.baseY ?? 0.35) + Math.sin(nowMs * 0.005 + i) * 0.05;
      c.slot.mesh.rotation.y += dt * 3.8;

      if (!c.collected && c.z >= -0.45 && c.z <= 0.35 && (leftLane === c.lane || rightLane === c.lane)) {
        c.collected = true;
        st.coinsCollected += 1;
        this._addScore(25, this._getLaneX(c.lane), (c.baseY ?? 0.35) + 0.08, 0, 0xffd500);
        this.audioBank.playSfx('sfxCoin', () => audioEngine.playCoin(st.combo - 1));
      }

      if (c.collected || c.z > 0.9) {
        this._releasePoolSlot(c.slot);
        st.coins.splice(i, 1);
      }
    }

    for (let i = st.trains.length - 1; i >= 0; i--) {
      const t = st.trains[i];
      t.z += (t.isJackTrain ? 3.4 * pace : trainSpeedM) * dt;
      t.slot.mesh.position.z = t.z;

      const front = t.z + 0.825;
      const back = t.z - 0.825;
      if (!t.resolved && front >= -0.2 && back <= 0.2 && !playerJumping) {
        if (leftLane === t.lane || rightLane === t.lane) {
          t.resolved = true;
          st.trainsHit += 1;
          this._handleBump(this._getLaneX(t.lane), 0);
        }
      }

      if (back > 1.2) {
        this._releasePoolSlot(t.slot);
        st.trains.splice(i, 1);
      }
    }

    const isHighKnee = this.settings.hurdleStyle === 'high_knee';
    for (let i = st.hurdles.length - 1; i >= 0; i--) {
      const h = st.hurdles[i];
      h.z += (h.isJackHurdle ? 3.4 * pace : hurdleSpeedM) * dt;
      h.slot.mesh.position.z = h.z;

      const isSingle = typeof h.lane === 'number';
      const inLane = !isSingle || leftLane === h.lane || rightLane === h.lane;
      const cleared = isHighKnee
        ? input.phoneLive
          ? Math.max(input.lKneeLift, input.rKneeLift) >= 0.10
          : input.headJumpM >= 0.10
        : input.headJumpM >= 0.12 || input.jumpLift >= 0.11;

      if (!h.resolved && h.z >= -0.45 && h.z <= 0.22 && inLane && cleared) {
        h.resolved = true;
        st.hurdlesCleared += 1;
        if (st.phaseId === 'stripedHurdles') st.phaseRepIndex += 1;
        this._addScore(100, isSingle ? this._getLaneX(h.lane) : 0, 0.35, 0, 0x39ff14);
        this.audioBank.playSfx('sfxJump', () => audioEngine.playCoin(3));
      }

      if (!h.resolved && h.z > 0.25) {
        h.resolved = true;
        if (st.phaseId === 'stripedHurdles') st.phaseRepIndex += 1;
        if (inLane) {
          this._handleBump(isSingle ? this._getLaneX(h.lane) : 0, 0);
        } else if (h.isJackHurdle) {
          st.hurdlesCleared += 1;
        }
      }

      if (h.z > 1.2) {
        this._releasePoolSlot(h.slot);
        st.hurdles.splice(i, 1);
      }
    }

    this._updateActivePhase(dt, pace, hurdleSpeedM, input);
  }

  _updateActivePhase(dt, pace, hurdleSpeedM, input) {
    const st = this.state;
    st.phaseTimer += dt;

    const showDepthBars = st.phaseId === 'squatGates' || input.headDropM > 0.10;
    const depthRatio = Math.min(1, input.headDropM / 0.50);
    const depthHex = input.headDropM >= 0.45 ? 0xffd500 : input.headDropM >= 0.28 ? 0x00f5ff : 0x39ff14;
    this.pools.depthBars.forEach((b) => {
      b.frame.visible = showDepthBars;
      b.fill.visible = showDepthBars;
      b.fill.scale.y = Math.max(0.03, depthRatio * 1.38);
      b.fillMat.color.setHex(depthHex);
    });

    if (st.phaseId === 'cardioWave') {
      st.waveSpawnTimer -= dt;
      if (st.waveSpawnTimer <= 0 && st.phaseTimer < st.phaseDuration - 2.0) {
        if (st.waveNextType === 'hurdle') {
          const activeLane = this._laneFromMetersX(input.bodyX_m);
          const hLane = Math.random() < 0.65 ? activeLane : Math.floor(Math.random() * 3);
          const slot = this._acquirePoolSlot(this.pools.singleHurdles);
          if (slot) {
            st.hurdlesTotal += 1;
            slot.mesh.position.set(this._getLaneX(hLane), 0.002, -RUNWAY_LEN_M);
            st.hurdles.push({ slot, lane: hLane, z: -RUNWAY_LEN_M, resolved: false });
            this.voice.speak(this.settings.hurdleStyle === 'high_knee' ? 'High knees!' : 'Jump!');
          }
          // Jump coins above the hurdle plus multi-track coin ribbons to hop between lanes
          this._spawnCoin(hLane, -RUNWAY_LEN_M, 0.66);
          this._spawnCoin(hLane, -RUNWAY_LEN_M - 0.55, 0.54);
          const altLanes = [0, 1, 2].filter((l) => l !== hLane);
          this._spawnCoinRibbon(altLanes[0], -RUNWAY_LEN_M + 0.5, 4, 0.62, 0.35);
          this._spawnCoinRibbon(altLanes[1], -RUNWAY_LEN_M - 0.9, 3, 0.62, 0.35);

          st.waveNextType = 'train';
          st.waveSpawnTimer = Math.max(1.3, 1.8 / pace);
        } else {
          this._spawnCardioWaveTrainRow();
          st.waveNextType = 'hurdle';
          st.waveSpawnTimer = Math.max(1.5, 2.1 / pace);
        }
      }
      if (st.phaseTimer >= st.phaseDuration && st.trains.length === 0 && st.warnings.length === 0 && st.hurdles.length === 0) {
        this._advanceNextPhase();
      }
      return;
    }

    if (st.phaseId === 'jumpingJacks') {
      const jb = st.jackBeat;
      if (!jb) return;
      jb.z += 3.4 * pace * dt;

      if (!jb.cleared && jb.z >= -1.4 && jb.z <= 0.35) {
        if (jb.beat === 'A') {
          const ok = input.phoneLive ? input.l[0] < 0.36 && input.r[0] > 0.64 : input.armsUp;
          if (ok) {
            jb.cleared = true;
            this.audioBank.playSfx('sfxStraddle', () => audioEngine.playCoin(2));
            this._spawnBurst3D(0, 0.4, 0, 0x00f5ff, 12);
          }
        } else {
          const ok = input.phoneLive
            ? input.l[0] >= 0.3 && input.l[0] <= 0.7 && input.r[0] >= 0.3 && input.r[0] <= 0.7
            : !input.armsUp && Math.abs(input.bodyX_m) < 0.3;
          if (ok) {
            jb.cleared = true;
            st.jumpingJacksCompleted += 1;
            this._addScore(100, 0, 0.5, 0, 0x39ff14);
            this.audioBank.playSfx('sfxStraddle', () => audioEngine.playSuccess());
          }
        }
      }

      if (jb.z >= 0.65) {
        if (jb.beat === 'A') {
          this._spawnJackBeat(jb.repIndex, 'B');
        } else {
          st.jumpingJacksTotal += 1;
          const nextRep = jb.repIndex + 1;
          st.phaseRepIndex = nextRep;
          if (nextRep >= st.phaseRepTotal) {
            this._advanceNextPhase();
          } else {
            this._spawnJackBeat(nextRep, 'A');
          }
        }
      }
      return;
    }

    if (st.phaseId === 'squatGates') {
      st.setSpawnTimer -= dt;
      if (st.setSpawnTimer <= 0 && st.setSpawnedCount < st.phaseRepTotal) {
        const slot = this._acquirePoolSlot(this.pools.squatGates);
        if (slot) {
          st.setSpawnedCount += 1;
          st.squatsTotal += 1;
          const beamY = Math.max(1.12, Math.min(1.52, this.standingHeadY * 0.85));
          if (slot.laserBeam) slot.laserBeam.position.y = beamY;
          slot.banner.position.y = Math.max(2.65, beamY + 1.15);
          slot.mesh.position.set(0, 0.002, -RUNWAY_LEN_M);
          st.squatGates.push({ slot, z: -RUNWAY_LEN_M, peakDropM: 0, resolved: false });

          // Alternating side/center coin ribbons leading into the squat gate
          const coinLaneA = st.setSpawnedCount % 3;
          const coinLaneB = (coinLaneA + 1) % 3;
          this._spawnCoinRibbon(coinLaneA, -RUNWAY_LEN_M + 1.15, 3, 0.56, 0.35);
          this._spawnCoinRibbon(coinLaneB, -RUNWAY_LEN_M - 0.65, 2, 0.56, 0.35);
        }
        st.setSpawnTimer = 2.9;
      }

      for (let i = st.squatGates.length - 1; i >= 0; i--) {
        const g = st.squatGates[i];
        g.z += hurdleSpeedM * 0.9 * dt;
        g.slot.mesh.position.z = g.z;

        if (!g.resolved && g.z >= -1.6 && g.z <= 0.15) {
          g.peakDropM = Math.max(g.peakDropM, input.headDropM);
        }

        if (!g.resolved && g.z >= 0) {
          g.resolved = true;
          st.phaseRepIndex += 1;
          st.squatDepthCmSamples.push(g.peakDropM * 100);

          if (g.peakDropM >= 0.45) {
            st.squatsCompleted += 1;
            st.deepSquatsCount += 1;
            this._addScore(200, 0, 0.9, 0, 0xffd500);
            this.audioBank.playSfx('sfxSquat', () => audioEngine.playSquatTier(3));
            this.voice.speak('Max depth!');
          } else if (g.peakDropM >= 0.28) {
            st.squatsCompleted += 1;
            this._addScore(100, 0, 0.9, 0, 0x00f5ff);
            this.audioBank.playSfx('sfxSquat', () => audioEngine.playSquatTier(2));
          } else if (g.peakDropM >= 0.15) {
            st.squatsCompleted += 1;
            this._addScore(50, 0, 0.9, 0, 0x39ff14);
            this.audioBank.playSfx('sfxSquat', () => audioEngine.playSquatTier(1));
          } else {
            this._handleBump(0, 0);
          }
        }

        if (g.z > 1.2) {
          this._releasePoolSlot(g.slot);
          st.squatGates.splice(i, 1);
        }
      }

      if (st.setSpawnedCount >= st.phaseRepTotal && st.squatGates.length === 0) {
        this._advanceNextPhase();
      }
      return;
    }

    if (st.phaseId === 'turboLunges') {
      const pad = st.lungePad;
      if (!pad) return;
      const targetX = this._getLaneX(pad.spec.lane);
      const padUi = this.pools.lungePad;
      padUi.torus.rotation.z += dt * 3.5;

      if (pad.phase === 'active') {
        pad.timer += dt;
        const pct = Math.max(0.05, 1 - pad.timer / pad.maxTime);
        padUi.torus.scale.setScalar(0.75 + pct * 0.35);

        let matched = false;
        if (input.phoneLive) {
          const lOnPad = Math.abs(input.leftX_m - targetX) < 0.25 && input.leftZ_m <= -0.26;
          const rOnPad = Math.abs(input.rightX_m - targetX) < 0.25 && input.rightZ_m <= -0.26;
          const lBack = input.leftZ_m >= -0.25;
          const rBack = input.rightZ_m >= -0.25;
          if (pad.spec.foot === 'left' && lOnPad && rBack) matched = true;
          else if (pad.spec.foot === 'right' && rOnPad && lBack) matched = true;
          else if (pad.spec.foot === 'either' && (lOnPad || rOnPad)) matched = true;
        } else {
          matched = Math.abs(input.bodyX_m - targetX) < 0.28 && input.headZ_m < -0.35;
        }

        if (matched) {
          st.lungesCompleted += 1;
          if (pad.spec.foot === 'left' || (pad.spec.foot === 'either' && pad.repIndex % 2 === 0)) st.leftLungesCompleted += 1;
          else st.rightLungesCompleted += 1;
          this._addScore(pad.spec.isPower ? 240 : 120, targetX, 0.25, -0.58, pad.spec.hex);
          this.audioBank.playSfx('sfxLunge', () => audioEngine.playLungeBoost());
          pad.phase = 'return_wait';
          pad.returnTimer = 0;
          this._updateLungeLabel('STEP BACK!', '#ffd500');
        } else if (pad.timer >= pad.maxTime) {
          this._advanceLungeRep(pad.repIndex + 1);
        }
      } else {
        pad.returnTimer += dt;
        const returned = input.phoneLive
          ? input.leftZ_m >= -0.22 && input.rightZ_m >= -0.22
          : input.headZ_m > -0.18;
        if (returned || pad.returnTimer >= 1.8) {
          this._advanceLungeRep(pad.repIndex + 1);
        }
      }
      return;
    }

    if (st.phaseId === 'stripedHurdles') {
      st.setSpawnTimer -= dt;
      if (st.setSpawnTimer <= 0 && st.setSpawnedCount < st.phaseRepTotal) {
        const slot = this._acquirePoolSlot(this.pools.fullHurdles);
        if (slot) {
          st.setSpawnedCount += 1;
          st.hurdlesTotal += 1;
          slot.mesh.position.set(0, 0.002, -RUNWAY_LEN_M);
          st.hurdles.push({ slot, lane: null, z: -RUNWAY_LEN_M, resolved: false });

          // Jump-height arc coins across lanes over the hurdle + approach ribbon in varying lane
          const leadLane = st.setSpawnedCount % 3;
          this._spawnCoinRibbon(leadLane, -RUNWAY_LEN_M + 1.05, 2, 0.52, 0.35);
          [0, 1, 2].forEach((ln) => this._spawnCoin(ln, -RUNWAY_LEN_M, 0.66));
        }
        st.setSpawnTimer = 2.7;
      }
      if (st.setSpawnedCount >= st.phaseRepTotal && st.hurdles.length === 0) {
        this._advanceNextPhase();
      }
    }
  }

  _advanceLungeRep(nextRep) {
    this.state.phaseRepIndex = nextRep;
    if (nextRep >= this.state.phaseRepTotal) {
      this.state.lungePad = null;
      this.pools.lungePad.group.visible = false;
      this._advanceNextPhase();
    } else {
      this._spawnNextLungePad(nextRep);
    }
  }

  _finishSession() {
    if (this.state.screen === 'ended') return;
    this.state.screen = 'ended';
    this.audioBank.stopMusic();
    audioEngine.playSessionComplete();
    this.voice.speak('Session complete! Amazing workout!');

    const st = this.state;
    const avgCm =
      st.squatDepthCmSamples.length > 0
        ? Math.round(st.squatDepthCmSamples.reduce((a, b) => a + b, 0) / st.squatDepthCmSamples.length)
        : 0;
    const avgPct = Math.min(100, Math.round((avgCm / 45) * 100));
    const totalL = st.leftLungesCompleted;
    const totalR = st.rightLungesCompleted;
    const symPct = totalL + totalR > 0 ? Math.round((1 - Math.abs(totalL - totalR) / (totalL + totalR)) * 100) : 100;

    const { ctx, canvas, tex, mesh } = this.summaryBoard;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(4, 8, 18, 0.94)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#00f5ff';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

    ctx.fillStyle = '#39ff14';
    ctx.font = '700 58px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SESSION COMPLETE', canvas.width / 2, 78);

    const mins = Math.floor((st.elapsedSec || 0) / 60);
    const secs = Math.floor((st.elapsedSec || 0) % 60);
    const rows = [
      ['TOTAL SCORE', st.score.toLocaleString()],
      ['PEAK LEVEL', `LVL ${st.highestLevelReached || st.level}`],
      ['BEST COMBO', `x${st.bestCombo}`],
      ['JUMPING JACKS', `${st.jumpingJacksCompleted} / ${st.jumpingJacksTotal}`],
      ['SQUATS COMPLETED', `${st.squatsCompleted} / ${st.squatsTotal}`],
      ['AVG SQUAT DEPTH', `${avgCm} cm (${avgPct}%)`],
      ['TURBO LUNGES', `${st.lungesCompleted} / ${st.lungesTotal}`],
      ['L / R SYMMETRY · TIME', `${symPct}% · ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`],
      ['HURDLES CLEARED', `${st.hurdlesCleared} / ${st.hurdlesTotal}`],
    ];

    ctx.font = '600 32px "JetBrains Mono", monospace';
    rows.forEach(([label, val], idx) => {
      const ry = 158 + idx * 54;
      ctx.fillStyle = '#a8b4c8';
      ctx.textAlign = 'left';
      ctx.fillText(label, 72, ry);
      ctx.fillStyle = '#00f5ff';
      ctx.textAlign = 'right';
      ctx.fillText(val, canvas.width - 72, ry);
    });

    tex.needsUpdate = true;
    mesh.visible = true;
    this._lastLobbySignature = '';
  }

  _redrawHud(input) {
    if (!this.hudBoard || !this.hudBoard.mesh.visible || !this.state) return;
    const st = this.state;
    const lvlSpec = getXrLevelSpec(st.level);
    const mins = Math.floor((st.elapsedSec || 0) / 60);
    const secs = Math.floor((st.elapsedSec || 0) % 60);
    const timerTxt = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const phoneStatus = input.phoneLive
      ? `PHONE LIVE ${trackerLink.rttMs ?? '--'}ms`
      : input.phoneFallback
        ? 'HEADSET FALLBACK'
        : 'SOLO HEADSET TRACKING';

    const sig = `${st.screen}|${st.level}|${st.phasesCompletedInLevel}|${st.score}|${st.combo}|${timerTxt}|${st.bannerMsg}|${st.phaseRepIndex}|${phoneStatus}|${this.paused}`;
    if (sig === this._lastHudSignature) return;
    this._lastHudSignature = sig;

    const { ctx, canvas, tex } = this.hudBoard;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(4, 8, 18, 0.86)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#00f5ff';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

    ctx.textBaseline = 'middle';
    ctx.font = '700 34px "JetBrains Mono", monospace';
    ctx.fillStyle = '#00f5ff';
    ctx.textAlign = 'left';
    ctx.fillText(`SCORE ${st.score.toLocaleString()}  x${st.combo}`, 32, 54);

    ctx.fillStyle = '#ffd500';
    ctx.textAlign = 'center';
    ctx.fillText(`LVL ${st.level} · SET ${Math.min(st.phasesCompletedInLevel + 1, 5)}/5`, canvas.width / 2 + 120, 54);

    ctx.fillStyle = '#39ff14';
    ctx.textAlign = 'right';
    ctx.fillText(timerTxt, canvas.width - 32, 54);

    const repSuffix =
      st.phaseId === 'cardioWave' || st.screen !== 'playing'
        ? ''
        : ` • ${Math.min(st.phaseRepIndex + 1, st.phaseRepTotal)}/${st.phaseRepTotal}`;
    ctx.font = '700 40px Outfit, sans-serif';
    ctx.fillStyle = '#ffd500';
    ctx.textAlign = 'center';
    ctx.fillText(this.paused ? 'PAUSED' : `${st.bannerMsg}${repSuffix}`, canvas.width / 2, 126);

    ctx.font = '600 24px "JetBrains Mono", monospace';
    ctx.fillStyle = input.phoneLive ? '#39ff14' : '#a8b4c8';
    ctx.fillText(`${lvlSpec.label.toUpperCase()} (${lvlSpec.speedMult.toFixed(2)}x) · ${phoneStatus}`, canvas.width / 2, 184);

    tex.needsUpdate = true;
  }

  _handleResize() {
    if (!this.renderer || !this.camera || this.renderer.xr.isPresenting) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  _handleKeyDown(e) {
    this.keysHeld.add(e.code);
    this.kbState.lastActiveAt = performance.now();

    if (e.code === 'KeyR') {
      this.recenterWorldToPlayer(true, true);
      return;
    }
    if (e.code === 'Escape') {
      this.endXrSession();
      return;
    }
    if (!this.state) return;

    if (this.state.screen === 'level_prompt') {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyY') {
        e.preventDefault();
        this._acceptNextLevel();
        return;
      }
      if (e.code === 'KeyN') {
        e.preventDefault();
        this._declineNextLevel();
        return;
      }
    }

    if (e.code === 'KeyN') {
      this._skipOrAdvancePhase();
      return;
    }

    if (this.state.screen === 'ready' && (e.code === 'Space' || e.code === 'Enter')) {
      e.preventDefault();
      this._startFromLobby();
      return;
    }
    if (this.state.screen === 'ended' && (e.code === 'Space' || e.code === 'Enter')) {
      e.preventDefault();
      this._resetAndStart();
      return;
    }

    if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.kbState.lane = Math.max(0, this.kbState.lane - 1);
    if (e.code === 'ArrowRight' || e.code === 'KeyD') this.kbState.lane = Math.min(2, this.kbState.lane + 1);
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      this.kbState.jumpTimer = 0.45;
    }
    if (e.code === 'KeyQ') {
      this.kbState.lungeFoot = 'left';
      this.kbState.lungeTimer = 0.6;
    }
    if (e.code === 'KeyE') {
      this.kbState.lungeFoot = 'right';
      this.kbState.lungeTimer = 0.6;
    }
  }

  _handleKeyUp(e) {
    this.keysHeld.delete(e.code);
  }

  destroy(disconnectLink = true) {
    window.removeEventListener('resize', this._onResizeBound);
    window.removeEventListener('keydown', this._onKeyDownBound);
    window.removeEventListener('keyup', this._onKeyUpBound);
    if (this.renderer?.domElement) {
      this.renderer.domElement.removeEventListener('pointermove', this._onPreviewPointerMoveBound);
      this.renderer.domElement.removeEventListener('pointerdown', this._onPreviewPointerDownBound);
    }

    if (this._unsubStatus) {
      this._unsubStatus();
      this._unsubStatus = null;
    }
    if (this._unsubCmd) {
      this._unsubCmd();
      this._unsubCmd = null;
    }

    if (this.xrSession) {
      try {
        this.xrSession.end();
      } catch {
        // Ignore
      }
      this.xrSession = null;
    }

    if (this.renderer) {
      this.renderer.setAnimationLoop(null);
      this.renderer.dispose();
      this.renderer = null;
    }

    for (const d of this._disposables) {
      try {
        d.dispose();
      } catch {
        // Ignore
      }
    }
    this._disposables = [];

    this.audioBank.dispose();
    this.voice.stop();

    if (disconnectLink && trackerLink.role === 'headset') {
      trackerLink.disconnect();
    }

    this.root.innerHTML = '';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('runner-open');
  }
}
