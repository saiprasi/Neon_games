import { cameraManager } from './camera.js';
import { floorHomography } from './homography.js';

const STORAGE_STANCE_CALIB = 'lk_stance_calibration_v1';
const MEDIAPIPE_CDN_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest';
const MEDIAPIPE_WASM_URL = `${MEDIAPIPE_CDN_BASE}/wasm`;
const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

export const TRACKED_LANDMARK_MAP = {
  nose: 0,
  left_shoulder: 11,
  right_shoulder: 12,
  left_wrist: 15,
  right_wrist: 16,
  left_hip: 23,
  right_hip: 24,
  left_knee: 25,
  right_knee: 26,
  left_ankle: 27,
  right_ankle: 28,
  left_heel: 29,
  right_heel: 30,
  left_foot_index: 31,
  right_foot_index: 32,
};

export const SKELETON_BONES = [
  ['left_shoulder', 'right_shoulder'],
  ['left_shoulder', 'left_wrist'],
  ['right_shoulder', 'right_wrist'],
  ['left_shoulder', 'left_hip'],
  ['right_shoulder', 'right_hip'],
  ['left_hip', 'right_hip'],
  ['left_hip', 'left_knee'],
  ['right_hip', 'right_knee'],
  ['left_knee', 'left_ankle'],
  ['right_knee', 'right_ankle'],
  ['left_ankle', 'left_heel'],
  ['left_ankle', 'left_foot_index'],
  ['left_heel', 'left_foot_index'],
  ['right_ankle', 'right_heel'],
  ['right_ankle', 'right_foot_index'],
  ['right_heel', 'right_foot_index'],
];

/**
 * Lightweight One-Euro Filter (Casiez et al.) for jitter-free, low-lag pose smoothing.
 */
export class OneEuroFilter {
  constructor(minCutoff = 1.4, beta = 0.08, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  _alpha(cutoff, dt) {
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / dt);
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  filter(x, tSec) {
    if (this.tPrev === null || this.xPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = tSec;
      return x;
    }

    const dt = Math.max(1 / 240, Math.min(0.25, tSec - this.tPrev));
    this.tPrev = tSec;

    const dx = (x - this.xPrev) / dt;
    const aD = this._alpha(this.dCutoff, dt);
    const edx = aD * dx + (1 - aD) * this.dxPrev;
    this.dxPrev = edx;

    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const a = this._alpha(cutoff, dt);
    const filtered = a * x + (1 - a) * this.xPrev;
    this.xPrev = filtered;
    return filtered;
  }
}

const DEFAULT_STANCE = {
  calibrated: false,
  standingHipY: 0.54,
  standingAnkleY: 0.85,
  standingLeftAnkleY: 0.85,
  standingRightAnkleY: 0.85,
  standingShoulderY: 0.28,
  torsoLength: 0.26,
  shoulderWidth: 0.18,
  calibratedAt: null,
};

/**
 * Shared MediaPipe Pose Landmarker (Lite) + One-Euro Smoothing + Floor Mapping Engine.
 * Decouples inference from 60fps canvas rendering.
 */
export class PoseEngine {
  constructor() {
    this.landmarker = null;
    this.isInitializing = false;
    this.isReady = false;
    this.initError = null;
    this.delegateUsed = null;

    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
    this.smoothedFps = 0;
    this.detected = false;

    this.filters = this._createFilterBank();
    this.stanceCalibration = this._loadStanceCalibration();
    this.playerState = this._createEmptyState();

    this._listeners = new Set();
  }

  _createFilterBank() {
    const bank = {};
    for (const name of Object.keys(TRACKED_LANDMARK_MAP)) {
      bank[name] = {
        x: new OneEuroFilter(1.5, 0.1, 1.0),
        y: new OneEuroFilter(1.5, 0.1, 1.0),
        z: new OneEuroFilter(1.2, 0.05, 1.0),
      };
    }
    return bank;
  }

  resetFilters() {
    for (const f of Object.values(this.filters)) {
      f.x.reset();
      f.y.reset();
      f.z.reset();
    }
  }

