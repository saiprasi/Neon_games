import { audioEngine } from './audio.js';
import { cameraManager } from './camera.js';
import { poseEngine } from './poseEngine.js';
import { drawNeonCircle, drawNeonLine, drawNeonText } from './renderer.js';

const PEERJS_CDN_URL = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const STORAGE_HEADSET_CODE = 'lk_tracker_room_code_v1';
const STORAGE_PHONE_CODE = 'lk_phone_room_code_v1';
const PEER_PREFIX = 'ncd-';

let peerJsLoadPromise = null;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function footGroundPoint(lm) {
  if (!lm) return { x: 0.5, y: 0.85 };
  return lm;
}

function resolveAnatomicalFootCam(landmarks, side) {
  const heel = landmarks[`${side}_heel`];
  const toe = landmarks[`${side}_foot_index`];
  const ankle = landmarks[`${side}_ankle`];
  if (heel && toe && (heel.visibility ?? 1) > 0.3 && (toe.visibility ?? 1) > 0.3) {
    return { x: heel.x * 0.45 + toe.x * 0.55, y: heel.y * 0.45 + toe.y * 0.55 };
  }
  if (toe && (toe.visibility ?? 1) > 0.3) return { x: toe.x, y: toe.y };
  return footGroundPoint(ankle);
}

/**
 * Lazy-loads PeerJS only when MR Headset Pairing or Phone Foot Tracker mode is activated.
 */
export function ensurePeerJsLoaded() {
  if (typeof window !== 'undefined' && typeof window.Peer === 'function') {
    return Promise.resolve(window.Peer);
  }
  if (peerJsLoadPromise) return peerJsLoadPromise;

  peerJsLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PEERJS_CDN_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      if (typeof window.Peer === 'function') {
        resolve(window.Peer);
      } else {
        peerJsLoadPromise = null;
        reject(new Error('PeerJS loaded but window.Peer is unavailable.'));
      }
    };
    script.onerror = () => {
      peerJsLoadPromise = null;
      reject(new Error('Failed to load PeerJS from unpkg CDN.'));
    };
    document.head.appendChild(script);
  });

  return peerJsLoadPromise;
}

export function generateRoomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function getSavedHeadsetRoomCode() {
  try {
    const code = localStorage.getItem(STORAGE_HEADSET_CODE) || '';
    return /^\d{4}$/.test(code) ? code : '';
  } catch {
    return '';
  }
}

export function saveHeadsetRoomCode(code) {
  try {
    if (/^\d{4}$/.test(code)) {
      localStorage.setItem(STORAGE_HEADSET_CODE, code);
    }
  } catch {
    // Ignore storage errors
  }
}

function getOrCreatePhoneRoomCode() {
  try {
    const existing = localStorage.getItem(STORAGE_PHONE_CODE) || '';
    if (/^\d{4}$/.test(existing)) return existing;
    const fresh = generateRoomCode();
    localStorage.setItem(STORAGE_PHONE_CODE, fresh);
    return fresh;
  } catch {
    return generateRoomCode();
  }
}

/**
 * Zero-backend WebRTC DataChannel bridge between 4 ft Rear-Camera Tripod Phone & XR Headset.
 * Uses unordered low-latency JSON DataChannel (reliable: false, serialization: 'json').
 */
class TrackerLink {
  constructor() {
    this.role = null; // 'phone' | 'headset' | null
    this.peer = null;
    this.conn = null;
    this.roomCode = '';
    this.status = 'idle'; // 'idle' | 'loading' | 'waiting' | 'connecting' | 'connected' | 'error'
    this.errorMsg = '';
    this.rttMs = null;

    this.trackerProfile = {
      cameraFacing: 'rear',
      distanceFt: 4,
      corridorWidthFt: 5.0,
      ultraWideHint: true,
      calibReady: false,
    };

    this.phoneBaseline = {
      centerX: 0.5,
      shoulderWidthCam: 0.18,
      hipY: 0.54,
      leftAnkleY: 0.85,
      rightAnkleY: 0.85,
      torsoLength: 0.26,
      collecting: false,
      collectStartedMs: 0,
      samples: [],
    };

    this.latestPose = null;
    this.lastPoseReceivedMs = 0;
    this.latestStats = null;

    this._pingTimer = null;
    this._statusListeners = new Set();
    this._commandListeners = new Set();
    this._statsListeners = new Set();
  }

