import { audioEngine } from './audio.js';
import { cameraManager } from './camera.js';
import {
  formatAudienceList,
  formatSurfaceLabel,
} from './gamesRegistry.js';
import {
  CORNER_SPECS,
  MAT_DEPTH_M,
  MAT_WIDTH_M,
  floorHomography,
} from './homography.js';
import { SKELETON_BONES, poseEngine } from './poseEngine.js';
import {
  drawNeonCircle,
  drawNeonLine,
  drawNeonText,
} from './renderer.js';

/**
 * Unified Modal Controller for:
 * 1. Camera Setup & Lens Switcher
 * 2. Floor 4-Corner Perspective Calibration + Live Test Mat Preview
 * 3. 3-Second Neutral Stance Calibration Overlay
 * 4. Game Preview Modal (coming_soon games)
 */
export class CalibrationUI {
  constructor(backdropEl, onStateChanged = () => {}) {
    this.backdrop = backdropEl;
    this.onStateChanged = onStateChanged;
    this.activeModal = null;
    this._rafId = null;
    this._cleanupFns = [];

    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) {
        this.close();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.activeModal) {
        this.close();
      }
    });
  }

  close() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    for (const fn of this._cleanupFns) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors
      }
    }
    this._cleanupFns = [];
    this.activeModal = null;
    this.backdrop.innerHTML = '';
    this.backdrop.hidden = true;
    this.backdrop.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    this.onStateChanged();
  }

  _openShell(title, contentHtml, footerHtml, wide = false) {
    this.close();
    this.backdrop.hidden = false;
    this.backdrop.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');

    this.backdrop.innerHTML = `
      <div class="modal-panel ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-header">
          <h2 class="modal-title" id="modalTitle">${title}</h2>
          <button type="button" class="modal-close-btn" id="modalCloseBtn" aria-label="Close modal">&times;</button>
        </div>
        <div class="modal-body" id="modalBody">${contentHtml}</div>
        <div class="modal-footer" id="modalFooter">${footerHtml}</div>
      </div>
    `;

    const closeBtn = this.backdrop.querySelector('#modalCloseBtn');
    closeBtn.addEventListener('click', () => this.close());
  }

  _drawVideoToCanvas(ctx, width, height) {
    const video = cameraManager.getVideoElement();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    if (!cameraManager.isActive() || video.videoWidth === 0) {
      drawNeonText(ctx, 'Camera preview inactive', width / 2, height / 2, '#76849b', '600 18px Outfit, sans-serif');
      return false;
    }

    ctx.save();
    if (cameraManager.isMirrored()) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);
    ctx.restore();
    return true;
  }

  _drawPoseSkeleton(ctx, state, width, height) {
    if (!state || !state.detected || !state.landmarks) return;
    const lm = state.landmarks;

    for (const [aName, bName] of SKELETON_BONES) {
      const a = lm[aName];
      const b = lm[bName];
      if (!a || !b) continue;
      if ((a.visibility ?? 1) < 0.35 || (b.visibility ?? 1) < 0.35) continue;
      drawNeonLine(ctx, a.x * width, a.y * height, b.x * width, b.y * height, '#00f5ff', 2);
    }

    for (const [name, pt] of Object.entries(lm)) {
      if ((pt.visibility ?? 1) < 0.35) continue;
      const isLeft = name.startsWith('left_');
      const isRight = name.startsWith('right_');
      const color = isLeft ? '#00f5ff' : isRight ? '#ff2bd6' : '#ffd500';
      drawNeonCircle(ctx, pt.x * width, pt.y * height, 4.5, color, 2, 0.25);
    }
  }

  /**
   * 1. Game Preview Modal (for 'coming_soon' cards)
   */
  openGamePreviewModal(game) {
    this.activeModal = 'preview';
    const bodyHtml = `
      <div class="preview-meta-line">
        <span>${formatSurfaceLabel(game.surface)}</span>
        <span class="meta-sep" aria-hidden="true">&middot;</span>
        <span>${formatAudienceList(game.audiences)}</span>
        <span class="meta-sep" aria-hidden="true">&middot;</span>
        <span>Module Ready for Plug-in</span>
      </div>
      <p class="preview-description">${game.description}</p>
      <div class="detail-grid">
        <div class="detail-box">
          <span class="detail-label">Rehabilitation Goal</span>
          <p class="detail-value">${game.rehabGoal}</p>
        </div>
        <div class="detail-box">
          <span class="detail-label">Tracked Body Parts</span>
          <p class="detail-value">${game.trackedBodyParts.join(' · ')}</p>
        </div>
      </div>
      <div class="detail-box">
        <span class="detail-label">Core Engine Integration Hook</span>
        <p class="detail-value tabular-nums">Module path: ${game.modulePath} (status: coming_soon)</p>
      </div>
    `;

    const footerHtml = `
      <button type="button" class="btn-outline" id="previewFloorBtn">${
        game.surface === 'floor' ? 'Calibrate Floor Mat' : 'Calibrate Stance'
      }</button>
      <button type="button" class="btn-solid-cyan" id="previewCloseOkBtn">Done</button>
    `;

    this._openShell(game.title, bodyHtml, footerHtml, false);

    this.backdrop.querySelector('#previewCloseOkBtn').addEventListener('click', () => this.close());
    this.backdrop.querySelector('#previewFloorBtn').addEventListener('click', () => {
      if (game.surface === 'floor') {
        this.openFloorCalibrationModal();
      } else {
        this.openStanceCalibrationModal();
      }
    });
  }

  /**
   * 2. Camera Setup & Lens Switcher Modal
   */
  async openCameraSetupModal() {
    this.activeModal = 'camera';
    const bodyHtml = `
      <div class="camera-setup-layout">
        <div>
          <div class="camera-preview-frame">
            <canvas id="cameraPreviewCanvas" class="camera-preview-canvas" width="640" height="480"></canvas>
            <div class="camera-overlay-caption tabular-nums" id="cameraPreviewStats">640×480 · Waiting</div>
          </div>
          <p class="camera-status-msg" id="cameraStatusMsg" style="margin-top: 10px;">
            Select rear ultra-wide (0.5x) for full floor mat coverage or front camera for wall exercises.
          </p>
        </div>

        <div class="lens-list">
          <span class="detail-label">Detected Camera Lenses</span>
          <div id="lensButtonsWrap" class="lens-list"></div>
          <div style="display:flex; flex-wrap:wrap; gap:10px; margin-top:8px;">
            <button type="button" class="btn-outline" id="btnMirrorToggle">Mirror Image: Off</button>
            <button type="button" class="btn-outline" id="btnRefreshLenses">Refresh Lenses</button>
          </div>
        </div>
      </div>
    `;

    const footerHtml = `
      <button type="button" class="btn-danger-outline" id="btnStopCamera">Stop Camera</button>
      <button type="button" class="btn-solid-cyan" id="btnCameraDone">Done</button>
    `;

    this._openShell('Camera Setup & Lens Switcher', bodyHtml, footerHtml, true);

    const canvas = this.backdrop.querySelector('#cameraPreviewCanvas');
    const ctx = canvas.getContext('2d');
    const statsEl = this.backdrop.querySelector('#cameraPreviewStats');
    const statusMsg = this.backdrop.querySelector('#cameraStatusMsg');
    const lensWrap = this.backdrop.querySelector('#lensButtonsWrap');
    const mirrorBtn = this.backdrop.querySelector('#btnMirrorToggle');
    const refreshBtn = this.backdrop.querySelector('#btnRefreshLenses');
    const stopBtn = this.backdrop.querySelector('#btnStopCamera');
    const doneBtn = this.backdrop.querySelector('#btnCameraDone');

    const renderControls = () => {
      const devices = cameraManager.getDevices();
      const activeId = cameraManager.getActiveDeviceId();
      const mirrored = cameraManager.isMirrored();
      const err = cameraManager.getLastError();

      mirrorBtn.textContent = `Mirror Image: ${mirrored ? 'On' : 'Off'}`;
      if (err) {
        statusMsg.textContent = err;
        statusMsg.classList.add('is-error');
      } else if (cameraManager.isActive()) {
        statusMsg.textContent = 'Camera active at low-latency 640×480 mode.';
        statusMsg.classList.remove('is-error');
      } else {
        statusMsg.textContent = 'Tap a camera lens or start stream to verify tripod framing.';
        statusMsg.classList.remove('is-error');
      }

      if (devices.length === 0) {
        lensWrap.innerHTML = `<button type="button" class="lens-item-btn" id="btnRequestCamPerm">Allow Camera Access</button>`;
        lensWrap.querySelector('#btnRequestCamPerm').addEventListener('click', async () => {
          await cameraManager.startCamera();
          await poseEngine.init();
        });
      } else {
        lensWrap.innerHTML = '';
        devices.forEach((dev) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `lens-item-btn ${dev.deviceId === activeId && cameraManager.isActive() ? 'is-selected' : ''}`;
          btn.textContent = dev.label;
          btn.addEventListener('click', async () => {
            await cameraManager.startCamera(dev.deviceId);
            poseEngine.resetFilters();
            await poseEngine.init();
          });
          lensWrap.appendChild(btn);
        });
      }
    };

    const unsub = cameraManager.subscribe(renderControls);
    this._cleanupFns.push(unsub);

    mirrorBtn.addEventListener('click', () => {
      cameraManager.setMirrored(!cameraManager.isMirrored());
      poseEngine.resetFilters();
    });

    refreshBtn.addEventListener('click', async () => {
      await cameraManager.refreshDevices();
    });

    stopBtn.addEventListener('click', () => {
      cameraManager.stopCamera();
    });

    doneBtn.addEventListener('click', () => this.close());

    renderControls();

    // Auto-start camera + pose engine if not started yet
    if (!cameraManager.isActive()) {
      await cameraManager.ensureStarted();
    }
    if (!poseEngine.isReady && !poseEngine.isInitializing) {
      poseEngine.init();
    }

    const renderLoop = (now) => {
      if (this.activeModal !== 'camera') return;
      this._drawVideoToCanvas(ctx, canvas.width, canvas.height);
      const state = poseEngine.step(now);
      if (state.detected) {
        this._drawPoseSkeleton(ctx, state, canvas.width, canvas.height);
      }

      const v = cameraManager.getVideoElement();
      const resLabel = cameraManager.isActive() && v.videoWidth ? `${v.videoWidth}×${v.videoHeight}` : 'Inactive';
      const trackLabel = poseEngine.isReady ? (state.detected ? `Pose ${state.fps} FPS` : 'No Pose') : 'Loading Pose...';
      statsEl.textContent = `${resLabel} · ${trackLabel}`;

      this._rafId = requestAnimationFrame(renderLoop);
    };
    this._rafId = requestAnimationFrame(renderLoop);
  }

  /**
   * 3. Floor 4-Corner Calibration Modal with Live Test Mat Preview
   */
  async openFloorCalibrationModal() {
    this.activeModal = 'floor';

    const legendRows = CORNER_SPECS.map(
      (c) => `
      <div class="legend-row">
        <span class="legend-swatch" style="background-color: ${c.color};"></span>
        <span>${c.label}</span>
      </div>
    `
    ).join('');

    const bodyHtml = `
      <div class="floor-calib-layout">
        <div>
          <div class="calib-canvas-wrap">
            <canvas id="floorCalibCanvas" class="calib-interactive-canvas" width="640" height="480"></canvas>
          </div>
          <p class="camera-status-msg" style="margin-top: 10px;">
            Drag the 4 neon corners onto the projected white EVA foam mat edges from the player's standing perspective facing the tripod.
          </p>
        </div>

        <div class="calib-side-panel">
          <div class="test-mat-box">
            <div class="test-mat-header">
              <span>Live Test Mat Preview (1.55m &times; 0.87m)</span>
              <span class="tabular-nums" id="testMatFps" style="color: var(--neon-cyan);">-- FPS</span>
            </div>
            <canvas id="testMatCanvas" class="test-mat-canvas" width="465" height="261"></canvas>
            <div class="coord-readout tabular-nums" id="testMatReadout">
              L: -- · R: --
            </div>
          </div>

          <div class="corner-legend">
            <span class="detail-label" style="margin-bottom: 2px;">Corner Mapping (Facing Tripod)</span>
            ${legendRows}
          </div>
        </div>
      </div>
    `;

    const footerHtml = `
      <button type="button" class="btn-outline" id="btnFloorReset">Reset Default</button>
      <button type="button" class="btn-outline" id="btnFloorClose">Cancel</button>
      <button type="button" class="btn-solid-lime" id="btnFloorSave">Save Floor Calibration</button>
    `;

    this._openShell('Floor 4-Corner Homography Calibration', bodyHtml, footerHtml, true);

    const camCanvas = this.backdrop.querySelector('#floorCalibCanvas');
    const camCtx = camCanvas.getContext('2d');
    const matCanvas = this.backdrop.querySelector('#testMatCanvas');
    const matCtx = matCanvas.getContext('2d');
    const readoutEl = this.backdrop.querySelector('#testMatReadout');
    const fpsEl = this.backdrop.querySelector('#testMatFps');

    let workingCorners = floorHomography.getCorners();
    let draggingIdx = -1;

    const getCanvasNormalizedPoint = (e) => {
      const rect = camCanvas.getBoundingClientRect();
      return {
        x: Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height)),
      };
    };

    const onPointerDown = (e) => {
      const pt = getCanvasNormalizedPoint(e);
      let bestIdx = -1;
      let bestDist = 0.095; // Generous touch hit radius (~60px on 640px canvas)
      workingCorners.forEach((c, idx) => {
        const dist = Math.hypot(c.x - pt.x, c.y - pt.y);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      if (bestIdx !== -1) {
        draggingIdx = bestIdx;
        camCanvas.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
    };

    const onPointerMove = (e) => {
      if (draggingIdx === -1) return;
      const pt = getCanvasNormalizedPoint(e);
      const next = workingCorners.map((c, idx) => (idx === draggingIdx ? pt : c));
      if (floorHomography.setCorners(next, false)) {
        workingCorners = floorHomography.getCorners();
      }
      e.preventDefault();
    };

    const onPointerUp = (e) => {
      if (draggingIdx !== -1) {
        draggingIdx = -1;
        try {
          camCanvas.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore if not captured
        }
      }
    };

    camCanvas.addEventListener('pointerdown', onPointerDown);
    camCanvas.addEventListener('pointermove', onPointerMove);
    camCanvas.addEventListener('pointerup', onPointerUp);
    camCanvas.addEventListener('pointercancel', onPointerUp);

    const savedSnapshot = floorHomography.getCorners();
    let didSave = false;

    this.backdrop.querySelector('#btnFloorReset').addEventListener('click', () => {
      floorHomography.resetToDefault(false);
      workingCorners = floorHomography.getCorners();
    });

    this.backdrop.querySelector('#btnFloorClose').addEventListener('click', () => {
      if (!didSave) {
        floorHomography.setCorners(savedSnapshot, false);
      }
      this.close();
    });

    this.backdrop.querySelector('#btnFloorSave').addEventListener('click', () => {
      floorHomography.setCorners(workingCorners, true);
      didSave = true;
      audioEngine.playSuccess();
      this.close();
    });

    this._cleanupFns.push(() => {
      if (!didSave) {
        floorHomography.setCorners(savedSnapshot, false);
      }
    });

    if (!cameraManager.isActive()) {
      await cameraManager.ensureStarted();
    }
    if (!poseEngine.isReady && !poseEngine.isInitializing) {
      poseEngine.init();
    }

    const drawLoop = (now) => {
      if (this.activeModal !== 'floor') return;

      const W = camCanvas.width;
      const H = camCanvas.height;
      this._drawVideoToCanvas(camCtx, W, H);

      const state = poseEngine.step(now);

      // Draw warped 4x3 perspective grid over camera feed
      const cols = 4;
      const rows = 3;
      for (let i = 1; i < cols; i++) {
        const u = i / cols;
        const p0 = floorHomography.floorToCamera(u, 0);
        const p1 = floorHomography.floorToCamera(u, 1);
        drawNeonLine(camCtx, p0.x * W, p0.y * H, p1.x * W, p1.y * H, 'rgba(0, 245, 255, 0.55)', 1.5);
      }
      for (let j = 1; j < rows; j++) {
        const v = j / rows;
        const p0 = floorHomography.floorToCamera(0, v);
        const p1 = floorHomography.floorToCamera(1, v);
        drawNeonLine(camCtx, p0.x * W, p0.y * H, p1.x * W, p1.y * H, 'rgba(0, 245, 255, 0.55)', 1.5);
      }

      // Draw outer quad edges
      for (let i = 0; i < 4; i++) {
        const a = workingCorners[i];
        const b = workingCorners[(i + 1) % 4];
        drawNeonLine(camCtx, a.x * W, a.y * H, b.x * W, b.y * H, '#00f5ff', 2.5);
      }

      // Draw skeleton if detected
      if (state.detected) {
        this._drawPoseSkeleton(camCtx, state, W, H);
      }

      // Draw 4 large draggable corner handles
      workingCorners.forEach((c, idx) => {
        const spec = CORNER_SPECS[idx];
        const cx = c.x * W;
        const cy = c.y * H;
        const r = draggingIdx === idx ? 20 : 16;
        drawNeonCircle(camCtx, cx, cy, r, spec.color, 2.5, 0.25);
        // Crosshair inside handle
        camCtx.strokeStyle = '#ffffff';
        camCtx.lineWidth = 1.5;
        camCtx.beginPath();
        camCtx.moveTo(cx - 6, cy);
        camCtx.lineTo(cx + 6, cy);
        camCtx.moveTo(cx, cy - 6);
        camCtx.lineTo(cx, cy + 6);
        camCtx.stroke();

        drawNeonText(camCtx, spec.shortLabel, cx, cy - 24, spec.color, '700 13px "JetBrains Mono", monospace');
      });

      // Render Test Mat Preview (1.55m x 0.87m virtual grid)
      const MW = matCanvas.width;
      const MH = matCanvas.height;
      matCtx.fillStyle = '#000000';
      matCtx.fillRect(0, 0, MW, MH);

      for (let i = 1; i < 4; i++) {
        const gx = (i / 4) * MW;
        drawNeonLine(matCtx, gx, 0, gx, MH, 'rgba(0, 245, 255, 0.28)', 1);
      }
      for (let j = 1; j < 3; j++) {
        const gy = (j / 3) * MH;
        drawNeonLine(matCtx, 0, gy, MW, gy, 'rgba(0, 245, 255, 0.28)', 1);
      }

      drawNeonText(matCtx, 'FRONT (NEAR TRIPOD)', MW / 2, 14, '#76849b', '600 11px "JetBrains Mono", monospace');
      drawNeonText(matCtx, 'BACK (FAR)', MW / 2, MH - 12, '#76849b', '600 11px "JetBrains Mono", monospace');

      if (state.detected) {
        const lf = state.floor.leftFoot;
        const rf = state.floor.rightFoot;
        const bc = state.floor.bodyCenter;

        // Flip Y visually? Keep (0,0) Front-Left at bottom-left or top-left?
        // In player-facing-tripod view on screen: Front (near tripod) at top or bottom — let's match Front at top (y=0)
        // with Left (x=0) on left so it mirrors looking at the mat from behind the player or label explicitly!
        const lx = lf.clampedX * MW;
        const ly = lf.clampedY * MH;
        const rx = rf.clampedX * MW;
        const ry = rf.clampedY * MH;
        const cx = bc.clampedX * MW;
        const cy = bc.clampedY * MH;

        drawNeonLine(matCtx, lx, ly, rx, ry, 'rgba(255, 213, 0, 0.5)', 1.5);
        drawNeonCircle(matCtx, cx, cy, 5, '#ffd500', 2, 0.3);
        drawNeonCircle(matCtx, lx, ly, 12, '#00f5ff', 2.5, 0.45);
        drawNeonText(matCtx, 'L', lx, ly, '#ffffff', '700 12px "JetBrains Mono", monospace');
        drawNeonCircle(matCtx, rx, ry, 12, '#ff2bd6', 2.5, 0.45);
        drawNeonText(matCtx, 'R', rx, ry, '#ffffff', '700 12px "JetBrains Mono", monospace');

        const lm = floorHomography.toMeters(lf.clampedX, lf.clampedY);
        const rm = floorHomography.toMeters(rf.clampedX, rf.clampedY);
        readoutEl.textContent = `L: (${lf.x.toFixed(2)}, ${lf.y.toFixed(2)}) ${lm.xMeters.toFixed(2)}m · R: (${rf.x.toFixed(2)}, ${rf.y.toFixed(2)}) ${rm.xMeters.toFixed(2)}m`;
        fpsEl.textContent = `${state.fps} FPS`;
      } else {
        drawNeonText(matCtx, 'Step onto mat to test tracking', MW / 2, MH / 2, '#a8b4c8', '500 14px "Plus Jakarta Sans", sans-serif');
        readoutEl.textContent = `Mat Size: ${MAT_WIDTH_M}m × ${MAT_DEPTH_M}m · Waiting for pose`;
        fpsEl.textContent = poseEngine.isReady ? '0 FPS' : 'Loading...';
      }

      this._rafId = requestAnimationFrame(drawLoop);
    };
    this._rafId = requestAnimationFrame(drawLoop);
  }

  /**
   * 4. 3-Second Neutral Stance Calibration Overlay
   */
  async openStanceCalibrationModal(onComplete = null) {
    this.activeModal = 'stance';
    const existing = poseEngine.getStanceCalibration();

    const bodyHtml = `
      <div class="stance-layout">
        <div class="stance-canvas-wrap">
          <canvas id="stancePreviewCanvas" class="stance-canvas" width="640" height="480"></canvas>
        </div>

        <div class="stance-panel">
          <div class="stance-countdown" id="stanceCountdownDisplay">${existing.calibrated ? 'READY' : '3.0s'}</div>
          <p class="stance-instruction" id="stanceInstructionText">
            Stand tall in neutral stance facing the camera with arms relaxed at your sides.
          </p>
          <div class="stance-progress-track" aria-label="Calibration sampling progress">
            <div class="stance-progress-fill" id="stanceProgressFill"></div>
          </div>
          <div class="stance-metrics-grid">
            <div class="stance-metric-cell">
              <span>Standing Hip Y</span>
              <strong id="metricHipY">${existing.calibrated ? existing.standingHipY.toFixed(3) : '--'}</strong>
            </div>
            <div class="stance-metric-cell">
              <span>Standing Ankle Y</span>
              <strong id="metricAnkleY">${existing.calibrated ? existing.standingAnkleY.toFixed(3) : '--'}</strong>
            </div>
            <div class="stance-metric-cell">
              <span>Torso Length</span>
              <strong id="metricTorso">${existing.calibrated ? existing.torsoLength.toFixed(3) : '--'}</strong>
            </div>
            <div class="stance-metric-cell">
              <span>Shoulder Width</span>
              <strong id="metricShoulderW">${existing.calibrated ? existing.shoulderWidth.toFixed(3) : '--'}</strong>
            </div>
          </div>
        </div>
      </div>
    `;

    const footerHtml = `
      <button type="button" class="btn-outline" id="btnStanceReset">Clear Stance</button>
      <button type="button" class="btn-outline" id="btnStanceClose">Close</button>
      <button type="button" class="btn-solid-cyan" id="btnStanceStart">Start 3-Second Calibration</button>
    `;

    this._openShell('3-Second Neutral Stance Calibration', bodyHtml, footerHtml, true);

    const canvas = this.backdrop.querySelector('#stancePreviewCanvas');
    const ctx = canvas.getContext('2d');
    const countdownEl = this.backdrop.querySelector('#stanceCountdownDisplay');
    const instructionEl = this.backdrop.querySelector('#stanceInstructionText');
    const progressFill = this.backdrop.querySelector('#stanceProgressFill');
    const startBtn = this.backdrop.querySelector('#btnStanceStart');
    const resetBtn = this.backdrop.querySelector('#btnStanceReset');
    const closeBtn = this.backdrop.querySelector('#btnStanceClose');

    const metricHipEl = this.backdrop.querySelector('#metricHipY');
    const metricAnkleEl = this.backdrop.querySelector('#metricAnkleY');
    const metricTorsoEl = this.backdrop.querySelector('#metricTorso');
    const metricShoulderEl = this.backdrop.querySelector('#metricShoulderW');

    const TARGET_FRAMES = 30;
    let phase = 'idle'; // 'idle' | 'countdown' | 'sampling' | 'done'
    let countdownStart = 0;
    let lastBeepSecond = 4;
    let samples = [];

    const updateMetricsDisplay = (cal) => {
      metricHipEl.textContent = cal.calibrated ? cal.standingHipY.toFixed(3) : '--';
      metricAnkleEl.textContent = cal.calibrated ? cal.standingAnkleY.toFixed(3) : '--';
      metricTorsoEl.textContent = cal.calibrated ? cal.torsoLength.toFixed(3) : '--';
      metricShoulderEl.textContent = cal.calibrated ? cal.shoulderWidth.toFixed(3) : '--';
    };

    startBtn.addEventListener('click', () => {
      audioEngine.unlock();
      samples = [];
      phase = 'countdown';
      countdownStart = performance.now();
      lastBeepSecond = 4;
      progressFill.style.width = '0%';
      startBtn.disabled = true;
      instructionEl.textContent = 'Stand tall in neutral stance — hold steady...';
    });

    resetBtn.addEventListener('click', () => {
      poseEngine.resetStanceCalibration();
      phase = 'idle';
      samples = [];
      startBtn.disabled = false;
      countdownEl.textContent = '3.0s';
      progressFill.style.width = '0%';
      instructionEl.textContent = 'Calibration cleared. Stand tall and tap Start to calibrate.';
      updateMetricsDisplay(poseEngine.getStanceCalibration());
    });

    closeBtn.addEventListener('click', () => this.close());

    if (!cameraManager.isActive()) {
      await cameraManager.ensureStarted();
    }
    if (!poseEngine.isReady && !poseEngine.isInitializing) {
      poseEngine.init();
    }

    const drawLoop = (now) => {
      if (this.activeModal !== 'stance') return;

      const W = canvas.width;
      const H = canvas.height;
      this._drawVideoToCanvas(ctx, W, H);
      const state = poseEngine.step(now);

      if (state.detected) {
        this._drawPoseSkeleton(ctx, state, W, H);
      }

      if (phase === 'countdown') {
        const elapsedSec = (now - countdownStart) / 1000;
        const remaining = Math.max(0, 3 - elapsedSec);
        const ceilSec = Math.ceil(remaining);

        if (ceilSec < lastBeepSecond && ceilSec >= 1) {
          lastBeepSecond = ceilSec;
          audioEngine.playCountdown(false);
        }

        if (remaining > 0) {
          countdownEl.textContent = `${ceilSec}...`;
          countdownEl.style.color = '#ffd500';
          drawNeonText(ctx, `HOLD STANCE: ${ceilSec}`, W / 2, 42, '#ffd500', '700 28px Outfit, sans-serif');
        } else {
          phase = 'sampling';
          audioEngine.playCountdown(true);
          instructionEl.textContent = 'Capturing 30 neutral stance frames — stay still!';
        }
      } else if (phase === 'sampling') {
        if (state.detected && state.landmarks.left_hip && state.landmarks.right_ankle) {
          const lm = state.landmarks;
          const hipY = (lm.left_hip.y + lm.right_hip.y) * 0.5;
          const leftAnkleY = lm.left_ankle.y;
          const rightAnkleY = lm.right_ankle.y;
          const ankleY = (leftAnkleY + rightAnkleY) * 0.5;
          const shoulderY = (lm.left_shoulder.y + lm.right_shoulder.y) * 0.5;
          const shoulderWidth = Math.abs(lm.right_shoulder.x - lm.left_shoulder.x);
          const torsoLength = Math.max(0.08, hipY - shoulderY);

          samples.push({
            hipY,
            ankleY,
            leftAnkleY,
            rightAnkleY,
            shoulderY,
            torsoLength,
            shoulderWidth,
          });

          const pct = Math.min(100, (samples.length / TARGET_FRAMES) * 100);
          progressFill.style.width = `${pct}%`;
          countdownEl.textContent = `${samples.length}/${TARGET_FRAMES}`;
          countdownEl.style.color = '#00f5ff';

          if (samples.length >= TARGET_FRAMES) {
            const avg = (key) => samples.reduce((acc, s) => acc + s[key], 0) / samples.length;
            const saved = poseEngine.saveStanceCalibration({
              standingHipY: avg('hipY'),
              standingAnkleY: avg('ankleY'),
              standingLeftAnkleY: avg('leftAnkleY'),
              standingRightAnkleY: avg('rightAnkleY'),
              standingShoulderY: avg('shoulderY'),
              torsoLength: avg('torsoLength'),
              shoulderWidth: avg('shoulderWidth'),
            });

            phase = 'done';
            startBtn.disabled = false;
            countdownEl.textContent = 'SAVED';
            countdownEl.style.color = '#39ff14';
            instructionEl.textContent = 'Neutral stance calibrated and saved for this session.';
            updateMetricsDisplay(saved);
            audioEngine.playSuccess();
            if (typeof onComplete === 'function') {
              onComplete(saved);
            }
          }
        } else {
          instructionEl.textContent = 'Step fully into camera view to finish sampling...';
          drawNeonText(ctx, 'STEP INTO CAMERA VIEW', W / 2, 42, '#ff3131', '700 22px Outfit, sans-serif');
        }
      }

      this._rafId = requestAnimationFrame(drawLoop);
    };
    this._rafId = requestAnimationFrame(drawLoop);
  }
}
