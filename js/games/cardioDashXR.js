import { audioEngine } from '../core/audio.js';
import {
  getSavedHeadsetRoomCode,
  saveHeadsetRoomCode,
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
    squatGate: ['/assets/models/squat_gate.usdz'],
    lungePad: ['/assets/models/lunge_pad.usdz'],
    coin: ['/assets/models/coin.usdz', '/assets/models/coins.usdz'],
    train: ['/assets/models/train.usdz'],
    hurdle: ['/assets/models/hurdle.usdz'],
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
  { key: 'coin', label: 'Coins', defaultFile: 'coin.usdz / coins.usdz' },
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
const LANE_NORM_CENTERS = [1 / 6, 0.5, 5 / 6];
const RUNWAY_LEN_M = 7.5;

const TRAIN_SPECS = [
  { key: 'trainOrange', hex: 0xff7b1c, css: '#ff7b1c' },
  { key: 'trainYellow', hex: 0xffd500, css: '#ffd500' },
  { key: 'trainRed', hex: 0xff3131, css: '#ff3131' },
  { key: 'trainGreen', hex: 0x39ff14, css: '#39ff14' },
];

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

  dispose() {
    this.disposed = true;
    this.stopMusic();
  }
}

/**
 * WebXR Passthrough Mixed Reality + Cyber VR Neon Cardio Dash Launcher & Engine.
 * Lazy-loads Three.js ONLY when activated.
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
      startPhase: 'cardioWave', // 'cardioWave' | 'squatGates' | 'turboLunges' | 'stripedHurdles'
      sessionDurationSec: 120,
      repsPerSet: 5,
    };

    this.worldGroup = null;
    this.vrEnvGroup = null;
    this.textures = {};
    this.customUsdzBuffers = {}; // { [slotKey]: { name, size, buffer } }
    this.loadedUsdzTemplates = {};
    this.usdzLoadReport = {};
    this.pools = {};
    this.runwayLayout = null;
    this.calibRig = null;
    this.hudBoard = null;
    this.summaryBoard = null;

    this.matlessCalib = this._loadMatlessCalib();
    this.calibAnchor = { x: 0, z: 0, yaw: 0 };
    this.calibStep = 1; // 1 = Center & Yaw Lock | 2 = Lane Ruler & 4ft Tick | 3 = Solo Nudge & Save
    this.dwellProgress = 0;
    this._dwellLastHead = null;
    this._calibInputCooldown = 0;
    this._gamepadPrevButtons = new Map();
    this._speechRec = null;
    this._speechShouldRun = false;

    this.state = null;
    this.paused = false;
    this.standingHeadY = this.matlessCalib.standingHeadY || 1.58;
    this.calibSamples = [];
    this.calibTimer = 0;
    this.calibVoiceCue = 4;
    this.calibPhoneWaitTimer = 0;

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
    this._lastDwellSignature = '';
    this._unsubStatus = null;
    this._unsubCmd = null;
    this._disposables = [];

    // Pre-allocated math scratchpads (zero GC in render loop)
    this._vecA = null;
    this._vecB = null;
    this._matInv = null;

    this._onResizeBound = () => this._handleResize();
    this._onKeyDownBound = (e) => this._handleKeyDown(e);
    this._onKeyUpBound = (e) => this._handleKeyUp(e);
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

  async open() {
    this.destroy(false);
    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('runner-open');

    const savedCode = getSavedHeadsetRoomCode();

    this.root.innerHTML = `
      <div class="xr-setup-shell" id="xrSetupShell">
        <header class="xr-setup-header">
          <button type="button" class="runner-ctrl-btn" id="xrBackBtn">&larr; Hub</button>
          <div class="mode-switcher-bar is-compact" role="group" aria-label="Play Mode">
            <button type="button" class="mode-switch-btn" data-play-mode="projector">2D Projector</button>
            <button type="button" class="mode-switch-btn is-active" data-play-mode="xr">MR Holographic</button>
            <button type="button" class="mode-switch-btn" data-play-mode="tracker">Phone Tracker</button>
          </div>
        </header>

        <main class="xr-setup-main">
          <div class="xr-hero-head">
            <h1 class="xr-title">Neon Cardio Dash · Matless Mixed Reality</h1>
            <p class="xr-subtitle">
              Solo in-headset 3-step virtual anchor (default 5 ft wide, adjustable 3.5–6.5 ft) with 7.5m holographic railway. Pair a rear-camera tripod phone ~4 ft ahead or play headset-only.
            </p>
          </div>

          <div class="xr-cards-grid">
            <section class="tracker-card">
              <span class="tracker-label">1. 4 FT REAR-CAMERA PHONE TRACKER (OPTIONAL)</span>
              <div class="xr-pair-row">
                <input
                  type="text"
                  inputmode="numeric"
                  maxlength="4"
                  pattern="[0-9]*"
                  class="xr-code-input tabular-nums"
                  id="xrPhoneCodeInput"
                  placeholder="4-digit code"
                  value="${savedCode}"
                />
                <button type="button" class="btn-solid-cyan" id="xrPairPhoneBtn">Pair Phone</button>
                <button type="button" class="btn-outline" id="xrHeadsetOnlyBtn">Headset-Only</button>
              </div>
              <div class="xr-pair-status" id="xrPairStatus">
                ${savedCode ? `Saved code ${savedCode} ready for 1-tap reconnect, or continue headset-only.` : 'No phone paired yet. Enter the 4-digit code on your tripod phone, or continue headset-only.'}
              </div>
              <div class="xr-pair-status" id="xrMatlessSavedInfo">
                ${this.matlessCalib.calibrated ? `Saved solo anchor: ${this.matlessCalib.widthFt.toFixed(1)} ft wide (${(this.matlessCalib.widthFt / 3).toFixed(2)} ft/lane) · Solo Calibration Ready` : 'First session will guide you through 3-step solo in-headset calibration.'}
              </div>
            </section>

            <section class="tracker-card">
              <span class="tracker-label">2. SESSION PRESET</span>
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

          <section class="tracker-card xr-usdz-uploader-card" id="xrUsdzDropZone">
            <div class="xr-usdz-head">
              <span class="tracker-label">3. 3D USDZ ASSETS &amp; CUSTOM UPLOADER</span>
              <span class="xr-usdz-sub">Built-in .usdz models active — upload or drop custom .usdz / .glb files to override any object.</span>
            </div>
            <div class="xr-usdz-grid">
              ${USDZ_SLOT_META.map((slot) => {
                const custom = this.customUsdzBuffers[slot.key];
                return `
                <div class="xr-usdz-slot" data-usdz-slot="${slot.key}">
                  <div class="xr-usdz-info">
                    <strong>${slot.label}</strong>
                    <span class="xr-usdz-status ${custom ? 'is-custom' : ''}" id="usdzStatus_${slot.key}">
                      ${custom ? `Custom: ${custom.name}` : `Default: ${slot.defaultFile}`}
                    </span>
                  </div>
                  <div class="xr-usdz-actions">
                    <label class="btn-outline xr-upload-btn">
                      <span>Upload</span>
                      <input type="file" accept=".usdz,.usd,.usda,.usdc,.glb,.gltf" data-usdz-input="${slot.key}" hidden />
                    </label>
                    <button type="button" class="btn-outline xr-reset-btn" data-usdz-reset="${slot.key}" ${custom ? '' : 'hidden'}>Reset</button>
                  </div>
                </div>
                `;
              }).join('')}
            </div>
          </section>

          <section class="xr-launch-bar">
            <button type="button" class="btn-solid-lime xr-launch-btn" id="btnLaunchAR">
              Enter Holographic MR (Passthrough)
            </button>
            <button type="button" class="btn-solid-cyan xr-launch-btn" id="btnLaunchVR">
              Enter Enclosed VR (Cyber Tunnel)
            </button>
            <button type="button" class="btn-outline xr-launch-btn" id="btnLaunchPreview3D">
              3D Browser Preview (No Headset)
            </button>
          </section>
          <p class="xr-cap-status" id="xrCapabilityMsg">Checking WebXR headset capabilities...</p>
        </main>
      </div>

      <div id="xrViewportLayer" class="xr-viewport-layer" hidden>
        <div id="xrDomOverlay" class="xr-dom-overlay">
          <button type="button" class="runner-ctrl-btn" id="xrRecenterOverlayBtn">Recenter</button>
          <button type="button" class="runner-ctrl-btn" id="xrSoloCalibBtn">3-Step Calib</button>
          <button type="button" class="runner-ctrl-btn" id="xrStartOverlayBtn">Start / Pause</button>
          <button type="button" class="runner-ctrl-btn" id="xrNextPhaseBtn">Next Phase &raquo;</button>
          <button type="button" class="runner-ctrl-btn" id="xrExitSessionBtn">Exit XR</button>

          <div id="xrCalibOverlayBar" class="xr-calib-overlay-bar" hidden>
            <button type="button" class="runner-ctrl-btn" id="xrCalibConfirmBtn">Confirm Step</button>
            <button type="button" class="runner-ctrl-btn" id="xrCalibNarrowBtn">&minus; Width</button>
            <button type="button" class="runner-ctrl-btn" id="xrCalibWideBtn">+ Width</button>
            <button type="button" class="runner-ctrl-btn" data-nudge="x-">&larr; X</button>
            <button type="button" class="runner-ctrl-btn" data-nudge="x+">X &rarr;</button>
            <button type="button" class="runner-ctrl-btn" data-nudge="z-">&uarr; Z</button>
            <button type="button" class="runner-ctrl-btn" data-nudge="z+">Z &darr;</button>
            <button type="button" class="runner-ctrl-btn" data-nudge="yaw-">&olarr; Yaw</button>
            <button type="button" class="runner-ctrl-btn" data-nudge="yaw+">Yaw &orarr;</button>
            <button type="button" class="runner-ctrl-btn" id="xrCalibSkipSavedBtn">Use Saved</button>
          </div>
        </div>
      </div>
    `;

    this._bindSetupUiEvents();
    await this._checkXrSupport();
  }

  async _checkXrSupport() {
    const capEl = this.root.querySelector('#xrCapabilityMsg');
    const arBtn = this.root.querySelector('#btnLaunchAR');
    const vrBtn = this.root.querySelector('#btnLaunchVR');

    if (!navigator.xr) {
      capEl.textContent = 'WebXR not detected on this browser — use 3D Browser Preview to test or open on Meta Quest / Android XR Chrome.';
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
      capEl.textContent = 'Headset ready: both Passthrough MR (immersive-ar) and Enclosed VR (immersive-vr) are supported.';
      capEl.classList.add('is-ok');
    } else if (arOk) {
      capEl.textContent = 'Passthrough MR (immersive-ar) supported on this device.';
      capEl.classList.add('is-ok');
    } else if (vrOk) {
      capEl.textContent = 'Enclosed VR (immersive-vr) supported on this headset.';
      capEl.classList.add('is-ok');
    } else {
      capEl.textContent = 'No immersive XR hardware active — 3D Browser Preview is available below.';
    }
  }

  _bindSetupUiEvents() {
    this.root.querySelector('#xrBackBtn').addEventListener('click', () => {
      this.destroy(true);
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

    const codeInput = this.root.querySelector('#xrPhoneCodeInput');
    const pairBtn = this.root.querySelector('#xrPairPhoneBtn');
    const headsetOnlyBtn = this.root.querySelector('#xrHeadsetOnlyBtn');
    const pairStatusEl = this.root.querySelector('#xrPairStatus');

    const updatePairText = (snap) => {
      if (snap.connected) {
        const rtt = snap.rttMs !== null ? ` • LIVE ${snap.rttMs} ms` : ' • LIVE';
        pairStatusEl.textContent = `Phone ${snap.roomCode} Paired${rtt} (Hybrid Foot + Headset Mode)`;
        pairStatusEl.className = 'xr-pair-status is-live';
      } else if (snap.status === 'connecting' || snap.status === 'loading') {
        pairStatusEl.textContent = `Connecting to Phone ${snap.roomCode}...`;
        pairStatusEl.className = 'xr-pair-status';
      } else if (snap.status === 'error') {
        pairStatusEl.textContent = snap.errorMsg || 'Connection failed. Retry or continue headset-only.';
        pairStatusEl.className = 'xr-pair-status is-error';
      }
    };

    this._unsubStatus = trackerLink.subscribeStatus(updatePairText);
    updatePairText(trackerLink.getStatusSnapshot());

    pairBtn.addEventListener('click', async () => {
      audioEngine.unlock();
      const code = codeInput.value.trim();
      saveHeadsetRoomCode(code);
      try {
        await trackerLink.connectHeadsetToPhone(code);
      } catch {
        // Status banner reflects error
      }
    });

    headsetOnlyBtn.addEventListener('click', () => {
      trackerLink.disconnect();
      pairStatusEl.textContent = 'Headset-Only Mode active (6DoF head & hands fallback).';
      pairStatusEl.className = 'xr-pair-status';
    });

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
      });
    });

    const speedSlider = this.root.querySelector('#xrSpeedSlider');
    const speedVal = this.root.querySelector('#xrSpeedVal');
    speedSlider.addEventListener('input', () => {
      this.settings.speedMultiplier = Number(speedSlider.value);
      speedVal.textContent = `${this.settings.speedMultiplier.toFixed(1)}x`;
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

    this.root.querySelector('#xrRecenterOverlayBtn').addEventListener('click', () => this.recenterWorldToPlayer(true));
    this.root.querySelector('#xrSoloCalibBtn').addEventListener('click', () => {
      if (this.state) this.startSoloCalibrationFlow(false);
    });
    this.root.querySelector('#xrStartOverlayBtn').addEventListener('click', () => {
      if (!this.state) return;
      if (this.state.screen === 'ready') this.startSoloCalibrationFlow(false);
      else if (this.state.screen === 'calib_flow') this._confirmCalibrationStep();
      else if (this.state.screen === 'ended') this._resetAndStart();
      else this.paused = !this.paused;
    });
    this.root.querySelector('#xrNextPhaseBtn').addEventListener('click', () => this._skipOrAdvancePhase());
    this.root.querySelector('#xrExitSessionBtn').addEventListener('click', () => this.endXrSession());

    // Solo 3-step calibration overlay strip buttons
    this.root.querySelector('#xrCalibConfirmBtn').addEventListener('click', () => this._confirmCalibrationStep());
    this.root.querySelector('#xrCalibNarrowBtn').addEventListener('click', () => this._adjustWidthFt(-0.25));
    this.root.querySelector('#xrCalibWideBtn').addEventListener('click', () => this._adjustWidthFt(0.25));
    this.root.querySelector('#xrCalibSkipSavedBtn').addEventListener('click', () => {
      if (this.state && this.state.screen === 'calib_flow') {
        this._finishSoloCalibAndStartStance();
      }
    });
    this.root.querySelectorAll('[data-nudge]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.nudge;
        if (dir === 'x-') this._applySoloNudge(-0.04, 0, 0);
        else if (dir === 'x+') this._applySoloNudge(0.04, 0, 0);
        else if (dir === 'z-') this._applySoloNudge(0, -0.04, 0);
        else if (dir === 'z+') this._applySoloNudge(0, 0.04, 0);
        else if (dir === 'yaw-') this._applySoloNudge(0, 0, 0.03);
        else if (dir === 'yaw+') this._applySoloNudge(0, 0, -0.03);
      });
    });

    // Custom USDZ Uploader per-slot file pickers, reset buttons & drag-drop auto-matching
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
        // Validate parse right away so the user knows immediately the USDZ/GLB works
        await this._parseModelFromBuffer(file.name, buffer.slice(0));
        this.customUsdzBuffers[slotKey] = { name: file.name, size: file.size, buffer };
        if (statusEl) {
          statusEl.textContent = `Custom: ${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB) ✓`;
          statusEl.className = 'xr-usdz-status is-custom';
        }
        if (resetBtn) resetBtn.hidden = false;
      } catch (err) {
        console.warn('Custom USDZ validation error:', err);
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
          statusEl.textContent = `Default: ${meta.defaultFile}`;
          statusEl.className = 'xr-usdz-status';
        }
        btn.hidden = true;
      });
    });

    const dropZone = this.root.querySelector('#xrUsdzDropZone');
    if (dropZone) {
      dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('is-dragover');
      });
      dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('is-dragover');
      });
      dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('is-dragover');
        const files = Array.from(e.dataTransfer?.files || []);
        files.forEach((f) => {
          const lower = f.name.toLowerCase();
          if (lower.includes('squat')) handleCustomFile('squatGate', f);
          else if (lower.includes('lunge')) handleCustomFile('lungePad', f);
          else if (lower.includes('coin')) handleCustomFile('coin', f);
          else if (lower.includes('train')) handleCustomFile('train', f);
          else if (lower.includes('hurdle')) handleCustomFile('hurdle', f);
        });
      });
    }

    this._unsubCmd = trackerLink.onCommand((cmd) => this._handleRemoteCommand(cmd));
  }

  _handleRemoteCommand(cmd) {
    if (!cmd) return;
    if (cmd.action === 'recenter') {
      this.recenterWorldToPlayer(true);
    } else if (cmd.action === 'start') {
      if (!this.state) return;
      if (this.state.screen === 'ready') this.startSoloCalibrationFlow(true);
      else if (this.state.screen === 'calib_flow') this._confirmCalibrationStep();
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
    }
  }

  async launchSession(mode) {
    this.sessionMode = mode;
    audioEngine.unlock();
    this.voice.unlock();

    const setupShell = this.root.querySelector('#xrSetupShell');
    const viewportLayer = this.root.querySelector('#xrViewportLayer');
    const capEl = this.root.querySelector('#xrCapabilityMsg');
    capEl.textContent = 'Loading Three.js Mixed Reality engine & USDZ models...';

    try {
      const { THREE, GLTFLoader, USDLoader, RoomEnvironment } = await loadThreeDeps();
      this.THREE = THREE;
      this.GLTFLoader = GLTFLoader;
      this.USDLoader = USDLoader;
      this.RoomEnvironment = RoomEnvironment;
      this._vecA = new THREE.Vector3();
      this._vecB = new THREE.Vector3();
      this._matInv = new THREE.Matrix4();

      await Promise.all([this.audioBank.preload(), this._buildSceneAndPools()]);

      setupShell.hidden = true;
      viewportLayer.hidden = false;

      if (mode === 'preview') {
        // Non-XR 3D desktop preview (framed so entire 1.55m x 0.87m floor mat & lunge pad are visible)
        this.camera.position.set(0, 1.64, 1.32);
        this.camera.lookAt(0, 0.52, -2.6);
        this.vrEnvGroup.visible = true;
        this.scene.background = new THREE.Color(0x03050a);
        window.addEventListener('resize', this._onResizeBound);
        window.addEventListener('keydown', this._onKeyDownBound);
        window.addEventListener('keyup', this._onKeyUpBound);
        this._resetState();
        this._lastFrameMs = performance.now();
        this.renderer.setAnimationLoop((t) => this._frameLoop(t));
        return;
      }

      const overlayRoot = this.root.querySelector('#xrDomOverlay');
      const sessionInit = {
        optionalFeatures: ['local-floor', 'hand-tracking', ...(mode === 'immersive-ar' ? ['dom-overlay'] : [])],
      };
      if (mode === 'immersive-ar' && overlayRoot) {
        sessionInit.domOverlay = { root: overlayRoot };
      }

      const session = await navigator.xr.requestSession(mode, sessionInit);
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

      session.addEventListener('select', () => {
        if (!this.state) return;
        if (this.state.screen === 'ready') {
          this.startSoloCalibrationFlow(false);
        } else if (this.state.screen === 'calib_flow') {
          this._confirmCalibrationStep();
        } else if (this.state.screen === 'ended') {
          this._resetAndStart();
        } else if (this.state.screen === 'playing') {
          this.recenterWorldToPlayer(true);
        }
      });

      session.addEventListener('squeeze', () => {
        if (!this.state) return;
        if (this.state.screen === 'playing') {
          this.recenterWorldToPlayer(true);
        } else if (this.state.screen === 'calib_flow') {
          this._confirmCalibrationStep();
        }
      });

      session.addEventListener('end', () => {
        this._onXrSessionEnded();
      });

      await this.renderer.xr.setSession(session);
      this._resetState();
      this._lastFrameMs = performance.now();
      this.renderer.setAnimationLoop((t, frame) => this._frameLoop(t, frame));
    } catch (err) {
      console.error('Failed to launch XR session:', err);
      setupShell.hidden = false;
      viewportLayer.hidden = true;
      capEl.textContent = `XR launch failed: ${err?.message || 'Session declined or unsupported.'}`;
    }
  }

  _onXrSessionEnded() {
    this.xrSession = null;
    this._stopVoiceCommands();
    if (this.renderer) {
      this.renderer.setAnimationLoop(null);
    }
    this.audioBank.stopMusic();
    this.voice.stop();
    const setupShell = this.root.querySelector('#xrSetupShell');
    const viewportLayer = this.root.querySelector('#xrViewportLayer');
    if (setupShell) setupShell.hidden = false;
    if (viewportLayer) viewportLayer.hidden = true;
  }

  async endXrSession() {
    if (this.xrSession) {
      try {
        await this.xrSession.end();
      } catch {
        this._onXrSessionEnded();
      }
    } else {
      this._onXrSessionEnded();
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

    // Balanced 3-point holographic lighting + Studio PMREM Environment for PBR USDZ materials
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

    // Preload 2D track textures cleanly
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

    // Load all 5 USDZ models (custom uploads first, then /assets/models/*.usdz)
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
          console.warn(`USDZ load fallback triggered for ${key}:`, err);
          this.usdzLoadReport[key] = 'error';
        }
      })
    );

    // Root world anchor (locked to player feet + yaw on Recenter / Solo Calibration)
    this.worldGroup = new THREE.Group();
    this.worldGroup.position.set(0, 0.005, 0);
    this.scene.add(this.worldGroup);

    this._buildVrCyberTunnel();
    this._buildFloorRunwayAndPortal();
    this._buildCalibRig();
    this._buildEntityPools();
    this._buildFootRings();
    this._buildFloatingHudAndSummary();
    this._applyMatlessLayout();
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
    for (const url of candidates) {
      try {
        const res = await fetch(url, { method: 'GET' });
        if (!res.ok) continue;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/json')) continue;
        const ab = await res.arrayBuffer();
        if (!ab || ab.byteLength < 16) continue;
        return await this._parseModelFromBuffer(url, ab);
      } catch (err) {
        console.warn(`Could not load ${url}:`, err);
      }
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

  /**
   * Normalizes any USDZ/GLB scene into consistent meters, centered X/Z, grounded at y=0 (or centered Y).
   */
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

    if (opts.fitAxes === 'box-width') {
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

  /**
   * Clones train.usdz materials and shifts hull albedo + neon emissive into each of the 4 lane train colors.
   */
  _createUsdzTrainVariant(template, spec) {
    const THREE = this.THREE;
    const norm = this._normalizeUsdzModel(template, {
      targetW: 0.44,
      targetH: 0.68,
      targetD: 1.62,
      alignLongAxisZ: true,
      groundAtY: 0,
    });
    if (!norm) return null;

    const tintColor = new THREE.Color(spec.hex);
    const white = new THREE.Color(0xffffff);
    const root = norm.group;

    root.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      const clonedMats = mats.map((m) => {
        const c = m.clone();
        if (c.color) {
          c.color.copy(white).lerp(tintColor, 0.78);
        }
        if (c.emissive) {
          c.emissive.copy(tintColor);
          c.emissiveIntensity = 0.28;
        }
        c.needsUpdate = true;
        this._disposables.push(c);
        return c;
      });
      child.material = Array.isArray(child.material) ? clonedMats : clonedMats[0];
    });

    // Attach twin volumetric headlight beams + subtle neon rail glow frame at the front (+Z)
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

    // Matless Virtual Standing Zone Frame (z=0 to z=-0.87, scaled dynamically to 3.5-6.5 ft)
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

    // Subtle 4 ft tripod phone range tick along floor (z = -1.2192m)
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

    // Distant Neon Cyber-Portal Arch at z = -7.5m (multi-part group)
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

  _buildCalibRig() {
    const THREE = this.THREE;
    const g = new THREE.Group();
    g.visible = false;

    const rulerBar = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 0.036),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, transparent: true, opacity: 0.95, depthWrite: false })
    );
    rulerBar.rotation.x = -Math.PI / 2;
    rulerBar.position.set(0, 0.012, -0.44);
    g.add(rulerBar);

    const laneDividerGeo = new THREE.PlaneGeometry(0.022, 1.35);
    const laneDivMat = new THREE.MeshBasicMaterial({ color: 0xffd500, transparent: true, opacity: 0.92, depthWrite: false });
    const dividers = [-1.5, -0.5, 0.5, 1.5].map(() => {
      const m = new THREE.Mesh(laneDividerGeo, laneDivMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(0, 0.013, -0.55);
      g.add(m);
      return m;
    });

    const phoneCone = new THREE.Mesh(
      new THREE.RingGeometry(0.11, 0.15, 24),
      new THREE.MeshBasicMaterial({ color: 0xffd500, side: THREE.DoubleSide, transparent: true, opacity: 0.95 })
    );
    phoneCone.rotation.x = -Math.PI / 2;
    phoneCone.position.set(0, 0.014, -PHONE_TRIPOD_RANGE_M);
    g.add(phoneCone);

    const phoneBadgeTex = this._makeTextBadgeTexture('TRIPOD PHONE (4 FT)', '#ffd500', 'rgba(4,8,18,0.92)');
    const phoneBadge = new THREE.Mesh(
      new THREE.PlaneGeometry(0.76, 0.19),
      new THREE.MeshBasicMaterial({ map: phoneBadgeTex, transparent: true, side: THREE.DoubleSide })
    );
    phoneBadge.position.set(0, 0.34, -PHONE_TRIPOD_RANGE_M);
    g.add(phoneBadge);

    // 3D Dwell-Ring + Step Guide Panel floating ahead at eye height
    const panelCanvas = document.createElement('canvas');
    panelCanvas.width = 1024;
    panelCanvas.height = 512;
    const panelTex = new THREE.CanvasTexture(panelCanvas);
    panelTex.colorSpace = THREE.SRGBColorSpace;
    this._disposables.push(panelTex);

    const panelMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.38, 0.69),
      new THREE.MeshBasicMaterial({ map: panelTex, transparent: true, side: THREE.DoubleSide })
    );
    panelMesh.position.set(0, 1.22, -1.75);
    g.add(panelMesh);

    this.calibRig = {
      group: g,
      rulerBar,
      dividers,
      phoneCone,
      phoneBadge,
      panelCanvas,
      panelCtx: panelCanvas.getContext('2d'),
      panelTex,
      panelMesh,
    };
    this.worldGroup.add(g);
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

    if (this.calibRig) {
      this.calibRig.rulerBar.scale.x = matW;
      const divOffsets = [-matW / 2, -laneW / 2, laneW / 2, matW / 2];
      this.calibRig.dividers.forEach((d, idx) => {
        d.position.x = divOffsets[idx];
      });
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

    // 1. Dark steel undercarriage chassis + bogies
    const bogieMat = new THREE.MeshStandardMaterial({ color: 0x161b26, metalness: 0.85, roughness: 0.42 });
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.12, len * 0.96), bogieMat);
    chassis.position.set(0, 0.06, 0);
    g.add(chassis);

    // 2. Main locomotive hull with crisp top/front PNG texture + neon accent trim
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

    // Translucent neon holographic edge wireframe
    const edgeWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.008, h - 0.12, len + 0.008)),
      new THREE.LineBasicMaterial({ color: spec.hex, transparent: true, opacity: 0.88 })
    );
    edgeWire.position.copy(hull.position);
    g.add(edgeWire);

    // 3. Roof HVAC pods (multi-scale mechanical silhouette)
    const podGeo = new THREE.BoxGeometry(w * 0.56, 0.06, 0.28);
    [-0.42, 0.08, 0.48].forEach((pz) => {
      const pod = new THREE.Mesh(podGeo, bogieMat);
      pod.position.set(0, h + 0.01, pz);
      g.add(pod);
    });

    // 4. Front cab windshield visor (+Z faces oncoming player)
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x050b16, roughness: 0.1, metalness: 0.9 });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.18, 0.03), glassMat);
    visor.position.set(0, 0.44, len / 2 + 0.005);
    g.add(visor);

    // 5. Twin glowing 3D headlight orbs + volumetric additive floor beam cones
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

    // 1. Trains Pool (8 slots: 2 per color variant from train.usdz with color shifting)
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

    // 2. Coins Pool (18 slots from coin.usdz / coins.usdz)
    const coinPool = [];
    const coinGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.032, 20);
    coinGeo.rotateX(Math.PI / 2);
    const coinSideMat = new THREE.MeshStandardMaterial({ color: 0xffd500, metalness: 0.88, roughness: 0.2, emissive: 0x664400 });
    const coinFaceMat = new THREE.MeshBasicMaterial({ map: this.textures.coin || null, color: this.textures.coin ? 0xffffff : 0xffd500 });
    for (let i = 0; i < 18; i++) {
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

    // 3. Hurdles Pool (4 single-track 0.46m + 3 full-width 1.55m from hurdle.usdz)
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

    // 4. Squat Laser Gate Pool (3 slots from squat_gate.usdz) + Squat Depth Bar Pillars
    const squatLabelTex = this._makeTextBadgeTexture('SQUAT DOWN', '#ff2bd6', 'rgba(18, 6, 34, 0.92)');
    const squatGatePool = [];
    for (let i = 0; i < 3; i++) {
      const sg = new THREE.Group();
      let modelWrap = null;

      if (this.loadedUsdzTemplates.squatGate) {
        const norm = this._normalizeUsdzModel(this.loadedUsdzTemplates.squatGate, {
          targetW: 2.15,
          targetH: 1.62,
          targetD: 0.48,
          alignLongAxisX: true,
          fitAxes: 'box-width',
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
        const pylonGeo = new THREE.BoxGeometry(0.11, 1.65, 0.12);
        [-0.86, 0.86].forEach((px) => {
          const pylon = new THREE.Mesh(pylonGeo, pylonMat);
          pylon.position.set(px, 0.825, 0);
          sg.add(pylon);
        });
      }

      // Glowing magenta laser bar cue (always shown cleanly alongside squat_gate.usdz or fallback)
      const laserBeam = new THREE.Mesh(
        new THREE.PlaneGeometry(1.74, modelWrap ? 0.12 : 0.38),
        new THREE.MeshBasicMaterial({
          map: modelWrap ? null : this.textures.squatGate || null,
          color: modelWrap ? 0xff2bd6 : this.textures.squatGate ? 0xffffff : 0xc44dff,
          transparent: true,
          opacity: modelWrap ? 0.72 : 0.88,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      laserBeam.position.set(0, 1.25, 0.04);
      sg.add(laserBeam);

      const banner = new THREE.Mesh(
        new THREE.PlaneGeometry(0.88, 0.22),
        new THREE.MeshBasicMaterial({ map: squatLabelTex, transparent: true, side: THREE.DoubleSide })
      );
      banner.position.set(0, 1.68, 0.06);
      sg.add(banner);

      sg.visible = false;
      this.worldGroup.add(sg);
      squatGatePool.push({ mesh: sg, modelWrap, laserBeam, banner, inUse: false });
    }

    // Dual Squat Depth Bar Pillars flanking player mat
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
      fillGeo.translate(0, 0.5, 0); // scale upward from bottom
      const fillMat = new THREE.MeshBasicMaterial({ color: 0x39ff14 });
      const fill = new THREE.Mesh(fillGeo, fillMat);
      fill.position.set(px, 0.02, -0.35);
      fill.scale.y = 0.01;
      fill.visible = false;
      this.worldGroup.add(fill);
      depthBars.push({ frame, fill, fillMat });
    });

    // 5. Stationary Turbo Lunge Pad Group at z = -0.58m (from lunge_pad.usdz)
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

    // 6. Pooled Particle Burst Meshes (48 slots)
    const particlePool = [];
    const pGeo = new THREE.BoxGeometry(0.038, 0.038, 0.038);
    for (let i = 0; i < 48; i++) {
      const pMat = new THREE.MeshBasicMaterial({ color: 0xffd500, transparent: true, opacity: 1 });
      const pm = new THREE.Mesh(pGeo, pMat);
      pm.visible = false;
      this.worldGroup.add(pm);
      particlePool.push({ mesh: pm, mat: pMat, active: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.6 });
    }

    // 7. Warning Beacons Pool inside Distant Portal (3 lanes)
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

  _buildFloatingHudAndSummary() {
    const THREE = this.THREE;

    // Floating Holographic HUD Panel (z = -2.6m, y = 1.65m)
    const hudCanvas = document.createElement('canvas');
    hudCanvas.width = 1024;
    hudCanvas.height = 256;
    const hudTex = new THREE.CanvasTexture(hudCanvas);
    hudTex.colorSpace = THREE.SRGBColorSpace;
    this._disposables.push(hudTex);

    const hudMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.45, 0.36),
      new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, side: THREE.DoubleSide })
    );
    hudMesh.position.set(0, 1.65, -2.6);
    this.worldGroup.add(hudMesh);

    this.hudBoard = { canvas: hudCanvas, ctx: hudCanvas.getContext('2d'), tex: hudTex, mesh: hudMesh };

    // 3D End-of-Session Summary Board
    const sumCanvas = document.createElement('canvas');
    sumCanvas.width = 1024;
    sumCanvas.height = 768;
    const sumTex = new THREE.CanvasTexture(sumCanvas);
    sumTex.colorSpace = THREE.SRGBColorSpace;
    this._disposables.push(sumTex);

    const sumMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 1.12),
      new THREE.MeshBasicMaterial({ map: sumTex, transparent: true, side: THREE.DoubleSide })
    );
    sumMesh.position.set(0, 1.38, -2.1);
    sumMesh.visible = false;
    this.worldGroup.add(sumMesh);

    this.summaryBoard = { canvas: sumCanvas, ctx: sumCanvas.getContext('2d'), tex: sumTex, mesh: sumMesh };
  }

  recenterWorldToPlayer(announce = false) {
    if (!this.worldGroup || !this.THREE) return;
    const cam = this.renderer && this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
    if (!cam) return;

    cam.getWorldPosition(this._vecA);
    cam.getWorldDirection(this._vecB);
    this._vecB.y = 0;
    let yaw = this.calibAnchor.yaw || 0;
    if (this._vecB.lengthSq() > 0.0001) {
      this._vecB.normalize();
      yaw = Math.atan2(-this._vecB.x, -this._vecB.z);
    }
    this.calibAnchor = { x: this._vecA.x, z: this._vecA.z, yaw };
    this._applyAnchorAndNudge();

    if (announce) {
      audioEngine.playClick();
      this.voice.speak('Recentered.');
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
    // Release any active pool items
    if (this.pools.trains) this.pools.trains.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.coins) this.pools.coins.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.singleHurdles) this.pools.singleHurdles.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.fullHurdles) this.pools.fullHurdles.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.squatGates) this.pools.squatGates.forEach((s) => this._releasePoolSlot(s));
    if (this.pools.warnBeacons) this.pools.warnBeacons.forEach((w) => (w.visible = false));
    if (this.pools.lungePad) this.pools.lungePad.group.visible = false;
    if (this.pools.depthBars) this.pools.depthBars.forEach((b) => { b.frame.visible = false; b.fill.visible = false; });
    if (this.calibRig) this.calibRig.group.visible = false;
    const calibBar = this.root.querySelector('#xrCalibOverlayBar');
    if (calibBar) calibBar.hidden = true;

    this.paused = false;
    this.calibSamples = [];
    this.calibTimer = 0;
    this.calibVoiceCue = 4;
    this.calibPhoneWaitTimer = 0;
    this._phoneEverConnected = trackerLink.isConnected();
    this._phoneWasLive = trackerLink.isPoseLive(1500);
    this._phoneFallbackAnnounced = false;

    this.state = {
      screen: 'ready', // 'ready' | 'calib_flow' | 'calibrating' | 'countdown' | 'playing' | 'ended'
      countdownTimer: 3.0,
      lastCountdownInt: 4,
      timeRemaining: this.settings.sessionDurationSec,
      score: 0,
      combo: 1,
      bestCombo: 1,
      bannerMsg: 'STAND ON GREEN LINE & PINCH / TAP START',

      phaseId: 'cardioWave',
      phaseTimer: 0,
      phaseDuration: 18,
      phaseRepIndex: 0,
      phaseRepTotal: this.settings.repsPerSet,
      waveSpawnTimer: 0.3,
      waveNextType: 'train',
      setSpawnTimer: 0.5,
      setSpawnedCount: 0,
      loopSpeedBonus: 1.0,
      recoverySlowTimer: 0,

      // Telemetry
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

      // Active entity wrappers
      warnings: [],
      trains: [],
      coins: [],
      hurdles: [],
      squatGates: [],
      lungePad: null,
      jackBeat: null,
    };

    this._applyMatlessLayout();
    this._redrawHud({
      l: [0.35, 0.9],
      r: [0.65, 0.9],
      bodyX: 0,
      headDropM: 0,
      phoneLive: trackerLink.isPoseLive(1500),
    });
  }

  _resetAndStart() {
    this._resetState();
    this.startSoloCalibrationFlow(true);
  }

  startSoloCalibrationFlow(skipIfSaved = false) {
    if (!this.state) return;
    if (skipIfSaved && this.matlessCalib.calibrated) {
      this.recenterWorldToPlayer(false);
      this._applyMatlessLayout();
      this._startCalibration();
      return;
    }

    this._clearPhaseEntities();
    if (this.summaryBoard) this.summaryBoard.mesh.visible = false;

    this.state.screen = 'calib_flow';
    this.calibStep = 1;
    this.dwellProgress = 0;
    this._dwellLastHead = null;
    this._calibInputCooldown = 0.35;
    this.recenterWorldToPlayer(false);
    this._applyMatlessLayout();

    if (this.calibRig) this.calibRig.group.visible = true;
    const calibBar = this.root.querySelector('#xrCalibOverlayBar');
    if (calibBar) calibBar.hidden = false;

    this.state.bannerMsg = 'STEP 1/3 · LOCK CENTER & YAW';
    this._redrawDwellRing(0);
    this.voice.speak('Step 1. Face your tripod phone and pinch, pull trigger, or hold gaze steady to lock center.');
    this._startVoiceCommands();
  }

  _confirmCalibrationStep() {
    if (!this.state || this.state.screen !== 'calib_flow') return;
    audioEngine.playClick();
    this.dwellProgress = 0;
    this._calibInputCooldown = 0.35;

    if (this.calibStep === 1) {
      this.recenterWorldToPlayer(false);
      this.calibStep = 2;
      this.state.bannerMsg = `STEP 2/3 · CORRIDOR ${this.matlessCalib.widthFt.toFixed(1)} FT`;
      this._redrawDwellRing(0);
      this.voice.speak(`Step 2. Width ${this.matlessCalib.widthFt.toFixed(1)} feet. Adjust width or confirm.`);
      return;
    }

    if (this.calibStep === 2) {
      this.calibStep = 3;
      this.state.bannerMsg = 'STEP 3/3 · SOLO NUDGE & SAVE';
      this._redrawDwellRing(0);
      this.voice.speak('Step 3. Nudge floor anchor if needed, or confirm to save.');
      return;
    }

    this._finishSoloCalibAndStartStance();
  }

  _adjustWidthFt(delta) {
    const next = Math.max(
      MIN_CORRIDOR_WIDTH_FT,
      Math.min(MAX_CORRIDOR_WIDTH_FT, Math.round((this.matlessCalib.widthFt + delta) * 4) / 4)
    );
    this.matlessCalib.widthFt = next;
    this.dwellProgress = 0;
    this._applyMatlessLayout();
    trackerLink.setTrackerProfile({ corridorWidthFt: next });
    trackerLink.sendCommand('settings', { corridorWidthFt: next });
    if (this.state && this.state.screen === 'calib_flow') {
      this.state.bannerMsg = `CORRIDOR ${next.toFixed(2)} FT (${(next / 3).toFixed(2)} FT/LANE)`;
      this._redrawDwellRing(0);
    }
    audioEngine.playClick();
  }

  _applySoloNudge(dx, dz, dyaw) {
    this.matlessCalib.nudgeX = Math.max(-0.8, Math.min(0.8, (this.matlessCalib.nudgeX || 0) + dx));
    this.matlessCalib.nudgeZ = Math.max(-0.8, Math.min(0.8, (this.matlessCalib.nudgeZ || 0) + dz));
    this.matlessCalib.yawTrimRad = Math.max(-0.6, Math.min(0.6, (this.matlessCalib.yawTrimRad || 0) + dyaw));
    this.dwellProgress = 0;
    this._applyAnchorAndNudge();
    if (this.state && this.state.screen === 'calib_flow') {
      this._redrawDwellRing(0);
    }
    audioEngine.playClick();
  }

  _finishSoloCalibAndStartStance() {
    this._saveMatlessCalib(true);
    if (this.calibRig) this.calibRig.group.visible = false;
    const calibBar = this.root.querySelector('#xrCalibOverlayBar');
    if (calibBar) calibBar.hidden = true;
    const infoEl = this.root.querySelector('#xrMatlessSavedInfo');
    if (infoEl) {
      infoEl.textContent = `Saved solo anchor: ${this.matlessCalib.widthFt.toFixed(1)} ft wide (${(this.matlessCalib.widthFt / 3).toFixed(2)} ft/lane) · Solo Calibration Ready`;
    }
    this._startCalibration();
  }

  _redrawDwellRing(dt) {
    if (!this.calibRig || !this.calibRig.group.visible) return;
    const head = this._getLocalHeadPosition();
    if (dt > 0) {
      if (this._calibInputCooldown > 0) this._calibInputCooldown = Math.max(0, this._calibInputCooldown - dt);
      let moved = false;
      if (this._dwellLastHead) {
        const moveDist = Math.hypot(head.x - this._dwellLastHead.x, head.z - this._dwellLastHead.z);
        if (moveDist > 0.035) moved = true;
      }
      this._dwellLastHead = { x: head.x, y: head.y, z: head.z };

      if (moved) {
        this.dwellProgress = Math.max(0, this.dwellProgress - dt * 1.8);
      } else if (this._calibInputCooldown <= 0) {
        const holdSec = this.calibStep === 3 ? 3.5 : 2.3;
        this.dwellProgress = Math.min(1, this.dwellProgress + dt / holdSec);
        if (this.dwellProgress >= 1) {
          this._confirmCalibrationStep();
          return;
        }
      }
    }

    const pctQuant = Math.round(this.dwellProgress * 24);
    const sig = `${this.calibStep}|${this.matlessCalib.widthFt.toFixed(2)}|${this.matlessCalib.nudgeX.toFixed(2)}|${this.matlessCalib.nudgeZ.toFixed(2)}|${this.matlessCalib.yawTrimRad.toFixed(2)}|${pctQuant}`;
    if (sig === this._lastDwellSignature) return;
    this._lastDwellSignature = sig;

    const { panelCanvas: c, panelCtx: ctx, panelTex: tex } = this.calibRig;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(4, 8, 18, 0.92)';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#00f5ff';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, c.width - 12, c.height - 12);

    const titles = {
      1: 'STEP 1/3 · CENTER & YAW LOCK',
      2: 'STEP 2/3 · VIRTUAL LANE RULER',
      3: 'STEP 3/3 · SOLO NUDGE & SAVE',
    };
    const hints = {
      1: 'Face tripod phone (4 ft tick). Hold still or pinch/trigger/say "Confirm".',
      2: `Width: ${this.matlessCalib.widthFt.toFixed(2)} ft (${(this.matlessCalib.widthFt / 3).toFixed(2)} ft/lane). Stick L/R or say "Wider/Narrower".`,
      3: `Nudge X ${this.matlessCalib.nudgeX.toFixed(2)}m · Z ${this.matlessCalib.nudgeZ.toFixed(2)}m · Yaw ${Math.round((this.matlessCalib.yawTrimRad * 180) / Math.PI)}°`,
    };

    ctx.fillStyle = '#00f5ff';
    ctx.font = '700 42px Outfit, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(titles[this.calibStep], 44, 78);

    ctx.fillStyle = '#f5f8ff';
    ctx.font = '600 28px Plus Jakarta Sans, sans-serif';
    ctx.fillText(hints[this.calibStep], 44, 152, c.width - 260);

    ctx.fillStyle = '#ffd500';
    ctx.font = '600 24px "JetBrains Mono", monospace';
    ctx.fillText('Voice: "Confirm" · "Wider" · "Narrower" · "Save"', 44, 232);
    ctx.fillStyle = '#a8b4c8';
    ctx.fillText('Hold steady to auto-fill Dwell-Ring or press Trigger / Pinch', 44, 286);

    // 3D Dwell-Ring Progress Arc on the right side
    const cx = c.width - 126;
    const cy = c.height / 2;
    const radius = 78;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 16;
    ctx.stroke();

    if (this.dwellProgress > 0.01) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * this.dwellProgress);
      ctx.strokeStyle = '#39ff14';
      ctx.lineWidth = 16;
      ctx.stroke();
    }

    ctx.fillStyle = '#39ff14';
    ctx.font = '700 32px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(this.dwellProgress * 100)}%`, cx, cy);

    tex.needsUpdate = true;
  }

  _startVoiceCommands() {
    if (this._speechShouldRun) return;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;
    this._speechShouldRun = true;
    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.onresult = (ev) => {
        const res = ev.results?.[ev.results.length - 1];
        const txt = String(res?.[0]?.transcript || '').trim().toLowerCase();
        if (!txt) return;
        if (txt.includes('recenter') || txt.includes('center')) {
          this.recenterWorldToPlayer(true);
          return;
        }
        if (this.state?.screen === 'calib_flow') {
          if (txt.includes('confirm') || txt.includes('lock') || txt.includes('next') || txt.includes('done') || txt.includes('save')) {
            this._confirmCalibrationStep();
          } else if (txt.includes('wider') || txt.includes('bigger')) {
            this._adjustWidthFt(0.25);
          } else if (txt.includes('narrow') || txt.includes('smaller')) {
            this._adjustWidthFt(-0.25);
          } else if (txt.includes('left')) {
            this._applySoloNudge(-0.05, 0, 0);
          } else if (txt.includes('right')) {
            this._applySoloNudge(0.05, 0, 0);
          } else if (txt.includes('forward')) {
            this._applySoloNudge(0, -0.05, 0);
          } else if (txt.includes('back')) {
            this._applySoloNudge(0, 0.05, 0);
          }
        } else if (txt.includes('pause')) {
          this.paused = true;
        } else if (txt.includes('resume') || txt.includes('start')) {
          if (this.state?.screen === 'ready') this.startSoloCalibrationFlow(true);
          else this.paused = false;
        }
      };
      rec.onend = () => {
        if (this._speechShouldRun && this.xrSession) {
          try {
            rec.start();
          } catch {
            // Ignore restart race
          }
        }
      };
      rec.onerror = () => {
        // Silent ignore when mic denied or unsupported
      };
      rec.start();
      this._speechRec = rec;
    } catch {
      this._speechShouldRun = false;
    }
  }

  _stopVoiceCommands() {
    this._speechShouldRun = false;
    if (this._speechRec) {
      try {
        this._speechRec.onend = null;
        this._speechRec.stop();
      } catch {
        // Ignore
      }
      this._speechRec = null;
    }
  }

  _pollXrGamepads(dt) {
    if (!this.xrSession || !this.xrSession.inputSources || !this.state) return;
    for (const src of this.xrSession.inputSources) {
      const gp = src.gamepad;
      if (!gp) continue;
      const handed = src.handedness || 'none';
      const prev = this._gamepadPrevButtons.get(handed) || [];
      const btns = gp.buttons || [];
      const justPressed = (idx) => Boolean(btns[idx]?.pressed && !prev[idx]);

      if (this.state.screen === 'calib_flow') {
        const axX = Math.abs(gp.axes?.[2] ?? 0) > 0.35 ? gp.axes[2] : Math.abs(gp.axes?.[0] ?? 0) > 0.35 ? gp.axes[0] : 0;
        const axY = Math.abs(gp.axes?.[3] ?? 0) > 0.35 ? gp.axes[3] : Math.abs(gp.axes?.[1] ?? 0) > 0.35 ? gp.axes[1] : 0;
        if (this.calibStep === 2 && Math.abs(axX) > 0.45 && this._calibInputCooldown <= 0) {
          this._adjustWidthFt(axX > 0 ? 0.25 : -0.25);
          this._calibInputCooldown = 0.28;
        } else if (this.calibStep === 3) {
          if (handed === 'right' && Math.abs(axX) > 0.4) {
            this._applySoloNudge(0, 0, -axX * dt * 0.45);
          } else if (Math.abs(axX) > 0.4 || Math.abs(axY) > 0.4) {
            this._applySoloNudge(axX * dt * 0.35, axY * dt * 0.35, 0);
          }
        }
        if (justPressed(4) || justPressed(5)) {
          this._confirmCalibrationStep();
        }
      } else if (this.state.screen === 'playing') {
        // B/Y (btn 5) or Thumbstick press (btn 3) = 1-button Recenter
        if (justPressed(5) || justPressed(3)) {
          this.recenterWorldToPlayer(true);
        }
      }

      this._gamepadPrevButtons.set(
        handed,
        btns.map((b) => Boolean(b?.pressed))
      );
    }
  }

  _startCalibration() {
    this.state.screen = 'calibrating';
    this.calibSamples = [];
    this.calibTimer = 0;
    this.calibVoiceCue = 4;
    this.calibPhoneWaitTimer = 0;
    this.state.bannerMsg = 'STAND TALL... 3 (NEUTRAL STANCE)';
    trackerLink.setTrackerProfile({ corridorWidthFt: this.matlessCalib.widthFt });
    if (trackerLink.isConnected()) {
      trackerLink.sendCommand('calibStance', { corridorWidthFt: this.matlessCalib.widthFt });
    }
    this.calibVoiceCue = 3;
    this.voice.speak('Stand tall... 3');
  }

  _startCountdown() {
    this.state.screen = 'countdown';
    this.state.countdownTimer = 3.0;
    this.state.lastCountdownInt = 4;
    this.state.bannerMsg = 'GET READY!';
    this.voice.speak('Get ready! 3, 2, 1, Go!');
  }

  _startGameplay() {
    this.state.screen = 'playing';
    this.state.timeRemaining = this.settings.sessionDurationSec;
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
    this.paused = false;
    if (this.state.screen !== 'playing') {
      this.state.screen = 'playing';
      this.state.timeRemaining = this.settings.sessionDurationSec;
      this.audioBank.startMusic();
      this._enterPhase(this.settings.startPhase || 'cardioWave');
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
    const idx = order.indexOf(this.state.phaseId);
    const nextIdx = (idx + 1) % order.length;
    if (nextIdx === 0) {
      this.state.loopSpeedBonus = Math.min(1.5, this.state.loopSpeedBonus + 0.05);
      this.voice.speak('Next circuit! Awesome pace!');
    }
    this._enterPhase(order[nextIdx]);
  }

  _resolveInputs(dt) {
    // Update desktop preview keyboard helpers
    if (this.kbState.jumpTimer > 0) this.kbState.jumpTimer = Math.max(0, this.kbState.jumpTimer - dt);
    if (this.kbState.lungeTimer > 0) this.kbState.lungeTimer = Math.max(0, this.kbState.lungeTimer - dt);
    if (this.keysHeld.has('ArrowDown') || this.keysHeld.has('KeyS')) {
      this.kbState.squatHold = Math.min(0.55, this.kbState.squatHold + dt * 0.9);
    } else {
      this.kbState.squatHold = Math.max(0, this.kbState.squatHold - dt * 1.4);
    }

    const matW = this._getMatWidthM();
    const headLocal = this._getLocalHeadPosition();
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
      const lx = p.l[0];
      const ly = p.l[1];
      const rx = p.r[0];
      const ry = p.r[1];
      const headDropM = Math.max(0, this.standingHeadY - headLocal.y);
      const headJumpM = Math.max(0, headLocal.y - this.standingHeadY);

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
        lKneeLift: p.lKneeLift || 0,
        rKneeLift: p.rKneeLift || 0,
        jumpLift: p.jumpLift || 0,
        headZ_m: headLocal.z,
        armsUp: this._areXrHandsOrControllersRaisedOverhead(this.camera.position.y),
      };
    }

    // Automatic Headset-Only / >1.5s Disconnect Fallback / Desktop Preview
    const previewOffsetX = this.sessionMode === 'preview' ? this._getLaneX(this.kbState.lane) : headLocal.x;
    const clampedBodyX = Math.max(-matW / 2, Math.min(matW / 2, previewOffsetX));
    const normX = clampedBodyX / matW + 0.5;
    const strideZ = this.kbState.lungeTimer > 0 ? -0.58 : headLocal.z;

    const effectiveDropM =
      this.sessionMode === 'preview' ? this.kbState.squatHold : Math.max(0, this.standingHeadY - headLocal.y);
    const effectiveJumpM =
      this.sessionMode === 'preview'
        ? this.kbState.jumpTimer > 0
          ? 0.16
          : 0
        : Math.max(0, headLocal.y - this.standingHeadY);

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

  _laneFromMetersX(xm) {
    const laneW = this._getLaneWidthM();
    if (xm < -laneW * 0.5) return 0;
    if (xm > laneW * 0.5) return 2;
    return 1;
  }

  _spawnTrainWarn(lane) {
    const vIdx = Math.floor(Math.random() * TRAIN_SPECS.length);
    this.state.warnings.push({ lane, timer: 0.52, variantIndex: vIdx, isJackTrain: false });
    this.pools.warnBeacons[lane].visible = true;
  }

  _spawnCardioWaveTrainRow() {
    const trainLane = Math.floor(Math.random() * 3);
    const safeCandidates = [0, 1, 2].filter((l) => l !== trainLane);
    const safeLane = safeCandidates[Math.floor(Math.random() * safeCandidates.length)];

    this._spawnTrainWarn(trainLane);

    for (let i = 0; i < 3; i++) {
      const slot = this._acquirePoolSlot(this.pools.coins);
      if (slot) {
        this.state.coinsSpawned += 1;
        slot.mesh.position.set(this._getLaneX(safeLane), 0.35, -RUNWAY_LEN_M - i * 0.75);
        this.state.coins.push({ slot, lane: safeLane, z: -RUNWAY_LEN_M - i * 0.75, collected: false });
      }
    }

    if (Math.random() < 0.4) {
      this.audioBank.playSfx('sfxTrainHorn', null);
    }
  }

  _spawnJackBeat(repIndex, beat) {
    const lanes = beat === 'A' ? [1] : [0, 2];
    const coinLanes = beat === 'A' ? [0, 2] : [1];
    this.state.jackBeat = { repIndex, beat, z: -RUNWAY_LEN_M, cleared: false };

    lanes.forEach((ln) => {
      const slot = this._acquirePoolSlot(this.pools.trains);
      if (slot) {
        this.state.trainsSpawned += 1;
        slot.mesh.position.set(this._getLaneX(ln), 0.002, -RUNWAY_LEN_M);
        this.state.trains.push({ slot, lane: ln, z: -RUNWAY_LEN_M, resolved: false, isJackTrain: true });
      }
    });

    coinLanes.forEach((ln) => {
      const slot = this._acquirePoolSlot(this.pools.coins);
      if (slot) {
        this.state.coinsSpawned += 1;
        slot.mesh.position.set(this._getLaneX(ln), 0.35, -RUNWAY_LEN_M + 0.6);
        this.state.coins.push({ slot, lane: ln, z: -RUNWAY_LEN_M + 0.6, collected: false });
      }
    });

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

  _frameLoop(nowMs) {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000));
    this._lastFrameMs = nowMs;

    const input = this._resolveInputs(dt);
    this._pollXrGamepads(dt);

    // Move live 3D holographic foot rings on the real floor
    this.leftFootRing.position.set(input.leftX_m, 0.015, input.leftZ_m);
    this.rightFootRing.position.set(input.rightX_m, 0.015, input.rightZ_m);

    // Update particles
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

    // Stream 2 Hz stats back to paired tripod phone
    if (trackerLink.isConnected() && nowMs - this._lastStatsMs >= 500 && this.state) {
      this._lastStatsMs = nowMs;
      const mins = Math.floor(this.state.timeRemaining / 60);
      const secs = Math.floor(this.state.timeRemaining % 60);
      trackerLink.sendStats({
        score: this.state.score,
        phase: this.state.bannerMsg,
        rep: `${Math.min(this.state.phaseRepIndex + 1, this.state.phaseRepTotal)}/${this.state.phaseRepTotal}`,
        timer: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
        playing: this.state.screen === 'playing',
        paused: this.paused,
      });
    }

    this._redrawHud(input);
    this.renderer.render(this.scene, this.camera);
  }

  _updateState(dt, input, nowMs) {
    const st = this.state;

    if (st.screen === 'calib_flow') {
      this._redrawDwellRing(dt);
      return;
    }

    if (st.screen === 'calibrating') {
      this.calibTimer += dt;
      const headLocal = this._getLocalHeadPosition();
      if (headLocal.y > 0.6 && headLocal.y < 2.3) {
        this.calibSamples.push(headLocal.y);
      }

      if (this.calibTimer >= 1.0 && this.calibVoiceCue === 3) {
        this.calibVoiceCue = 2;
        st.bannerMsg = 'STAND TALL... 2 (HOLD STILL)';
        audioEngine.playCountdown(false);
        this.voice.speak('2');
      } else if (this.calibTimer >= 2.0 && this.calibVoiceCue === 2) {
        this.calibVoiceCue = 1;
        st.bannerMsg = 'STAND TALL... 1 (LOCKING)';
        audioEngine.playCountdown(false);
        this.voice.speak('1');
      }

      if (this.calibTimer >= 2.9) {
        const phoneNeedsWait =
          trackerLink.isPoseLive(1500) &&
          !trackerLink.getLatestPose()?.calibReady &&
          this.calibPhoneWaitTimer < 2.2;
        if (phoneNeedsWait) {
          this.calibPhoneWaitTimer += dt;
          st.bannerMsg = 'WAITING FOR PHONE BASELINE...';
          return;
        }
        if (this.calibSamples.length > 0) {
          this.standingHeadY = this.calibSamples.reduce((a, b) => a + b, 0) / this.calibSamples.length;
          this.matlessCalib.standingHeadY = this.standingHeadY;
          this._saveMatlessCalib(true);
        }
        audioEngine.playSuccess();
        this.voice.speak('Locked!');
        this._startCountdown();
      }
      return;
    }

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

    st.timeRemaining = Math.max(0, st.timeRemaining - dt);
    if (st.recoverySlowTimer > 0) st.recoverySlowTimer = Math.max(0, st.recoverySlowTimer - dt);

    if (st.prevX !== null) {
      const dx = Math.abs(input.bodyX_m - st.prevX);
      if (dx > 0.008 && dx < 0.7) st.lateralMeters += dx;
    }
    st.prevX = input.bodyX_m;

    const pace = this.settings.speedMultiplier * st.loopSpeedBonus * (st.recoverySlowTimer > 0 ? 0.62 : 1);
    const trackSpeedM = 2.4 * pace;
    const trainSpeedM = 4.6 * pace;
    const hurdleSpeedM = 2.8 * pace;
    const coinSpeedM = 2.8 * pace;

    // Scroll cyan & magenta track textures toward player (+Z / increasing v)
    if (this.textures.trackCyan) this.textures.trackCyan.offset.y += (trackSpeedM * dt) / 0.69;
    if (this.textures.trackMagenta) this.textures.trackMagenta.offset.y += (trackSpeedM * dt) / 0.69;

    // Warnings -> Spawn 3D Trains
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

    // Coins
    for (let i = st.coins.length - 1; i >= 0; i--) {
      const c = st.coins[i];
      c.z += coinSpeedM * dt;
      c.slot.mesh.position.z = c.z;
      c.slot.mesh.position.y = 0.35 + Math.sin(nowMs * 0.005 + i) * 0.05;
      c.slot.mesh.rotation.y += dt * 3.8;

      if (!c.collected && c.z >= -0.45 && c.z <= 0.35 && (leftLane === c.lane || rightLane === c.lane)) {
        c.collected = true;
        st.coinsCollected += 1;
        this._addScore(25, this._getLaneX(c.lane), 0.4, 0, 0xffd500);
        this.audioBank.playSfx('sfxCoin', () => audioEngine.playCoin(st.combo - 1));
      }

      if (c.collected || c.z > 0.9) {
        this._releasePoolSlot(c.slot);
        st.coins.splice(i, 1);
      }
    }

    // Trains (oncoming along tracks at 4.6 m/s)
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

    // Hurdles
    const isHighKnee = this.settings.hurdleStyle === 'high_knee';
    for (let i = st.hurdles.length - 1; i >= 0; i--) {
      const h = st.hurdles[i];
      h.z += hurdleSpeedM * dt;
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
        if (inLane) this._handleBump(isSingle ? this._getLaneX(h.lane) : 0, 0);
      }

      if (h.z > 1.2) {
        this._releasePoolSlot(h.slot);
        st.hurdles.splice(i, 1);
      }
    }

    // Phase-specific logic
    this._updateActivePhase(dt, pace, hurdleSpeedM, input);

    if (st.timeRemaining <= 0) {
      this._finishSession();
    }
  }

  _updateActivePhase(dt, pace, hurdleSpeedM, input) {
    const st = this.state;
    st.phaseTimer += dt;

    // Show vertical Squat Depth Bar pillars during squatGates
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
          const beamY = Math.max(1.05, Math.min(1.42, this.standingHeadY * 0.8));
          if (slot.laserBeam) {
            slot.laserBeam.position.y = beamY;
          }
          if (slot.modelWrap) {
            slot.modelWrap.scale.y = Math.max(0.75, Math.min(1.15, beamY / 1.25));
          }
          slot.banner.position.y = beamY + 0.44;
          slot.mesh.position.set(0, 0.002, -RUNWAY_LEN_M);
          st.squatGates.push({ slot, z: -RUNWAY_LEN_M, peakDropM: 0, resolved: false });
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
          // Headset-only: stepping forward into z < -0.35m in lane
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

    // Draw 3D Holographic End-of-Session Summary Board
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

    const rows = [
      ['TOTAL SCORE', st.score.toLocaleString()],
      ['BEST COMBO', `x${st.bestCombo}`],
      ['JUMPING JACKS', `${st.jumpingJacksCompleted} / ${st.jumpingJacksTotal}`],
      ['SQUATS COMPLETED', `${st.squatsCompleted} / ${st.squatsTotal}`],
      ['AVG SQUAT DEPTH', `${avgCm} cm (${avgPct}%)`],
      ['TURBO LUNGES', `${st.lungesCompleted} / ${st.lungesTotal}`],
      ['L / R LUNGE SYMMETRY', `${symPct}%`],
      ['HURDLES CLEARED', `${st.hurdlesCleared} / ${st.hurdlesTotal}`],
      ['LATERAL DISTANCE', `${st.lateralMeters.toFixed(1)} m`],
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

    ctx.fillStyle = '#ffd500';
    ctx.font = '700 34px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Pinch / Trigger or Press Start on Phone to Play Again', canvas.width / 2, canvas.height - 54);

    tex.needsUpdate = true;
    mesh.visible = true;
  }

  _redrawHud(input) {
    if (!this.hudBoard || !this.state) return;
    const st = this.state;
    const mins = Math.floor(st.timeRemaining / 60);
    const secs = Math.floor(st.timeRemaining % 60);
    const timerTxt = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const widthTxt = `${this.matlessCalib.widthFt.toFixed(1)} ft`;
    const phoneStatus = input.phoneLive
      ? `4ft Rear Phone: LIVE${trackerLink.rttMs ? ` ${trackerLink.rttMs}ms` : ''} · ${widthTxt}`
      : input.phoneFallback
        ? `HEADSET FALLBACK (>1.5s pause) · ${widthTxt}`
        : `HEADSET-ONLY MATLESS · ${widthTxt}`;

    const sig = `${st.screen}|${st.score}|${st.combo}|${timerTxt}|${st.bannerMsg}|${st.phaseRepIndex}|${phoneStatus}|${this.paused}`;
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
    ctx.font = '700 38px "JetBrains Mono", monospace';
    ctx.fillStyle = '#00f5ff';
    ctx.textAlign = 'left';
    ctx.fillText(`SCORE ${st.score.toLocaleString()}  x${st.combo}`, 36, 62);

    ctx.fillStyle = st.timeRemaining <= 10 ? '#ff3131' : '#39ff14';
    ctx.textAlign = 'right';
    ctx.fillText(timerTxt, canvas.width - 36, 62);

    const repSuffix =
      st.phaseId === 'cardioWave' || st.screen !== 'playing'
        ? ''
        : ` • ${Math.min(st.phaseRepIndex + 1, st.phaseRepTotal)}/${st.phaseRepTotal}`;
    ctx.font = '700 40px Outfit, sans-serif';
    ctx.fillStyle = '#ffd500';
    ctx.textAlign = 'center';
    ctx.fillText(this.paused ? 'PAUSED' : `${st.bannerMsg}${repSuffix}`, canvas.width / 2, 140);

    ctx.font = '600 26px "JetBrains Mono", monospace';
    ctx.fillStyle = input.phoneLive ? '#39ff14' : input.phoneFallback ? '#ffd500' : '#a8b4c8';
    ctx.fillText(phoneStatus, canvas.width / 2, 210);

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
      this.recenterWorldToPlayer(true);
      return;
    }
    if (e.code === 'KeyN') {
      this._skipOrAdvancePhase();
      return;
    }
    if (e.code === 'Escape') {
      this.endXrSession();
      return;
    }
    if (!this.state) return;

    if (this.state.screen === 'ready' && (e.code === 'Space' || e.code === 'Enter')) {
      e.preventDefault();
      this.startSoloCalibrationFlow(true);
      return;
    }
    if (this.state.screen === 'calib_flow') {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        this._confirmCalibrationStep();
        return;
      }
      if (e.code === 'KeyK') {
        this._finishSoloCalibAndStartStance();
        return;
      }
      if (this.calibStep === 2) {
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') this._adjustWidthFt(-0.25);
        if (e.code === 'ArrowRight' || e.code === 'KeyD') this._adjustWidthFt(0.25);
      } else if (this.calibStep === 3) {
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') this._applySoloNudge(-0.04, 0, 0);
        if (e.code === 'ArrowRight' || e.code === 'KeyD') this._applySoloNudge(0.04, 0, 0);
        if (e.code === 'ArrowUp' || e.code === 'KeyW') this._applySoloNudge(0, -0.04, 0);
        if (e.code === 'ArrowDown' || e.code === 'KeyS') this._applySoloNudge(0, 0.04, 0);
        if (e.code === 'KeyQ') this._applySoloNudge(0, 0, 0.03);
        if (e.code === 'KeyE') this._applySoloNudge(0, 0, -0.03);
      }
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
    this._stopVoiceCommands();
    window.removeEventListener('resize', this._onResizeBound);
    window.removeEventListener('keydown', this._onKeyDownBound);
    window.removeEventListener('keyup', this._onKeyUpBound);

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