  setTrackerProfile(partial = {}) {
    this.trackerProfile = { ...this.trackerProfile, ...partial };
  }

  getTrackerProfile() {
    return { ...this.trackerProfile };
  }

  startCorridorBaselineCapture(corridorWidthFt = null) {
    if (typeof corridorWidthFt === 'number' && Number.isFinite(corridorWidthFt)) {
      this.trackerProfile.corridorWidthFt = clamp(corridorWidthFt, 3.5, 6.5);
    }
    this.trackerProfile.calibReady = false;
    this.phoneBaseline.collecting = true;
    this.phoneBaseline.collectStartedMs = performance.now();
    this.phoneBaseline.samples = [];
  }

  _ingestCorridorBaselineSample(landmarks) {
    const ls = landmarks.left_shoulder;
    const rs = landmarks.right_shoulder;
    const lh = landmarks.left_hip;
    const rh = landmarks.right_hip;
    const la = landmarks.left_ankle;
    const ra = landmarks.right_ankle;
    if (!ls || !rs || !lh || !rh || !la || !ra) return;

    const shoulderY = (ls.y + rs.y) * 0.5;
    const hipY = (lh.y + rh.y) * 0.5;
    const centerX = (lh.x + rh.x) * 0.5;
    const shoulderWidthCam = Math.max(0.08, Math.abs(ls.x - rs.x));
    const torsoLength = Math.max(0.1, hipY - shoulderY);

    this.phoneBaseline.samples.push({
      centerX,
      shoulderWidthCam,
      hipY,
      leftAnkleY: la.y,
      rightAnkleY: ra.y,
      torsoLength,
    });

    const elapsed = performance.now() - this.phoneBaseline.collectStartedMs;
    if (this.phoneBaseline.samples.length >= 16 && elapsed >= 1100) {
      const list = this.phoneBaseline.samples;
      const avg = (k) => list.reduce((acc, s) => acc + s[k], 0) / list.length;
      this.phoneBaseline.centerX = avg('centerX');
      this.phoneBaseline.shoulderWidthCam = clamp(avg('shoulderWidthCam'), 0.09, 0.42);
      this.phoneBaseline.hipY = avg('hipY');
      this.phoneBaseline.leftAnkleY = avg('leftAnkleY');
      this.phoneBaseline.rightAnkleY = avg('rightAnkleY');
      this.phoneBaseline.torsoLength = Math.max(0.1, avg('torsoLength'));
      this.phoneBaseline.collecting = false;
      this.phoneBaseline.samples = [];
      this.trackerProfile.calibReady = true;
    }
  }

  /**
   * Normalizes feet to anatomical Left/Right (l, r in [0..1]) relative to the 4 ft matless standing corridor.
   */
  normalizeCorridorPose(playerState) {
    if (!playerState || !playerState.detected || !playerState.landmarks) {
      return null;
    }
    const lm = playerState.landmarks;

    if (this.phoneBaseline.collecting) {
      this._ingestCorridorBaselineSample(lm);
    } else if (!this.trackerProfile.calibReady) {
      // Auto-capture initial corridor baseline passively when player stands in view
      this.startCorridorBaselineCapture();
      this._ingestCorridorBaselineSample(lm);
    }

    const base = this.phoneBaseline;
    const lens = cameraManager.getActiveLensInfo();
    const isRear = lens.facing === 'rear';
    this.trackerProfile.cameraFacing = lens.facing;
    this.trackerProfile.ultraWideHint = lens.ultraWideHint;

    const corridorWidthM = clamp(this.trackerProfile.corridorWidthFt || 5.0, 3.5, 6.5) * 0.3048;
    const defaultShoulderSpan = lens.ultraWideHint ? 0.15 : 0.22;
    const shoulderSpan = this.trackerProfile.calibReady ? base.shoulderWidthCam : defaultShoulderSpan;
    const corridorSpanCam = clamp((corridorWidthM / 0.40) * shoulderSpan, 0.34, 0.94);

    const leftCam = resolveAnatomicalFootCam(lm, 'left');
    const rightCam = resolveAnatomicalFootCam(lm, 'right');

    // Rear unmirrored camera faces the player, so player's anatomical Left is +X in camera space.
    // Front mirrored camera has already flipped X in poseEngine, so player's Left is -X.
    const mirrored = cameraManager.isMirrored();
    const mapX = (camX) => {
      const dx = mirrored ? camX - base.centerX : base.centerX - camX;
      return clamp(0.5 + dx / corridorSpanCam, 0, 1);
    };

    const torso = Math.max(0.1, base.torsoLength || 0.26);
    const mapY = (camY, baseAnkleY) => {
      const forwardRatio = clamp((camY - baseAnkleY) / (torso * 0.42), 0, 1);
      return clamp(0.88 - forwardRatio * 0.70, 0.05, 0.98);
    };

    const lX = mapX(leftCam.x);
    const lY = mapY(leftCam.y, base.leftAnkleY);
    const rX = mapX(rightCam.x);
    const rY = mapY(rightCam.y, base.rightAnkleY);

    const currentHipY =
      lm.left_hip && lm.right_hip ? (lm.left_hip.y + lm.right_hip.y) * 0.5 : base.hipY;
    const currentLeftAnkleY = lm.left_ankle ? lm.left_ankle.y : base.leftAnkleY;
    const currentRightAnkleY = lm.right_ankle ? lm.right_ankle.y : base.rightAnkleY;

    return {
      l: [lX, lY],
      r: [rX, rY],
      hipDrop: Math.max(0, (currentHipY - base.hipY) / torso),
      lKneeLift: Math.max(0, (base.leftAnkleY - currentLeftAnkleY) / torso),
      rKneeLift: Math.max(0, (base.rightAnkleY - currentRightAnkleY) / torso),
      jumpLift: Math.max(0, (base.hipY - currentHipY) / torso),
      calibReady: Boolean(this.trackerProfile.calibReady),
      cameraFacing: isRear ? 'rear' : 'front',
      distanceFt: this.trackerProfile.distanceFt,
    };
  }

