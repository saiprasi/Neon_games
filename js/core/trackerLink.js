import Peer from 'peerjs';
import QRCode from 'qrcode';
import { audioEngine } from './audio.js';
import { cameraManager } from './camera.js';
import { poseEngine } from './poseEngine.js';
import { drawNeonCircle, drawNeonLine, drawNeonText } from './renderer.js';

const STORAGE_HEADSET_CODE = 'lk_weheal_headset_code_v1';
const STORAGE_PHONE_CODE = 'lk_weheal_phone_code_v1';
const PEER_PREFIX = 'weheal-';

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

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
 * Extracts 4 digits from either "5760" or "weheal-5760". Returns "" if invalid.
 */
export function normalizeRoomCode(raw) {
  const str = String(raw || '').trim();
  const stripped = str.replace(/^weheal[-_\s]*/i, '').replace(/\D/g, '');
  if (/^\d{4}$/.test(stripped)) return stripped;
  const match = str.match(/(\d{4})/);
  return match ? match[1] : '';
}

export function formatFullRoomCode(raw) {
  const digits = normalizeRoomCode(raw);
  return digits ? `${PEER_PREFIX}${digits}` : '';
}

export function generateRoomCode(excludeCode = '') {
  let code = String(Math.floor(1000 + Math.random() * 9000));
  if (excludeCode && code === excludeCode) {
    code = String(Math.floor(1000 + Math.random() * 9000));
  }
  return code;
}

export function getSavedHeadsetRoomCode() {
  try {
    const sess = sessionStorage.getItem(STORAGE_HEADSET_CODE) || '';
    const sessDigits = normalizeRoomCode(sess);
    if (sessDigits) return sessDigits;
    const local = localStorage.getItem(STORAGE_HEADSET_CODE) || '';
    return normalizeRoomCode(local);
  } catch {
    return '';
  }
}

export function saveHeadsetRoomCode(code) {
  const digits = normalizeRoomCode(code);
  if (!digits) return;
  try {
    sessionStorage.setItem(STORAGE_HEADSET_CODE, digits);
    localStorage.setItem(STORAGE_HEADSET_CODE, digits);
  } catch {
    // Ignore storage errors
  }
}

export function getSavedPhoneRoomCode() {
  try {
    const sess = sessionStorage.getItem(STORAGE_PHONE_CODE) || '';
    const sessDigits = normalizeRoomCode(sess);
    if (sessDigits) return sessDigits;
    const local = localStorage.getItem(STORAGE_PHONE_CODE) || '';
    return normalizeRoomCode(local);
  } catch {
    return '';
  }
}

export function savePhoneRoomCode(code) {
  const digits = normalizeRoomCode(code);
  if (!digits) return;
  try {
    sessionStorage.setItem(STORAGE_PHONE_CODE, digits);
    localStorage.setItem(STORAGE_PHONE_CODE, digits);
  } catch {
    // Ignore storage errors
  }
}

function getOrCreateHeadsetRoomCode() {
  const existing = getSavedHeadsetRoomCode();
  if (existing) return existing;
  const fresh = generateRoomCode();
  saveHeadsetRoomCode(fresh);
  return fresh;
}

