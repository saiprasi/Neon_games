import { audioEngine } from './audio.js';
import { cameraManager } from './camera.js';
import { floorHomography } from './homography.js';
import { poseEngine } from './poseEngine.js';

/**
 * Fast 60 FPS 2D Canvas Neon Helpers (NO ctx.shadowBlur — zero Android GPU stalls)
 * Simulates vivid neon glow via concentric layered strokes/fills + crisp bright core.
 */

export function drawNeonLine(ctx, x1, y1, x2, y2, color = '#00f5ff', width = 3) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer diffuse glow
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 3.4;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  // Mid neon halo
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = width * 1.75;
  ctx.stroke();

  // Saturated main stroke
  ctx.globalAlpha = 0.95;
  ctx.lineWidth = width;
  ctx.stroke();

  // Bright core filament
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, width * 0.42);
  ctx.stroke();

  ctx.restore();
}

function traceRoundedRect(ctx, x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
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
}

export function drawNeonRect(ctx, x, y, w, h, color = '#00f5ff', lineWidth = 2.5, fillAlpha = 0, radius = 0) {
  ctx.save();
  traceRoundedRect(ctx, x, y, w, h, radius);

  if (fillAlpha > 0) {
    ctx.globalAlpha = fillAlpha;
    ctx.fillStyle = color;
    ctx.fill();
  }

  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.15;
  ctx.lineWidth = lineWidth * 3.2;
  ctx.stroke();

  ctx.globalAlpha = 0.42;
  ctx.lineWidth = lineWidth * 1.7;
  ctx.stroke();

  ctx.globalAlpha = 0.95;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  ctx.globalAlpha = 0.78;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, lineWidth * 0.38);
  ctx.stroke();

  ctx.restore();
}

export function drawNeonCircle(ctx, x, y, r, color = '#00f5ff', lineWidth = 2.5, fillAlpha = 0) {
  if (r <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);

  if (fillAlpha > 0) {
    ctx.globalAlpha = fillAlpha;
    ctx.fillStyle = color;
    ctx.fill();
  }

  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.16;
  ctx.lineWidth = lineWidth * 3.2;
  ctx.stroke();

  ctx.globalAlpha = 0.45;
  ctx.lineWidth = lineWidth * 1.7;
  ctx.stroke();

  ctx.globalAlpha = 0.95;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  ctx.globalAlpha = 0.8;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, lineWidth * 0.38);
  ctx.stroke();

  ctx.restore();
}

export function drawNeonText(
  ctx,
  text,
  x,
  y,
  color = '#00f5ff',
  font = '700 24px Outfit, sans-serif',
  align = 'center',
  baseline = 'middle'
) {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.lineJoin = 'round';

  // Soft outer halo via low-alpha stroke
  ctx.globalAlpha = 0.28;
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.strokeText(text, x, y);

  ctx.globalAlpha = 0.96;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);

  ctx.restore();
}

/**
 * Reusable Fullscreen Game Runner Shell
 * Manages DPR-capped 60 FPS canvas, hidden-by-default Therapist Control Drawer,
 * pose engine step decoupling, and End-of-Session Summary Screen.
 */
export class GameShell {
  constructor(rootEl, { calibrationUI, onToggleFullscreen, onExitToHub, onSwitchMode } = {}) {
    this.root = rootEl;
    this.calibrationUI = calibrationUI;
    this.onToggleFullscreen = onToggleFullscreen || (() => {});
    this.onExitToHub = onExitToHub || (() => {});
    this.onSwitchMode = onSwitchMode || (() => {});

    this.canvas = null;
    this.ctx = null;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;

    this.activeGameMeta = null;
    this.activeGameInstance = null;
    this.activeFactory = null;

    this.paused = false;
    this.drawerOpen = false;
    this.sessionEnded = false;
    this._rafId = null;
    this._lastFrameMs = 0;

    this._onResizeBound = this._handleResize.bind(this);
  }