  subscribeStatus(fn) {
    this._statusListeners.add(fn);
    return () => this._statusListeners.delete(fn);
  }

  onCommand(fn) {
    this._commandListeners.add(fn);
    return () => this._commandListeners.delete(fn);
  }

  onStats(fn) {
    this._statsListeners.add(fn);
    return () => this._statsListeners.delete(fn);
  }

  _notifyStatus() {
    const snap = this.getStatusSnapshot();
    for (const fn of this._statusListeners) {
      try {
        fn(snap);
      } catch (err) {
        console.warn('TrackerLink status listener error:', err);
      }
    }
  }

  getStatusSnapshot() {
    return {
      role: this.role,
      roomCode: this.roomCode,
      status: this.status,
      errorMsg: this.errorMsg,
      rttMs: this.rttMs,
      connected: this.isConnected(),
      poseLive: this.isPoseLive(),
      trackerProfile: this.getTrackerProfile(),
      latestStats: this.latestStats,
    };
  }

  isConnected() {
    return Boolean(this.conn && this.conn.open && this.status === 'connected');
  }

  isPoseLive(maxAgeMs = 1500) {
    if (!this.isConnected() || !this.latestPose) return false;
    return performance.now() - this.lastPoseReceivedMs <= maxAgeMs;
  }

  getPoseAgeMs() {
    if (!this.latestPose || !this.lastPoseReceivedMs) return Infinity;
    return Math.max(0, performance.now() - this.lastPoseReceivedMs);
  }

  getLatestPose() {
    return this.latestPose;
  }

  _startPingLoop() {
    this._stopPingLoop();
    this._pingTimer = setInterval(() => {
      if (this.conn && this.conn.open) {
        this.sendPacket({ t: 'ping', ts: performance.now() });
      }
    }, 1500);
  }

  _stopPingLoop() {
    if (this._pingTimer) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
  }

  _attachConnection(conn) {
    if (this.conn && this.conn !== conn) {
      try {
        this.conn.close();
      } catch {
        // Ignore close errors
      }
    }

    this.conn = conn;

    conn.on('open', () => {
      this.status = 'connected';
      this.errorMsg = '';
      this._startPingLoop();
      this.sendPacket({ t: 'ping', ts: performance.now() });
      this._notifyStatus();
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.t === 'pose') {
        this.latestPose = msg;
        this.lastPoseReceivedMs = performance.now();
        return;
      }

      if (msg.t === 'ping') {
        this.sendPacket({ t: 'pong', ts: msg.ts });
        return;
      }

      if (msg.t === 'pong' && typeof msg.ts === 'number') {
        const measured = Math.max(1, Math.round(performance.now() - msg.ts));
        this.rttMs = this.rttMs === null ? measured : Math.round(this.rttMs * 0.65 + measured * 0.35);
        this._notifyStatus();
        return;
      }

      if (msg.t === 'stats') {
        this.latestStats = msg;
        for (const fn of this._statsListeners) {
          try {
            fn(msg);
          } catch (err) {
            console.warn('TrackerLink stats listener error:', err);
          }
        }
        return;
      }

      if (msg.t === 'cmd') {
        for (const fn of this._commandListeners) {
          try {
            fn(msg);
          } catch (err) {
            console.warn('TrackerLink cmd listener error:', err);
          }
        }
      }
    });

