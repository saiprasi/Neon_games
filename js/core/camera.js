const STORAGE_DEVICE_ID = 'lk_camera_device_id_v1';
const STORAGE_MIRROR_MAP = 'lk_camera_mirror_map_v1';

/**
 * Smartphone Camera & Lens Switcher
 * Captures strictly at low resolution (640x480 @ 30fps) for minimal latency and cool CPU/GPU.
 */
export class CameraManager {
  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;

    this.stream = null;
    this.devices = [];
    this.activeDeviceId = this._loadSavedDeviceId();
    this.mirrorMap = this._loadMirrorMap();
    this.lastError = null;
    this.isStarting = false;
    this._listeners = new Set();
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _notify() {
    for (const cb of this._listeners) {
      try {
        cb(this);
      } catch (err) {
        console.error('Camera listener error:', err);
      }
    }
  }

  _loadSavedDeviceId() {
    try {
      return localStorage.getItem(STORAGE_DEVICE_ID) || '';
    } catch {
      return '';
    }
  }

  _saveDeviceId(deviceId) {
    try {
      if (deviceId) {
        localStorage.setItem(STORAGE_DEVICE_ID, deviceId);
      }
    } catch {
      // Ignore storage errors
    }
  }

  _loadMirrorMap() {
    try {
      const raw = localStorage.getItem(STORAGE_MIRROR_MAP);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  _saveMirrorMap() {
    try {
      localStorage.setItem(STORAGE_MIRROR_MAP, JSON.stringify(this.mirrorMap));
    } catch {
      // Ignore storage errors
    }
  }

  isSupported() {
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  isActive() {
    return Boolean(this.stream && this.video.readyState >= 2);
  }

  getVideoElement() {
    return this.video;
  }

  getStream() {
    return this.stream;
  }

  getDevices() {
    return this.devices;
  }

  getActiveDeviceId() {
    return this.activeDeviceId;
  }

  getActiveDevice() {
    return this.devices.find((d) => d.deviceId === this.activeDeviceId) || null;
  }

  getLastError() {
    return this.lastError;
  }

  formatLensLabel(device, index) {
    const raw = (device.label || '').trim();
    if (!raw) {
      return `Camera ${index + 1}`;
    }

    const lower = raw.toLowerCase();
    const isFront = lower.includes('front') || lower.includes('user') || lower.includes('selfie');
    const isBack = lower.includes('back') || lower.includes('rear') || lower.includes('environment');

    if (isFront) {
      return `Front Camera (${raw})`;
    }
    if (lower.includes('ultra') || lower.includes('0.5') || lower.includes('wide-angle') || lower.includes('camera2 2')) {
      return `Rear Ultra-Wide 0.5x (${raw})`;
    }
    if (lower.includes('tele') || lower.includes('2x') || lower.includes('3x') || lower.includes('5x')) {
      return `Rear Telephoto (${raw})`;
    }
    if (isBack || lower.includes('camera2 0')) {
      return `Rear Main 1x (${raw})`;
    }
    return `Camera ${index + 1}: ${raw}`;
  }

  _inferDefaultMirror(device) {
    if (!device || !device.label) return false;
    const lower = device.label.toLowerCase();
    return lower.includes('front') || lower.includes('user') || lower.includes('selfie');
  }

  isMirrored() {
    const id = this.activeDeviceId || 'default';
    if (Object.prototype.hasOwnProperty.call(this.mirrorMap, id)) {
      return Boolean(this.mirrorMap[id]);
    }
    const active = this.getActiveDevice();
    return this._inferDefaultMirror(active);
  }

  setMirrored(mirrored) {
    const id = this.activeDeviceId || 'default';
    this.mirrorMap[id] = Boolean(mirrored);
    this._saveMirrorMap();
    this._notify();
  }

  async refreshDevices() {
    if (!this.isSupported() || !navigator.mediaDevices.enumerateDevices) {
      this.devices = [];
      return [];
    }

    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = all.filter((d) => d.kind === 'videoinput');
      this.devices = videoInputs.map((d, idx) => ({
        deviceId: d.deviceId,
        groupId: d.groupId,
        rawLabel: d.label || '',
        label: this.formatLensLabel(d, idx),
      }));
      this._notify();
      return this.devices;
    } catch (err) {
      console.warn('Could not enumerate camera devices:', err);
      return this.devices;
    }
  }

  async startCamera(requestedDeviceId = null) {
    if (!this.isSupported()) {
      this.lastError = 'Camera access requires a secure HTTPS browser context with WebRTC support.';
      this._notify();
      return false;
    }

    if (this.isStarting) return false;
    this.isStarting = true;
    this.lastError = null;
    this._notify();

    try {
      await this.refreshDevices();

      const targetId = requestedDeviceId || this.activeDeviceId || '';
      const hasKnownTarget = targetId && this.devices.some((d) => d.deviceId === targetId);

      // Stop previous tracks before switching lens on Android Chrome
      this.stopCamera(false);

      const primaryVideoConstraints = hasKnownTarget
        ? {
            deviceId: { exact: targetId },
            width: { ideal: 640, max: 640 },
            height: { ideal: 480, max: 480 },
            frameRate: { ideal: 30, max: 30 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 640, max: 640 },
            height: { ideal: 480, max: 480 },
            frameRate: { ideal: 30, max: 30 },
          };

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: primaryVideoConstraints,
          audio: false,
        });
      } catch (constraintErr) {
        // Fallback if exact deviceId or max constraint fails on a device
        stream = await navigator.mediaDevices.getUserMedia({
          video: hasKnownTarget
            ? { deviceId: { ideal: targetId }, width: { ideal: 640 }, height: { ideal: 480 } }
            : { width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      }

      this.stream = stream;
      this.video.srcObject = stream;

      await new Promise((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onError = (e) => {
          cleanup();
          reject(e);
        };
        const cleanup = () => {
          this.video.removeEventListener('loadedmetadata', onLoaded);
          this.video.removeEventListener('error', onError);
        };
        if (this.video.readyState >= 1) {
          resolve();
        } else {
          this.video.addEventListener('loadedmetadata', onLoaded);
          this.video.addEventListener('error', onError);
        }
      });

      await this.video.play();

      // Determine active track deviceId & re-enumerate now that permission is granted
      const track = stream.getVideoTracks()[0];
      const settings = track ? track.getSettings() : {};
      await this.refreshDevices();

      const resolvedId = settings.deviceId || (hasKnownTarget ? targetId : this.devices[0]?.deviceId || '');
      if (resolvedId) {
        this.activeDeviceId = resolvedId;
        this._saveDeviceId(resolvedId);
      }

      this._notify();
      return true;
    } catch (err) {
      const msg = err && err.name === 'NotAllowedError'
        ? 'Camera permission denied. Allow camera access in Chrome site settings and try again.'
        : err && err.name === 'NotFoundError'
          ? 'No camera hardware detected on this device.'
          : `Unable to start camera: ${err?.message || 'Unknown error'}`;
      this.lastError = msg;
      this.stopCamera(false);
      this._notify();
      return false;
    } finally {
      this.isStarting = false;
      this._notify();
    }
  }

  async ensureStarted() {
    if (this.isActive()) return true;
    return this.startCamera(this.activeDeviceId || null);
  }

  _findPreferredRearDeviceId() {
    if (!this.devices || this.devices.length === 0) return null;
    const isFront = (d) => /front|user|selfie/i.test(d.rawLabel || d.label || '');
    const rearDevices = this.devices.filter((d) => !isFront(d));
    if (rearDevices.length === 0) return null;

    const ultraWide = rearDevices.find((d) =>
      /ultra|0\.5|wide-angle|camera2 2/i.test(d.rawLabel || d.label || '')
    );
    if (ultraWide) return ultraWide.deviceId;

    const explicitRear = rearDevices.find((d) =>
      /back|rear|environment|camera2 0/i.test(d.rawLabel || d.label || '')
    );
    return (explicitRear || rearDevices[0]).deviceId;
  }

  getActiveLensInfo() {
    const active = this.getActiveDevice();
    const label = active ? active.rawLabel || active.label || '' : '';
    const isFront = /front|user|selfie/i.test(label);
    let zoom = null;
    let ultraWideHint = /ultra|0\.5|wide-angle|camera2 2/i.test(label);
    const track = this.stream?.getVideoTracks()?.[0];
    const settings = track?.getSettings?.();
    if (settings && typeof settings.zoom === 'number') {
      zoom = settings.zoom;
      if (settings.zoom <= 0.7) ultraWideHint = true;
    }
    return {
      facing: isFront ? 'front' : 'rear',
      ultraWideHint,
      zoom,
      label,
    };
  }

  /**
   * Starts rear camera with 0.5x ultra-wide preference & zoom hint for 4 ft tripod tracking.
   */
  async startRearUltraWideCamera() {
    await this.refreshDevices();
    const preferredRearId = this._findPreferredRearDeviceId();
    const ok = await this.startCamera(preferredRearId || null);
    if (!ok) return false;

    // Never mirror rear camera feed so anatomical left/right stays accurate
    const active = this.getActiveDevice();
    if (!active || !/front|user|selfie/i.test(active.rawLabel || active.label || '')) {
      this.setMirrored(false);
    }

    // Re-check if initial permission unlock revealed an ultra-wide rear lens
    if (!preferredRearId) {
      await this.refreshDevices();
      const ultraId = this._findPreferredRearDeviceId();
      if (ultraId && ultraId !== this.activeDeviceId) {
        const activeLabel = this.getActiveDevice()?.rawLabel || '';
        if (!/ultra|0\.5|wide-angle|camera2 2/i.test(activeLabel)) {
          await this.startCamera(ultraId);
          this.setMirrored(false);
        }
      }
    }

    // Apply 0.5x ultra-wide zoom constraint hint when hardware exposes optical zoom range
    const track = this.stream?.getVideoTracks()?.[0];
    if (track && typeof track.getCapabilities === 'function' && typeof track.applyConstraints === 'function') {
      try {
        const caps = track.getCapabilities();
        if (caps.zoom && typeof caps.zoom.min === 'number' && caps.zoom.min <= 0.75) {
          await track.applyConstraints({
            advanced: [{ zoom: Math.max(0.5, caps.zoom.min) }],
          });
          this._notify();
        }
      } catch {
        // Ignore on devices that don't support zoom constraint
      }
    }
    return true;
  }

  async cycleCameraLens() {
    await this.refreshDevices();
    if (!this.devices || this.devices.length <= 1) {
      return this.startRearUltraWideCamera();
    }
    const rearFirst = [
      ...this.devices.filter((d) => !/front|user|selfie/i.test(d.rawLabel || d.label || '')),
      ...this.devices.filter((d) => /front|user|selfie/i.test(d.rawLabel || d.label || '')),
    ];
    const currentIdx = rearFirst.findIndex((d) => d.deviceId === this.activeDeviceId);
    const next = rearFirst[(currentIdx + 1) % rearFirst.length];
    if (!next) return false;
    const ok = await this.startCamera(next.deviceId);
    if (ok) {
      const isFront = /front|user|selfie/i.test(next.rawLabel || next.label || '');
      this.setMirrored(isFront);
    }
    return ok;
  }

  stopCamera(notify = true) {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.video.srcObject) {
      this.video.srcObject = null;
    }
    if (notify) {
      this._notify();
    }
  }
}

export const cameraManager = new CameraManager();