  isPaused() {
    return this.paused || this.drawerOpen || this.sessionEnded || Boolean(this.calibrationUI?.activeModal);
  }

  pause() {
    this.paused = true;
  }

  resume() {
    this.paused = false;
    this._lastFrameMs = performance.now();
  }

  async launch(gameMeta, gameFactory) {
    this.destroy();

    this.activeGameMeta = gameMeta;
    this.activeFactory = gameFactory;
    this.paused = false;
    this.drawerOpen = false;
    this.sessionEnded = false;

    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('runner-open');

    this.root.innerHTML = `
      <canvas id="runnerCanvas" class="runner-canvas"></canvas>
      ${
        gameMeta.id === 'cardio-dash'
          ? `
      <div class="runner-launch-mode-bar" id="runnerLaunchModeBar" role="group" aria-label="Launch Mode">
        <button type="button" class="mode-switch-btn is-active" data-play-mode="projector">2D Floor Projector</button>
        <button type="button" class="mode-switch-btn" data-play-mode="xr">MR Holographic (Headset)</button>
        <button type="button" class="mode-switch-btn" data-play-mode="tracker">Phone Foot Tracker</button>
      </div>
      `
          : ''
      }
      <div class="runner-quick-controls" role="toolbar" aria-label="Session controls">
        <button type="button" class="runner-ctrl-btn" id="runnerBackBtn" aria-label="Back to Hub">
          <span>&larr; Back</span>
        </button>
        <button type="button" class="runner-ctrl-btn" id="runnerPauseBtn" aria-pressed="false" aria-label="Pause or Resume Game">
          <span id="runnerPauseLabel">Pause</span>
        </button>
        <button type="button" class="runner-ctrl-btn" id="runnerTherapistBtn" aria-label="Open Therapist Controls">
          <span>Menu</span>
        </button>
      </div>

      <div class="therapist-drawer-backdrop" id="runnerDrawerBackdrop" hidden aria-hidden="true">
        <aside class="therapist-drawer" role="dialog" aria-label="Therapist Controls">
          <h2 class="drawer-heading">${gameMeta.title}</h2>
          <p class="drawer-sub">Game paused while therapist controls are open.</p>

          <button type="button" class="drawer-btn is-primary" id="drawerResumeBtn">Resume Game</button>
          <button type="button" class="drawer-btn" id="drawerRestartBtn">Restart Session</button>
          <div id="drawerGameControls" class="drawer-game-controls"></div>
          <button type="button" class="drawer-btn" id="drawerStanceBtn">3s Stance Calibration</button>
          <button type="button" class="drawer-btn" id="drawerFloorBtn">Floor 4-Corner Calibration</button>
          <button type="button" class="drawer-btn" id="drawerCameraBtn">Camera &amp; Lens Setup</button>
          <button type="button" class="drawer-btn" id="drawerMuteBtn">Sound: ${audioEngine.isMuted() ? 'Muted' : 'On'}</button>
          <button type="button" class="drawer-btn" id="drawerFullscreenBtn">Toggle HDMI Fullscreen</button>
          <button type="button" class="drawer-btn is-danger" id="drawerExitBtn">Exit to Hub</button>
        </aside>
      </div>

      <div class="session-summary-overlay" id="sessionSummaryOverlay" hidden aria-hidden="true">
        <div class="session-summary-card" role="dialog" aria-modal="true" aria-labelledby="summaryTitle">
          <h2 class="summary-title" id="summaryTitle">Session Complete</h2>
          <p class="summary-subtitle" id="summarySubtitle">${gameMeta.title}</p>
          <div class="summary-metrics-grid" id="summaryMetricsGrid"></div>
          <div class="summary-actions">
            <button type="button" class="btn-outline" id="summaryHubBtn">Back to Hub</button>
            <button type="button" class="btn-solid-cyan" id="summaryPlayAgainBtn">Play Again</button>
          </div>
        </div>
      </div>
    `;

    this.canvas = this.root.querySelector('#runnerCanvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this._handleResize();
    window.addEventListener('resize', this._onResizeBound);

    this._wireDrawerEvents();

    // Ensure camera and pose tracking are initialized
    if (!cameraManager.isActive()) {
      await cameraManager.ensureStarted();
    }
    if (!poseEngine.isReady && !poseEngine.isInitializing) {
      poseEngine.init();
    }

    this.activeGameInstance = gameFactory({
      game: gameMeta,
      audio: audioEngine,
      poseEngine,
      homography: floorHomography,
      shell: this,
    });

    const drawerControlsEl = this.root.querySelector('#drawerGameControls');
    if (this.activeGameInstance && typeof this.activeGameInstance.mountDrawerControls === 'function' && drawerControlsEl) {
      this.activeGameInstance.mountDrawerControls(drawerControlsEl, this);
    }

    if (this.activeGameInstance && typeof this.activeGameInstance.init === 'function') {
      this.activeGameInstance.init(this.ctx, this.width, this.height);
    }

    this._lastFrameMs = performance.now();
    this._rafId = requestAnimationFrame((t) => this._loop(t));
  }

  setLaunchModeVisible(visible) {
    const bar = this.root?.querySelector('#runnerLaunchModeBar');
    if (bar) {
      bar.hidden = !visible;
    }
  }

  _wireDrawerEvents() {
    const launchModeBar = this.root.querySelector('#runnerLaunchModeBar');
    if (launchModeBar) {
      launchModeBar.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-play-mode]');
        if (!btn) return;
        const mode = btn.dataset.playMode;
        if (mode !== 'projector') {
          this.destroy();
          this.onSwitchMode(mode);
        }
      });
    }

    const backBtn = this.root.querySelector('#runnerBackBtn');
    const pauseBtn = this.root.querySelector('#runnerPauseBtn');
    const pauseLabel = this.root.querySelector('#runnerPauseLabel');
    const triggerBtn = this.root.querySelector('#runnerTherapistBtn');
    const drawerBackdrop = this.root.querySelector('#runnerDrawerBackdrop');
    const muteBtn = this.root.querySelector('#drawerMuteBtn');

    const syncPauseBtn = () => {
      const paused = this.isPaused();
      if (pauseLabel) pauseLabel.textContent = paused ? 'Resume' : 'Pause';
      if (pauseBtn) {
        pauseBtn.setAttribute('aria-pressed', String(paused));
        pauseBtn.classList.toggle('is-paused', paused);
      }
    };

    const openDrawer = () => {
      this.drawerOpen = true;
      this.paused = true;
      syncPauseBtn();
      drawerBackdrop.hidden = false;
      drawerBackdrop.setAttribute('aria-hidden', 'false');
    };

    const closeDrawer = () => {
      this.drawerOpen = false;
      this.paused = false;
      this._lastFrameMs = performance.now();
      syncPauseBtn();
      drawerBackdrop.hidden = true;
      drawerBackdrop.setAttribute('aria-hidden', 'true');
    };

    backBtn.addEventListener('click', () => {
      this.destroy();
      this.onExitToHub();
    });

    pauseBtn.addEventListener('click', () => {
      if (this.sessionEnded || this.drawerOpen) return;
      if (this.paused) {
        this.resume();
      } else {
        this.pause();
      }
      syncPauseBtn();
    });

    triggerBtn.addEventListener('click', openDrawer);
    drawerBackdrop.addEventListener('click', (e) => {
      if (e.target === drawerBackdrop) closeDrawer();
    });

    this.root.querySelector('#drawerResumeBtn').addEventListener('click', closeDrawer);
    this.root.querySelector('#drawerRestartBtn').addEventListener('click', () => {
      if (this.activeGameMeta && this.activeFactory) {
        this.launch(this.activeGameMeta, this.activeFactory);
      }
    });
    this.root.querySelector('#drawerStanceBtn').addEventListener('click', () => {
      this.calibrationUI?.openStanceCalibrationModal();
    });
    this.root.querySelector('#drawerFloorBtn').addEventListener('click', () => {
      this.calibrationUI?.openFloorCalibrationModal();
    });
    this.root.querySelector('#drawerCameraBtn').addEventListener('click', () => {
      this.calibrationUI?.openCameraSetupModal();
    });
    muteBtn.addEventListener('click', () => {
      const muted = audioEngine.toggleMuted();
      muteBtn.textContent = `Sound: ${muted ? 'Muted' : 'On'}`;
    });
    this.root.querySelector('#drawerFullscreenBtn').addEventListener('click', () => {
      this.onToggleFullscreen();
    });
    this.root.querySelector('#drawerExitBtn').addEventListener('click', () => {
      this.destroy();
      this.onExitToHub();
    });

    this.root.querySelector('#summaryHubBtn').addEventListener('click', () => {
      this.destroy();
      this.onExitToHub();
    });
    this.root.querySelector('#summaryPlayAgainBtn').addEventListener('click', () => {
      if (this.activeGameMeta && this.activeFactory) {
        this.launch(this.activeGameMeta, this.activeFactory);
      }
    });
  }

  _handleResize() {
    if (!this.canvas) return;
    // Cap DPR at 1.5 for crisp 1080p HDMI output without Android GPU fillrate bottlenecks
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (this.activeGameInstance && typeof this.activeGameInstance.onResize === 'function') {
      this.activeGameInstance.onResize(this.width, this.height);
    }
  }

  _loop(nowMs) {
    if (!this.activeGameInstance) return;

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000));
    this._lastFrameMs = nowMs;

    const playerState = poseEngine.step(nowMs);

    if (!this.isPaused() && typeof this.activeGameInstance.update === 'function') {
      this.activeGameInstance.update(dt, playerState, this);
    }

    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, this.width, this.height);

    if (typeof this.activeGameInstance.render === 'function') {
      this.activeGameInstance.render(this.ctx, this.width, this.height, playerState, this);
    }

    if (this.isPaused() && !this.sessionEnded) {
      this.ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      this.ctx.fillRect(0, 0, this.width, this.height);
      drawNeonText(this.ctx, 'PAUSED', this.width / 2, this.height / 2, '#ffd500', '700 42px Outfit, sans-serif');
    }

    this._rafId = requestAnimationFrame((t) => this._loop(t));
  }

  /**
   * Renders the End-of-Session Summary Screen with structured metrics from any game module.
   */
  endSession({ title = 'Session Complete', subtitle = '', metrics = [] } = {}) {
    this.sessionEnded = true;
    this.paused = true;
    audioEngine.playSessionComplete();

    const overlay = this.root.querySelector('#sessionSummaryOverlay');
    const titleEl = this.root.querySelector('#summaryTitle');
    const subEl = this.root.querySelector('#summarySubtitle');
    const gridEl = this.root.querySelector('#summaryMetricsGrid');

    titleEl.textContent = title;
    subEl.textContent = subtitle || (this.activeGameMeta ? this.activeGameMeta.title : '');
    gridEl.innerHTML = metrics
      .map(
        (m) => `
      <div class="summary-metric-item">
        <span class="summary-metric-label">${m.label}</span>
        <strong class="summary-metric-value tabular-nums">${m.value}</strong>
      </div>
    `
      )
      .join('');

    overlay.hidden = false;
    overlay.setAttribute('aria-hidden', 'false');
  }

  destroy() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    window.removeEventListener('resize', this._onResizeBound);

    if (this.activeGameInstance && typeof this.activeGameInstance.destroy === 'function') {
      try {
        this.activeGameInstance.destroy();
      } catch (err) {
        console.warn('Error during game destroy:', err);
      }
    }

    this.activeGameInstance = null;
    this.activeGameMeta = null;
    this.activeFactory = null;
    this.canvas = null;
    this.ctx = null;

    this.root.innerHTML = '';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('runner-open');
  }
}