    conn.on('close', () => {
      this._stopPingLoop();
      if (this.conn === conn) {
        this.conn = null;
        this.rttMs = null;
        this.status = this.role === 'phone' && this.peer && !this.peer.destroyed ? 'waiting' : 'idle';
        this._notifyStatus();
      }
    });

    conn.on('error', (err) => {
      console.warn('TrackerLink DataChannel error:', err);
      this.errorMsg = err?.message || 'WebRTC channel error';
      this._notifyStatus();
    });
  }

  sendPacket(payload) {
    if (!this.conn || !this.conn.open) return false;
    try {
      this.conn.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  sendCorridorPosePacket(corridorPose) {
    if (!corridorPose) return false;
    const r4 = (n) => Math.round(Number(n || 0) * 10000) / 10000;
    const r3 = (n) => Math.round(Math.max(0, Number(n || 0)) * 1000) / 1000;

    return this.sendPacket({
      t: 'pose',
      l: [r4(corridorPose.l[0]), r4(corridorPose.l[1])],
      r: [r4(corridorPose.r[0]), r4(corridorPose.r[1])],
      hipDrop: r3(corridorPose.hipDrop),
      lKneeLift: r3(corridorPose.lKneeLift),
      rKneeLift: r3(corridorPose.rKneeLift),
      jumpLift: r3(corridorPose.jumpLift),
      calibReady: Boolean(corridorPose.calibReady),
      cameraFacing: corridorPose.cameraFacing || 'rear',
      distanceFt: corridorPose.distanceFt || 4,
      ts: Math.round(performance.now()),
    });
  }

  sendPosePacket(playerState) {
    const normalized = this.normalizeCorridorPose(playerState);
    if (!normalized) return false;
    return this.sendCorridorPosePacket(normalized);
  }

  sendCommand(action, payload = {}) {
    return this.sendPacket({ t: 'cmd', action, payload });
  }

  sendStats(stats) {
    return this.sendPacket({ t: 'stats', ...stats });
  }

  async startPhoneHost(requestedCode = null) {
    this.disconnect();
    this.role = 'phone';
    this.status = 'loading';
    this.errorMsg = '';
    const code = /^\d{4}$/.test(String(requestedCode || '')) ? String(requestedCode) : getOrCreatePhoneRoomCode();
    this.roomCode = code;
    try {
      localStorage.setItem(STORAGE_PHONE_CODE, code);
    } catch {
      // Ignore
    }
    this._notifyStatus();

    const PeerCtor = await ensurePeerJsLoaded();

    return new Promise((resolve, reject) => {
      const peerId = `${PEER_PREFIX}${code}`;
      const peer = new PeerCtor(peerId, { debug: 0 });
      this.peer = peer;

      peer.on('open', () => {
        if (this.peer !== peer) return;
        this.status = 'waiting';
        this.errorMsg = '';
        this._notifyStatus();
        resolve(code);
      });

      peer.on('connection', (conn) => {
        if (this.peer !== peer) return;
        this._attachConnection(conn);
      });

      peer.on('error', (err) => {
        if (this.peer !== peer) return;
        console.warn('TrackerLink Phone Host Peer error:', err);
        if (err && err.type === 'unavailable-id') {
          const fresh = generateRoomCode();
          this.startPhoneHost(fresh).then(resolve).catch(reject);
          return;
        }
        this.status = 'error';
        this.errorMsg = err?.message || 'Peer signaling error';
        this._notifyStatus();
        reject(err);
      });
    });
  }

  async connectHeadsetToPhone(rawCode) {
    const code = String(rawCode || '').trim();
    if (!/^\d{4}$/.test(code)) {
      this.status = 'error';
      this.errorMsg = 'Enter a valid 4-digit pairing code.';
      this._notifyStatus();
      throw new Error(this.errorMsg);
    }

    this.disconnect();
    this.role = 'headset';
    this.roomCode = code;
    this.status = 'loading';
    this.errorMsg = '';
    saveHeadsetRoomCode(code);
    this._notifyStatus();

    const PeerCtor = await ensurePeerJsLoaded();

    return new Promise((resolve, reject) => {
      const peer = new PeerCtor(undefined, { debug: 0 });
      this.peer = peer;
      let settled = false;

      const timeoutId = setTimeout(() => {
        if (!settled && this.status !== 'connected') {
          settled = true;
          this.status = 'error';
          this.errorMsg = `Timed out connecting to phone ${code}. Make sure Phone Foot Tracker mode is open.`;
          this._notifyStatus();
          reject(new Error(this.errorMsg));
        }
      }, 12000);

      peer.on('open', () => {
        if (this.peer !== peer) return;
        this.status = 'connecting';
        this._notifyStatus();

        const conn = peer.connect(`${PEER_PREFIX}${code}`, {
          reliable: false,
          serialization: 'json',
        });
        this._attachConnection(conn);

        conn.on('open', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timeoutId);
            resolve(true);
          }
        });
      });

      peer.on('error', (err) => {
        if (this.peer !== peer) return;
        clearTimeout(timeoutId);
        this.status = 'error';
        this.errorMsg =
          err?.type === 'peer-unavailable'
            ? `Phone room ${code} not found. Check the 4-digit code on your tripod phone.`
            : err?.message || 'Unable to connect to phone tracker.';
        this._notifyStatus();
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });
  }

  disconnect() {
    this._stopPingLoop();
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // Ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }
    this.role = null;
    this.status = 'idle';
    this.errorMsg = '';
    this.rttMs = null;
    this.latestPose = null;
    this.lastPoseReceivedMs = 0;
    this.latestStats = null;
    this.trackerProfile.calibReady = false;
    this._notifyStatus();
  }
}