export function getPairingUrl(code) {
  const full = formatFullRoomCode(code);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?mode=tracker&code=${encodeURIComponent(full)}`;
}

export async function renderPairingQrToCanvas(canvasEl, code, opts = {}) {
  const digits = normalizeRoomCode(code);
  if (!canvasEl || !digits) return false;
  const url = getPairingUrl(digits);
  try {
    await QRCode.toCanvas(canvasEl, url, {
      width: opts.size || canvasEl.width || 240,
      margin: opts.margin ?? 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: opts.dark || '#040812',
        light: opts.light || '#ffffff',
      },
    });
    return true;
  } catch (err) {
    console.warn('QR generation failed:', err);
    return false;
  }
}

const MIRROR_JOINTS = [
  ['n', 'nose'],
  ['ls', 'left_shoulder'],
  ['rs', 'right_shoulder'],
  ['lw', 'left_wrist'],
  ['rw', 'right_wrist'],
  ['lh', 'left_hip'],
  ['rh', 'right_hip'],
  ['lk', 'left_knee'],
  ['rk', 'right_knee'],
  ['la', 'left_ankle'],
  ['ra', 'right_ankle'],
];

/**
 * Zero-backend PeerJS WebRTC DataChannel bridge between Quest Headset (Host: weheal-XXXX)
 * and 4 ft Rear-Camera Tripod Phone (Client connecting via QR or room code).
 */
class TrackerLink {
  constructor() {
    this.role = null; // 'phone' | 'headset' | null
    this.peer = null;
    this.conn = null;
    this.roomCode = getSavedHeadsetRoomCode() || '';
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
    this._retryTimer = null;
    this._hostReconnectTimer = null;
    this._hostReconnectAttempts = 0;
    this._hostStartPromise = null;
    this._statusListeners = new Set();
    this._commandListeners = new Set();
    this._statsListeners = new Set();
  }

  _buildPeerOptions() {
    return {
      debug: 0,
      config: {
        iceServers: ICE_SERVERS,
      },
    };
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
   * Normalizes feet to anatomical Left/Right (l, r in [0..1]) plus compact 2D skeleton for mirrors.
   */
  normalizeCorridorPose(playerState) {
    if (!playerState || !playerState.detected || !playerState.landmarks) {
      return null;
    }
    const lm = playerState.landmarks;

    if (this.phoneBaseline.collecting) {
      this._ingestCorridorBaselineSample(lm);
    } else if (!this.trackerProfile.calibReady) {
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

    const skel = {};
    for (const [shortKey, lmName] of MIRROR_JOINTS) {
      const pt = lm[lmName];
      if (pt && (pt.visibility ?? 1) > 0.2) {
        // Notice: poseEngine already flipped x when mirrored === true
        skel[shortKey] = [
          Math.round(clamp(pt.x, 0, 1) * 1000) / 1000,
          Math.round(clamp(pt.y, 0, 1) * 1000) / 1000,
        ];
      }
    }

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
      fps: playerState.fps || 0,
      skel,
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
      peerId: this.roomCode ? `${PEER_PREFIX}${this.roomCode}` : '',
      pairingUrl: this.roomCode ? getPairingUrl(this.roomCode) : '',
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

  _clearRetryTimer() {
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
  }

  _clearHostReconnectTimer() {
    if (this._hostReconnectTimer) {
      clearTimeout(this._hostReconnectTimer);
      this._hostReconnectTimer = null;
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
      this._clearRetryTimer();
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
        this.status = this.role === 'headset' && this.peer && !this.peer.destroyed && !this.peer.disconnected ? 'waiting' : 'idle';
        this._notifyStatus();
      }
    });

    conn.on('error', (err) => {
      if (this.conn !== conn) return;
      console.warn('TrackerLink DataChannel error:', err);
      this.errorMsg = err?.message || err?.type || 'WebRTC channel error';
      this.status = 'error';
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
      fps: corridorPose.fps || 0,
      skel: corridorPose.skel || null,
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

  /**
   * Reuses an active/initializing headset PeerJS host if healthy; otherwise starts it cleanly.
   */
  async ensureHeadsetHostActive() {
    if (
      this.role === 'headset' &&
      this.roomCode &&
      this.peer &&
      !this.peer.destroyed &&
      !this.peer.disconnected &&
      (this.status === 'waiting' || this.status === 'connected' || this.status === 'loading')
    ) {
      if (this._hostStartPromise) {
        try {
          await this._hostStartPromise;
        } catch {
          // Handled inside status listeners
        }
      }
      return this.roomCode;
    }
    return this.startHeadsetHost(getSavedHeadsetRoomCode() || null);
  }

  /**
   * Disconnects current headset host, picks a new 4-digit code, saves to sessionStorage, and re-hosts.
   */
  async refreshHeadsetHost() {
    const fresh = generateRoomCode(this.roomCode || getSavedHeadsetRoomCode());
    saveHeadsetRoomCode(fresh);
    return this.startHeadsetHost(fresh);
  }

  /**
   * Quest Headset opens Peer ID `weheal-XXXX` and displays QR + room code on both 2D Hub & 3D WebXR lobby.
   */
  async startHeadsetHost(requestedCode = null) {
    this.disconnect();
    this.role = 'headset';
    this.status = 'loading';
    this.errorMsg = '';
    this._hostReconnectAttempts = 0;
    const digits = normalizeRoomCode(requestedCode) || getOrCreateHeadsetRoomCode();
    this.roomCode = digits;
    saveHeadsetRoomCode(digits);
    this._notifyStatus();

    const startPromise = new Promise((resolve, reject) => {
      const peerId = `${PEER_PREFIX}${digits}`;
      const peer = new Peer(peerId, this._buildPeerOptions());
      this.peer = peer;
      let settled = false;

      const scheduleReconnect = () => {
        if (this.peer !== peer || peer.destroyed) return;
        if (this._hostReconnectTimer) return;
        if (this._hostReconnectAttempts >= 4) {
          if (!this.isConnected()) {
            this.status = 'error';
            this.errorMsg = 'Disconnected from PeerJS signaling server';
            this._notifyStatus();
          }
          return;
        }
        this._hostReconnectAttempts += 1;
        const delayMs = 1500 * this._hostReconnectAttempts;
        console.warn(
          `TrackerLink Headset Host signaling dropped (${peerId}); reconnecting in ${delayMs}ms (attempt ${this._hostReconnectAttempts}/4)...`
        );
        this._hostReconnectTimer = setTimeout(() => {
          this._hostReconnectTimer = null;
          if (this.peer !== peer || peer.destroyed) return;
          try {
            if (peer.disconnected) {
              peer.reconnect();
            }
          } catch (reconnectErr) {
            console.warn(`TrackerLink Headset Host reconnect failed (${peerId}):`, reconnectErr);
            if (!this.isConnected()) {
              this.status = 'error';
              this.errorMsg = 'Disconnected from PeerJS signaling server';
              this._notifyStatus();
            }
          }
        }, delayMs);
      };

      peer.on('open', () => {
        if (this.peer !== peer) return;
        this._clearHostReconnectTimer();
        this._hostReconnectAttempts = 0;
        this.status = this.isConnected() ? 'connected' : 'waiting';
        this.errorMsg = '';
        this._notifyStatus();
        if (!settled) {
          settled = true;
          resolve(digits);
        }
      });

      peer.on('connection', (conn) => {
        if (this.peer !== peer) return;
        this._attachConnection(conn);
      });

      peer.on('disconnected', () => {
        if (this.peer !== peer || peer.destroyed) return;
        scheduleReconnect();
      });

      peer.on('error', (err) => {
        if (this.peer !== peer) return;
        if (err && err.type === 'unavailable-id') {
          console.warn(`TrackerLink room ${peerId} unavailable; rotating code.`);
          const fresh = generateRoomCode(digits);
          saveHeadsetRoomCode(fresh);
          this.startHeadsetHost(fresh).then(resolve).catch(reject);
          settled = true;
          return;
        }
        if (
          (err?.type === 'network' || err?.type === 'socket-closed' || err?.type === 'disconnected') &&
          !peer.destroyed &&
          this._hostReconnectAttempts < 4
        ) {
          scheduleReconnect();
          return;
        }
        console.warn(`TrackerLink Headset Host Peer error (${peerId}):`, err);
        this.status = 'error';
        this.errorMsg = err?.message || err?.type || 'Peer signaling error';
        this._notifyStatus();
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });

    this._hostStartPromise = startPromise;
    return startPromise;
  }

  /**
   * Tripod Phone connects to Quest Headset (`weheal-XXXX`) via PeerJS DataChannel.
   */
  async connectPhoneToHeadset(rawCode, { autoRetry = true } = {}) {
    const digits = normalizeRoomCode(rawCode);
    if (!digits) {
      this.status = 'error';
      this.errorMsg = 'Enter a valid room code (e.g. weheal-5760 or 5760).';
      this._notifyStatus();
      throw new Error(this.errorMsg);
    }

    this.disconnect();
    this.role = 'phone';
    this.roomCode = digits;
    this.status = 'connecting';
    this.errorMsg = '';
    savePhoneRoomCode(digits);
    this._notifyStatus();

    return new Promise((resolve, reject) => {
      const peer = new Peer(undefined, this._buildPeerOptions());
      this.peer = peer;
      let settled = false;
      let phoneReconnectAttempts = 0;

      const attemptDial = () => {
        if (this.peer !== peer || peer.destroyed || !peer.open) return;
        this.status = 'connecting';
        this._notifyStatus();

        const conn = peer.connect(`${PEER_PREFIX}${digits}`, {
          reliable: false,
          serialization: 'json',
        });
        this._attachConnection(conn);

        conn.on('open', () => {
          if (!settled) {
            settled = true;
            resolve(true);
          }
        });
      };

      peer.on('open', () => {
        if (this.peer !== peer) return;
        phoneReconnectAttempts = 0;
        attemptDial();
      });

      peer.on('disconnected', () => {
        if (this.peer !== peer || peer.destroyed) return;
        if (phoneReconnectAttempts < 3) {
          phoneReconnectAttempts += 1;
          console.warn(`TrackerLink Phone Client signaling dropped; reconnecting (${phoneReconnectAttempts}/3)...`);
          this._clearRetryTimer();
          this._retryTimer = setTimeout(() => {
            if (this.peer !== peer || peer.destroyed) return;
            try {
              if (peer.disconnected) peer.reconnect();
            } catch (reconnectErr) {
              console.warn('TrackerLink Phone Client reconnect failed:', reconnectErr);
            }
          }, 1500 * phoneReconnectAttempts);
          return;
        }
        const msg = 'Disconnected from PeerJS signaling server';
        console.warn('TrackerLink Phone Client disconnected:', msg);
        if (!this.isConnected()) {
          this.status = 'error';
          this.errorMsg = msg;
          this._notifyStatus();
        }
      });

      peer.on('error', (err) => {
        if (this.peer !== peer) return;
        if (autoRetry && err?.type === 'peer-unavailable') {
          this.status = 'waiting';
          this.errorMsg = `Waiting for headset room weheal-${digits}... retrying`;
          this._notifyStatus();
          this._clearRetryTimer();
          this._retryTimer = setTimeout(() => {
            if (this.peer === peer && !this.isConnected()) {
              attemptDial();
            }
          }, 2500);
          if (!settled) {
            settled = true;
            resolve(false);
          }
          return;
        }
        if (
          (err?.type === 'network' || err?.type === 'socket-closed') &&
          !peer.destroyed &&
          phoneReconnectAttempts < 3
        ) {
          return;
        }
        console.warn('TrackerLink Phone Client Peer error:', err);
        this.status = 'error';
        this.errorMsg =
          err?.type === 'peer-unavailable'
            ? `Headset room weheal-${digits} not found. Check the code on the hub or inside XR.`
            : err?.message || err?.type || 'Unable to reach headset.';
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
    this._clearRetryTimer();
    this._clearHostReconnectTimer();
    this._hostReconnectAttempts = 0;
    this._hostStartPromise = null;

    const prevConn = this.conn;
    this.conn = null;
    if (prevConn) {
      try {
        prevConn.removeAllListeners?.();
        prevConn.close();
      } catch {
        // Ignore
      }
    }

    const prevPeer = this.peer;
    this.peer = null;
    if (prevPeer) {
      try {
        prevPeer.removeAllListeners?.();
        prevPeer.destroy();
      } catch {
        // Ignore
      }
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

const MIRROR_BONES = [
  ['ls', 'rs'],
  ['ls', 'lw'],
  ['rs', 'rw'],
  ['ls', 'lh'],
  ['rs', 'rh'],
  ['lh', 'rh'],
  ['lh', 'lk'],
  ['rh', 'rk'],
  ['lk', 'la'],
  ['rk', 'ra'],
];

/**
 * Draws live MediaPipe skeleton + anatomical L/R foot indicators on a canvas.
 * Optionally draws a live <video> camera preview underneath for the dedicated /tracker page.
 */
export function drawMirrorSkeletonOnCanvas(
  ctx,
  W,
  H,
  posePacket,
  { videoEl = null, mirrored = false } = {}
) {
  ctx.fillStyle = '#03060f';
  ctx.fillRect(0, 0, W, H);

  if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
    ctx.save();
    if (mirrored) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(videoEl, 0, 0, W, H);
    ctx.restore();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.fillRect(0, 0, W, H);
  }

  for (let i = 1; i < 3; i++) {
    drawNeonLine(ctx, (i / 3) * W, 0, (i / 3) * W, H, 'rgba(0, 245, 255, 0.25)', 1.5);
  }
  drawNeonLine(ctx, 0, H * 0.88, W, H * 0.88, 'rgba(57, 255, 20, 0.45)', 1.5);

  if (!posePacket) {
    drawNeonText(
      ctx,
      poseEngine.isReady ? 'Aim rear camera at your legs (~4 ft back)...' : 'Loading MediaPipe leg tracker...',
      W * 0.5,
      H * 0.5,
      '#cbd5e1',
      '600 16px "Plus Jakarta Sans", sans-serif'
    );
    return;
  }

  const sk = posePacket.skel;
  if (sk) {
    for (const [aKey, bKey] of MIRROR_BONES) {
      const a = sk[aKey];
      const b = sk[bKey];
      if (!a || !b) continue;
      drawNeonLine(ctx, a[0] * W, a[1] * H, b[0] * W, b[1] * H, 'rgba(0, 245, 255, 0.9)', 3);
    }
    if (sk.n) {
      drawNeonCircle(ctx, sk.n[0] * W, sk.n[1] * H, 10, '#ffd500', 2, 0.25);
    }
    if (sk.la) {
      const lx = sk.la[0] * W;
      const ly = sk.la[1] * H;
      drawNeonCircle(ctx, lx, ly, 15, '#00f5ff', 3, 0.45);
      drawNeonText(ctx, 'L', lx, ly, '#ffffff', '700 13px "JetBrains Mono", monospace');
    }
    if (sk.ra) {
      const rx = sk.ra[0] * W;
      const ry = sk.ra[1] * H;
      drawNeonCircle(ctx, rx, ry, 15, '#ff2bd6', 3, 0.45);
      drawNeonText(ctx, 'R', rx, ry, '#ffffff', '700 13px "JetBrains Mono", monospace');
    }
  } else if (posePacket.l && posePacket.r) {
    const lx = posePacket.l[0] * W;
    const ly = posePacket.l[1] * H;
    const rx = posePacket.r[0] * W;
    const ry = posePacket.r[1] * H;
    drawNeonCircle(ctx, lx, ly, 16, '#00f5ff', 3, 0.45);
    drawNeonText(ctx, 'L', lx, ly, '#ffffff', '700 13px "JetBrains Mono", monospace');
    drawNeonCircle(ctx, rx, ry, 16, '#ff2bd6', 3, 0.45);
    drawNeonText(ctx, 'R', rx, ry, '#ffffff', '700 13px "JetBrains Mono", monospace');
  }

  const hasAnkles = Boolean(sk?.la && sk?.ra);
  const framingOk = Boolean(posePacket.calibReady || hasAnkles);
  ctx.fillStyle = framingOk ? '#39ff14' : '#ffd500';
  ctx.font = '700 14px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(
    hasAnkles ? 'FRAMING OK · L / R ANKLES LOCKED' : 'STEP BACK SO BOTH ANKLES APPEAR',
    12,
    22
  );
  if (posePacket.fps) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#00f5ff';
    ctx.fillText(`${posePacket.fps} FPS`, W - 12, 22);
  }
}

/**
 * Dedicated Rear-Camera Phone Foot Tracker Screen (/tracker, /?mode=tracker, or Phone Foot Tracker tab).
 * Replaces the 15-game hub completely when active.
 */
export class PhoneTrackerNodeUI {
  constructor(rootEl, { initialCode = '', onSwitchMode, onExitToHub } = {}) {
    this.root = rootEl;
    this.initialCode = normalizeRoomCode(initialCode);
    this.onSwitchMode = onSwitchMode || (() => {});
    this.onExitToHub = onExitToHub || (() => {});

    this._rafId = null;
    this._lastSendMs = 0;
    this._unsubStatus = null;
    this._unsubCmd = null;
  }

  async open(overrideCode = null) {
    this.destroy(false);
    const activeDigits =
      normalizeRoomCode(overrideCode) || this.initialCode || getSavedPhoneRoomCode() || '';
    const formattedCode = activeDigits ? `${PEER_PREFIX}${activeDigits}` : '';

    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('runner-open');

    this.root.innerHTML = `
      <div class="tracker-node-shell tracker-minimal-shell">
        <header class="tracker-node-header">
          <button type="button" class="runner-ctrl-btn" id="trackerBackBtn">&larr; Back to Hub</button>
          <div class="mode-switcher-bar is-compact" id="trackerModeBar" role="group" aria-label="Session Mode">
            <button type="button" class="mode-switch-btn" data-tracker-mode="projector">2D Floor Projector</button>
            <button type="button" class="mode-switch-btn" data-tracker-mode="xr">MR / VR Headset</button>
            <button type="button" class="mode-switch-btn is-active" data-tracker-mode="tracker">Phone Foot Tracker</button>
          </div>
          <span class="tracker-conn-badge" id="trackerConnBadge">${formattedCode ? 'Connecting...' : 'Waiting for code'}</span>
        </header>

        <main class="tracker-minimal-grid">
          <section class="tracker-card tracker-code-card">
            <span class="tracker-label">HEADSET ROOM CODE (weheal-XXXX)</span>
            <div class="xr-pair-row" style="justify-content:center; width:100%;">
              <input
                type="text"
                autocomplete="off"
                autocapitalize="none"
                spellcheck="false"
                maxlength="14"
                class="xr-code-input tabular-nums"
                style="width:190px;"
                id="phoneCodeInput"
                placeholder="weheal-5760"
                value="${formattedCode}"
              />
              <button type="button" class="btn-solid-cyan" id="phoneConnectBtn">Connect</button>
            </div>
            <p class="tracker-hint" id="phoneLinkMsg">
              ${formattedCode ? `Connecting to ${formattedCode}...` : 'Waiting for room code from headset hub or QR code.'}
            </p>
            <div class="tracker-calib-actions" style="justify-content:center;">
              <button type="button" class="btn-outline" id="phoneSwitchLensBtn">Lens: Rear Camera</button>
              <button type="button" class="btn-solid-lime" id="remoteRecenterBtn">Remote Recenter</button>
            </div>
          </section>

          <section class="tracker-card tracker-mat-card">
            <div class="tracker-mat-head">
              <span class="tracker-label">LIVE REAR CAMERA · SKELETON &amp; L / R FEET</span>
              <span class="tracker-fps-readout tabular-nums" id="phoneLensTag">REAR · 4 FT</span>
            </div>
            <canvas id="trackerMatCanvas" class="tracker-mat-canvas" width="640" height="480" style="aspect-ratio:4/3;"></canvas>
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
    this._refreshLensButton();
    if (!poseEngine.isReady && !poseEngine.isInitializing) {
      poseEngine.init();
    }

    if (activeDigits) {
      try {
        await trackerLink.connectPhoneToHeadset(activeDigits, { autoRetry: true });
      } catch (err) {
        console.error('Phone auto-connect failed:', err);
      }
    }

    this._startLoop();
  }

  _refreshLensButton() {
    const btn = this.root.querySelector('#phoneSwitchLensBtn');
    const tag = this.root.querySelector('#phoneLensTag');
    const info = cameraManager.getActiveLensInfo();
    if (btn) {
      btn.textContent = info.ultraWideHint
        ? 'Lens: 0.5x Ultra-Wide'
        : info.facing === 'front'
          ? 'Lens: Front (Switch)'
          : 'Lens: Rear 1x (Switch)';
    }
    if (tag) {
      tag.textContent = info.facing === 'front' ? 'FRONT MIRROR' : info.ultraWideHint ? 'REAR 0.5x' : 'REAR 1x';
    }
  }

  _bindEvents() {
    this.root.querySelector('#trackerBackBtn').addEventListener('click', () => {
      this.destroy(true);
      this.onExitToHub('xr');
    });

    this.root.querySelectorAll('[data-tracker-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.trackerMode;
        if (nextMode !== 'tracker') {
          this.destroy(true);
          this.onSwitchMode(nextMode);
        }
      });
    });

    const codeInput = this.root.querySelector('#phoneCodeInput');
    const connectBtn = this.root.querySelector('#phoneConnectBtn');
    const msgEl = this.root.querySelector('#phoneLinkMsg');

    const doConnect = async () => {
      audioEngine.unlock();
      const digits = normalizeRoomCode(codeInput.value);
      if (!digits) {
        msgEl.textContent = 'Enter a valid code like weheal-5760 or 5760.';
        return;
      }
      codeInput.value = `${PEER_PREFIX}${digits}`;
      try {
        await trackerLink.connectPhoneToHeadset(digits, { autoRetry: true });
      } catch (err) {
        msgEl.textContent = `Error: ${err?.message || 'Unable to connect.'}`;
      }
    };

    connectBtn.addEventListener('click', doConnect);
    codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doConnect();
    });

    this.root.querySelector('#phoneSwitchLensBtn').addEventListener('click', async () => {
      await cameraManager.cycleCameraLens();
      trackerLink.startCorridorBaselineCapture();
      this._refreshLensButton();
    });

    this.root.querySelector('#remoteRecenterBtn').addEventListener('click', () => {
      audioEngine.unlock();
      trackerLink.sendCommand('recenter');
    });

    const badgeEl = this.root.querySelector('#trackerConnBadge');

    const updateStatusUi = (snap) => {
      if (snap.roomCode && document.activeElement !== codeInput && snap.role === 'phone') {
        codeInput.value = `${PEER_PREFIX}${snap.roomCode}`;
      }
      if (snap.connected) {
        const pingTxt = snap.rttMs !== null ? `${snap.rttMs} ms ping` : '-- ms ping';
        badgeEl.textContent = `LIVE · ${pingTxt}`;
        badgeEl.className = 'tracker-conn-badge is-live tabular-nums';
        msgEl.textContent = `Streaming live 3D leg landmarks to weheal-${snap.roomCode}.`;
      } else if (snap.status === 'connecting') {
        badgeEl.textContent = 'Connecting...';
        badgeEl.className = 'tracker-conn-badge is-waiting tabular-nums';
        msgEl.textContent = `Connecting to weheal-${snap.roomCode}...`;
      } else if (snap.status === 'waiting') {
        badgeEl.textContent = 'Connecting...';
        badgeEl.className = 'tracker-conn-badge is-waiting tabular-nums';
        msgEl.textContent = snap.errorMsg || `Waiting for headset room weheal-${snap.roomCode}...`;
      } else if (snap.status === 'error') {
        badgeEl.textContent = `Error: ${snap.errorMsg || 'Connection failed'}`;
        badgeEl.className = 'tracker-conn-badge is-error';
        msgEl.textContent = `Error: ${snap.errorMsg || 'Check the room code and try again.'}`;
      } else {
        badgeEl.textContent = 'Waiting for code';
        badgeEl.className = 'tracker-conn-badge';
      }
    };

    this._unsubStatus = trackerLink.subscribeStatus(updateStatusUi);
    updateStatusUi(trackerLink.getStatusSnapshot());

    this._unsubCmd = trackerLink.onCommand((cmd) => {
      if (cmd?.action === 'calibStance') {
        trackerLink.startCorridorBaselineCapture(cmd.payload?.corridorWidthFt);
      } else if (cmd?.action === 'settings' && typeof cmd.payload?.corridorWidthFt === 'number') {
        trackerLink.setTrackerProfile({ corridorWidthFt: cmd.payload.corridorWidthFt });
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

      if (corridorPose && trackerLink.isConnected() && now - this._lastSendMs >= 33) {
        this._lastSendMs = now;
        trackerLink.sendCorridorPosePacket(corridorPose);
      }

      const video = cameraManager.isActive() ? cameraManager.getVideoElement() : null;
      drawMirrorSkeletonOnCanvas(matCtx, matCanvas.width, matCanvas.height, corridorPose, {
        videoEl: video,
        mirrored: cameraManager.isMirrored(),
      });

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