  _loadStanceCalibration() {
    try {
      const raw = sessionStorage.getItem(STORAGE_STANCE_CALIB) || localStorage.getItem(STORAGE_STANCE_CALIB);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.standingHipY === 'number' && typeof parsed.torsoLength === 'number') {
          return { ...DEFAULT_STANCE, ...parsed, calibrated: true };
        }
      }
    } catch {
      // Ignore storage errors
    }
    return { ...DEFAULT_STANCE };
  }

  saveStanceCalibration(calib) {
    const merged = {
      ...DEFAULT_STANCE,
      ...calib,
      calibrated: true,
      calibratedAt: Date.now(),
    };
    this.stanceCalibration = merged;
    try {
      const serialized = JSON.stringify(merged);
      sessionStorage.setItem(STORAGE_STANCE_CALIB, serialized);
      localStorage.setItem(STORAGE_STANCE_CALIB, serialized);
    } catch {
      // Ignore storage errors
    }
    this.playerState.calibration = { ...this.stanceCalibration };
    this._notify();
    return merged;
  }

  resetStanceCalibration() {
    this.stanceCalibration = { ...DEFAULT_STANCE };
    try {
      sessionStorage.removeItem(STORAGE_STANCE_CALIB);
      localStorage.removeItem(STORAGE_STANCE_CALIB);
    } catch {
      // Ignore storage errors
    }
    this.playerState.calibration = { ...this.stanceCalibration };
    this._notify();
  }

  getStanceCalibration() {
    return { ...this.stanceCalibration };
  }

  _createEmptyState() {
    return {
      detected: false,
      timestamp: 0,
      fps: 0,
      landmarks: {},
      rawList: [],
      floor: {
        leftFoot: { x: 0.35, y: 0.5, clampedX: 0.35, clampedY: 0.5, inBounds: false },
        rightFoot: { x: 0.65, y: 0.5, clampedX: 0.65, clampedY: 0.5, inBounds: false },
        bodyCenter: { x: 0.5, y: 0.5, clampedX: 0.5, clampedY: 0.5, inBounds: false },
      },
      calibration: { ...this.stanceCalibration },
      squatDepthRatio: 0,
      leftFootLiftRatio: 0,
      rightFootLiftRatio: 0,
      jumpLiftRatio: 0,
    };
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
        console.error('PoseEngine listener error:', err);
      }
    }
  }

  async _importVisionPackage() {
    const candidates = [
      MEDIAPIPE_CDN_BASE,
      `${MEDIAPIPE_CDN_BASE}/+esm`,
    ];
    let lastErr = null;
    for (const url of candidates) {
      try {
        const mod = await import(/* @vite-ignore */ url);
        if (mod && mod.FilesetResolver && mod.PoseLandmarker) {
          return mod;
        }
        if (mod && mod.default && mod.default.FilesetResolver && mod.default.PoseLandmarker) {
          return mod.default;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Failed to load @mediapipe/tasks-vision from jsDelivr.');
  }

  async init() {
    if (this.isReady && this.landmarker) return true;
    if (this.isInitializing) {
      // Wait for ongoing initialization
      while (this.isInitializing) {
        await new Promise((r) => setTimeout(r, 60));
      }
      return this.isReady;
    }

    this.isInitializing = true;
    this.initError = null;
    this._notify();

    try {
      const visionPkg = await this._importVisionPackage();
      const { FilesetResolver, PoseLandmarker } = visionPkg;
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);

      try {
        this.landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: POSE_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        this.delegateUsed = 'GPU';
      } catch (gpuErr) {
        console.warn('GPU delegate unavailable, falling back to CPU:', gpuErr);
        this.landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: POSE_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        this.delegateUsed = 'CPU';
      }

      this.isReady = true;
      this.initError = null;
      this._notify();
      return true;
    } catch (err) {
      console.error('PoseEngine initialization failed:', err);
      this.initError = err?.message || 'Unable to load MediaPipe Pose Landmarker.';
      this.isReady = false;
      this._notify();
      return false;
    } finally {
      this.isInitializing = false;
      this._notify();
    }
  }

  /**
   * Call from any 60 FPS loop; runs MediaPipe inference ONLY when a new video frame arrives.
   */
  step(nowMs = performance.now()) {
    if (!this.isReady || !this.landmarker) {
      return this.playerState;
    }

    const video = cameraManager.getVideoElement();
    if (!cameraManager.isActive() || video.readyState < 2 || video.videoWidth === 0) {
      if (this.playerState.detected) {
        this.playerState.detected = false;
        this.detected = false;
      }
      return this.playerState;
    }

    // Decouple inference from 60fps render rate
    if (video.currentTime === this.lastVideoTime) {
      return this.playerState;
    }

    this.lastVideoTime = video.currentTime;

    if (this.lastDetectMs > 0) {
      const dtDetect = nowMs - this.lastDetectMs;
      if (dtDetect > 0) {
        const instFps = 1000 / dtDetect;
        this.smoothedFps = this.smoothedFps === 0 ? instFps : this.smoothedFps * 0.85 + instFps * 0.15;
      }
    }
    this.lastDetectMs = nowMs;

    let result;
    try {
      result = this.landmarker.detectForVideo(video, nowMs);
    } catch (err) {
      console.warn('Pose detection frame skipped:', err);
      return this.playerState;
    }

    const rawPose = result && result.landmarks && result.landmarks[0];
    if (!rawPose || rawPose.length < 33) {
      this.playerState.detected = false;
      this.playerState.timestamp = nowMs;
      this.playerState.fps = Math.round(this.smoothedFps);
      this.detected = false;
      return this.playerState;
    }

    const mirrored = cameraManager.isMirrored();
    const tSec = nowMs / 1000;
    const smoothedLandmarks = {};
    const rawList = [];

    for (const [name, idx] of Object.entries(TRACKED_LANDMARK_MAP)) {
      const lm = rawPose[idx];
      if (!lm) continue;
      const rawX = mirrored ? 1 - lm.x : lm.x;
      const f = this.filters[name];
      const sx = f.x.filter(rawX, tSec);
      const sy = f.y.filter(lm.y, tSec);
      const sz = f.z.filter(lm.z || 0, tSec);

      smoothedLandmarks[name] = {
        x: sx,
        y: sy,
        z: sz,
        visibility: lm.visibility ?? 1,
      };
      rawList[idx] = smoothedLandmarks[name];
    }

    // Foot ground-contact points: blend heel + foot_index (or ankle fallback) for steady mat contact
    const leftGroundCam = this._computeFootGroundPoint(
      smoothedLandmarks.left_heel,
      smoothedLandmarks.left_foot_index,
      smoothedLandmarks.left_ankle
    );
    const rightGroundCam = this._computeFootGroundPoint(
      smoothedLandmarks.right_heel,
      smoothedLandmarks.right_foot_index,
      smoothedLandmarks.right_ankle
    );

    const leftFloor = floorHomography.cameraToFloor(leftGroundCam.x, leftGroundCam.y);
    const rightFloor = floorHomography.cameraToFloor(rightGroundCam.x, rightGroundCam.y);

    const centerCamX = (leftGroundCam.x + rightGroundCam.x) * 0.5;
    const centerCamY = (leftGroundCam.y + rightGroundCam.y) * 0.5;
    const bodyCenter = floorHomography.cameraToFloor(centerCamX, centerCamY);

    // Kinematic ratios relative to calibrated neutral stance
    const cal = this.stanceCalibration;
    const torso = Math.max(0.08, cal.torsoLength || 0.26);
    const currentHipY = (smoothedLandmarks.left_hip.y + smoothedLandmarks.right_hip.y) * 0.5;
    const currentLeftAnkleY = smoothedLandmarks.left_ankle.y;
    const currentRightAnkleY = smoothedLandmarks.right_ankle.y;

    const squatDepthRatio = (currentHipY - cal.standingHipY) / torso;
    const leftFootLiftRatio = (cal.standingLeftAnkleY - currentLeftAnkleY) / torso;
    const rightFootLiftRatio = (cal.standingRightAnkleY - currentRightAnkleY) / torso;
    const jumpLiftRatio = (cal.standingHipY - currentHipY) / torso;

    this.detected = true;
    this.playerState = {
      detected: true,
      timestamp: nowMs,
      fps: Math.round(this.smoothedFps),
      landmarks: smoothedLandmarks,
      rawList,
      floor: {
        leftFoot: leftFloor,
        rightFoot: rightFloor,
        bodyCenter,
      },
      calibration: { ...cal },
      squatDepthRatio,
      leftFootLiftRatio,
      rightFootLiftRatio,
      jumpLiftRatio,
    };

    return this.playerState;
  }

  _computeFootGroundPoint(heel, footIndex, ankle) {
    if (heel && footIndex && (heel.visibility ?? 1) > 0.35 && (footIndex.visibility ?? 1) > 0.35) {
      return {
        x: heel.x * 0.45 + footIndex.x * 0.55,
        y: heel.y * 0.45 + footIndex.y * 0.55,
      };
    }
    if (footIndex && (footIndex.visibility ?? 1) > 0.35) {
      return { x: footIndex.x, y: footIndex.y };
    }
    return { x: ankle.x, y: ankle.y };
  }

  getPlayerState() {
    return this.playerState;
  }
}

export const poseEngine = new PoseEngine();