export const trackerLink = new TrackerLink();

/**
 * Minimal Battery-Saving Rear-Camera 4 ft Tripod Phone Tracker UI.
 * Shows only: 4-digit pairing code, connection status (LIVE / PING),
 * anatomical L/R foot overlay, and a Remote Recenter button.
 */
export class PhoneTrackerNodeUI {
  constructor(rootEl, { onExitToHub } = {}) {
    this.root = rootEl;
    this.onExitToHub = onExitToHub || (() => {});

    this._rafId = null;
    this._lastSendMs = 0;
    this._unsubStatus = null;
    this._unsubCmd = null;
  }

  async open() {
    this.destroy(false);
    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('runner-open');

    this.root.innerHTML = `
      <div class="tracker-node-shell tracker-minimal-shell">
        <header class="tracker-node-header">
          <button type="button" class="runner-ctrl-btn" id="trackerBackBtn">&larr; Hub</button>
          <span class="tracker-conn-badge" id="trackerConnBadge">WAITING...</span>
        </header>

        <main class="tracker-minimal-grid">
          <section class="tracker-card tracker-code-card">
            <span class="tracker-label">HEADSET PAIRING CODE</span>
            <div class="tracker-big-code tabular-nums" id="trackerBigCode">----</div>
            <button type="button" class="btn-solid-cyan tracker-recenter-main-btn" id="remoteRecenterBtn">
              Remote Recenter
            </button>
          </section>

          <section class="tracker-card tracker-mat-card">
            <div class="tracker-mat-head">
              <span class="tracker-label">ANATOMICAL L / R FOOT OVERLAY (4 FT REAR)</span>
            </div>
            <canvas id="trackerMatCanvas" class="tracker-mat-canvas" width="465" height="270"></canvas>
          </section>
        </main>
      </div>
    `;

    this._bindEvents();

    trackerLink.setTrackerProfile({
      cameraFacing: 'rear',
      distanceFt: 4,
      corridorWidthFt: 5.0,
      ultraWideHint: true,
      calibReady: false,
    });
    trackerLink.startCorridorBaselineCapture(5.0);

    await cameraManager.startRearUltraWideCamera();
    if (!poseEngine.isReady && !poseEngine.isInitializing) {
      poseEngine.init();
    }

    try {
      await trackerLink.startPhoneHost();
    } catch (err) {
      console.warn('Phone host startup issue:', err);
    }

    this._startLoop();
  }

  _bindEvents() {
    this.root.querySelector('#trackerBackBtn').addEventListener('click', () => {
      this.destroy(true);
      this.onExitToHub();
    });

    this.root.querySelector('#remoteRecenterBtn').addEventListener('click', () => {
      audioEngine.unlock();
      trackerLink.sendCommand('recenter');
    });

    const badgeEl = this.root.querySelector('#trackerConnBadge');
    const codeEl = this.root.querySelector('#trackerBigCode');

    const updateStatusUi = (snap) => {
      codeEl.textContent = snap.roomCode || '----';
      if (snap.connected) {
        const pingTxt = snap.rttMs !== null ? `PING ${snap.rttMs} ms` : 'PING --';
        badgeEl.textContent = `LIVE · ${pingTxt}`;
        badgeEl.className = 'tracker-conn-badge is-live tabular-nums';
      } else if (snap.status === 'waiting') {
        badgeEl.textContent = 'WAITING · PING --';
        badgeEl.className = 'tracker-conn-badge is-waiting tabular-nums';
      } else if (snap.status === 'error') {
        badgeEl.textContent = 'ERROR';
        badgeEl.className = 'tracker-conn-badge is-error';
      } else {
        badgeEl.textContent = 'CONNECTING...';
        badgeEl.className = 'tracker-conn-badge';
      }
    };

    this._unsubStatus = trackerLink.subscribeStatus(updateStatusUi);
    updateStatusUi(trackerLink.getStatusSnapshot());

    this._unsubCmd = trackerLink.onCommand((cmd) => {
      if (cmd?.action === 'calibStance') {
        trackerLink.startCorridorBaselineCapture(cmd.payload?.corridorWidthFt);
      }
    });
  }

  _startLoop() {
    const matCanvas = this.root.querySelector('#trackerMatCanvas');
    const matCtx = matCanvas.getContext('2d');

    const stepLoop = (now) => {
      if (this.root.hidden) return;

      const playerState = poseEngine.step(now);
      const corridorPose = trackerLink.normalizeCorridorPose(playerState);

      // Stream compact 30 Hz anatomical foot packets over WebRTC DataChannel
      if (corridorPose && trackerLink.isConnected() && now - this._lastSendMs >= 33) {
        this._lastSendMs = now;
        trackerLink.sendCorridorPosePacket(corridorPose);
      }

      // Render dark OLED-friendly anatomical L / R foot overlay
      const W = matCanvas.width;
      const H = matCanvas.height;
      matCtx.fillStyle = '#000000';
      matCtx.fillRect(0, 0, W, H);

      for (let i = 1; i < 3; i++) {
        drawNeonLine(matCtx, (i / 3) * W, 0, (i / 3) * W, H, 'rgba(0, 245, 255, 0.28)', 1.5);
      }
      drawNeonLine(matCtx, 0, H * 0.84, W, H * 0.84, 'rgba(57, 255, 20, 0.45)', 1.5);

      if (corridorPose) {
        const lx = corridorPose.l[0] * W;
        const ly = corridorPose.l[1] * H;
        const rx = corridorPose.r[0] * W;
        const ry = corridorPose.r[1] * H;

        drawNeonLine(matCtx, lx, ly, rx, ry, 'rgba(255, 213, 0, 0.42)', 1.5);
        drawNeonCircle(matCtx, lx, ly, 16, '#00f5ff', 2.5, 0.45);
        drawNeonText(matCtx, 'L', lx, ly, '#ffffff', '700 13px "JetBrains Mono", monospace');
        drawNeonCircle(matCtx, rx, ry, 16, '#ff2bd6', 2.5, 0.45);
        drawNeonText(matCtx, 'R', rx, ry, '#ffffff', '700 13px "JetBrains Mono", monospace');
      } else {
        drawNeonText(
          matCtx,
          poseEngine.isReady ? 'Stand ~4 ft in front of rear camera' : 'Starting rear pose tracker...',
          W / 2,
          H / 2,
          '#76849b',
          '500 14px "Plus Jakarta Sans", sans-serif'
        );
      }

      this._rafId = requestAnimationFrame(stepLoop);
    };

    this._rafId = requestAnimationFrame(stepLoop);
  }

  destroy(disconnectLink = true) {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._unsubStatus) {
      this._unsubStatus();
      this._unsubStatus = null;
    }
    if (this._unsubCmd) {
      this._unsubCmd();
      this._unsubCmd = null;
    }
    if (disconnectLink && trackerLink.role === 'phone') {
      trackerLink.disconnect();
    }
    this.root.innerHTML = '';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('runner-open');
  }
}
