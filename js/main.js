import { audioEngine } from './core/audio.js';
import { CalibrationUI } from './core/calibrationUI.js';
import { cameraManager } from './core/camera.js';
import {
  filterGames,
  formatAudienceList,
  formatSurfaceLabel,
  getGameById,
} from './core/gamesRegistry.js';
import { floorHomography } from './core/homography.js';
import { poseEngine } from './core/poseEngine.js';
import { GameShell } from './core/renderer.js';

const STORAGE_PLAY_MODE = 'lk_play_mode_v1';

function parseLaunchRoute() {
  try {
    const params = new URLSearchParams(window.location.search);
    const pathLower = (window.location.pathname || '').toLowerCase().replace(/\/+$/, '') || '/';
    const rawMode = (params.get('mode') || '').toLowerCase();
    const rawCodeParam = (params.get('code') || '').trim();
    const codeMatch = rawCodeParam.match(/(\d{4})/);
    const rawCode = codeMatch ? codeMatch[1] : '';
    if (pathLower === '/tracker' || pathLower.endsWith('/tracker') || rawMode === 'tracker') {
      return { routeMode: 'tracker', trackerCode: rawCode };
    }
    if (rawMode === 'xr') {
      return { routeMode: 'xr', trackerCode: '' };
    }
    if (rawMode === 'projector') {
      return { routeMode: 'projector', trackerCode: '' };
    }
  } catch {
    // Ignore URL parse errors
  }
  return { routeMode: '', trackerCode: '' };
}

function loadSavedPlayMode() {
  try {
    const val = localStorage.getItem(STORAGE_PLAY_MODE);
    if (val === 'projector' || val === 'xr' || val === 'tracker') return val;
  } catch {
    // Ignore storage errors
  }
  return 'projector';
}

function savePlayMode(mode) {
  try {
    localStorage.setItem(STORAGE_PLAY_MODE, mode);
  } catch {
    // Ignore storage errors
  }
}

const initialRoute = parseLaunchRoute();
let playMode = initialRoute.routeMode || loadSavedPlayMode();
let xrRunnerInstance = null;
let phoneTrackerInstance = null;
let trackerLinkModulePromise = null;
let trackerLinkModuleRef = null;
let xrPairingUnsub = null;
let xrCopyResetTimer = null;
let xrQrEscapeHandler = null;

const filterState = {
  surface: 'all',
  audience: 'all',
};

const dom = {
  appShell: document.getElementById('app'),
  gamesGrid: document.getElementById('gamesGrid'),
  xrHubPairingCard: document.getElementById('xrHubPairingCard'),
  resultsCount: document.getElementById('resultsCount'),
  surfaceFilterGroup: document.getElementById('surfaceFilterGroup'),
  audienceFilterGroup: document.getElementById('audienceFilterGroup'),
  hubModeSwitcher: document.getElementById('hubModeSwitcher'),
  projectorQuickActions: document.getElementById('projectorQuickActions'),
  readinessBar: document.getElementById('readinessBar'),
  hubSubtitle: document.getElementById('hubSubtitle'),
  btnCameraSetup: document.getElementById('btnCameraSetup'),
  btnFloorCalib: document.getElementById('btnFloorCalib'),
  btnStanceCalib: document.getElementById('btnStanceCalib'),
  btnFullscreen: document.getElementById('btnFullscreen'),
  btnFullscreenLabel: document.getElementById('btnFullscreenLabel'),
  btnAudioToggle: document.getElementById('btnAudioToggle'),
  statusCamera: document.getElementById('statusCamera'),
  statusFloor: document.getElementById('statusFloor'),
  statusStance: document.getElementById('statusStance'),
  modalBackdrop: document.getElementById('modalBackdrop'),
  gameRunnerRoot: document.getElementById('gameRunnerRoot'),
  xrRunnerRoot: document.getElementById('xrRunnerRoot'),
  phoneTrackerRoot: document.getElementById('phoneTrackerRoot'),
};

function updateReadinessStatus() {
  const camActive = cameraManager.isActive();
  const floorCalibrated = floorHomography.hasSavedCalibration();
  const stanceCalibrated = poseEngine.getStanceCalibration().calibrated;

  dom.statusCamera.textContent = camActive ? 'Camera: Active (640×480)' : 'Camera: Not Started';
  dom.statusCamera.classList.toggle('is-ready', camActive);

  dom.statusFloor.textContent = floorCalibrated ? 'Floor Mat: Calibrated' : 'Floor Mat: Default Grid';
  dom.statusFloor.classList.toggle('is-ready', floorCalibrated);
  dom.statusFloor.classList.toggle('is-warn', !floorCalibrated);

  dom.statusStance.textContent = stanceCalibrated ? 'Stance: Calibrated' : 'Stance: Uncalibrated';
  dom.statusStance.classList.toggle('is-ready', stanceCalibrated);
  dom.statusStance.classList.toggle('is-warn', !stanceCalibrated);

  dom.btnCameraSetup.classList.toggle('is-calibrated', camActive);
  dom.btnFloorCalib.classList.toggle('is-calibrated', floorCalibrated);
  dom.btnStanceCalib.classList.toggle('is-calibrated', stanceCalibrated);
}

async function toggleFullscreenMode() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch (err) {
    console.warn('Fullscreen request declined or unsupported:', err);
  }
}

function syncFullscreenLabel() {
  const active = Boolean(document.fullscreenElement);
  dom.btnFullscreenLabel.textContent = active ? 'Exit Fullscreen' : 'HDMI Fullscreen';
}

function syncAudioLabel() {
  const muted = audioEngine.isMuted();
  dom.btnAudioToggle.textContent = muted ? 'Sound: Muted' : 'Sound: On';
  dom.btnAudioToggle.setAttribute('aria-pressed', String(muted));
  dom.btnAudioToggle.classList.toggle('is-muted', muted);
}

const calibrationUI = new CalibrationUI(dom.modalBackdrop, updateReadinessStatus);

function getTrackerLinkModule() {
  if (!trackerLinkModulePromise) {
    trackerLinkModulePromise = import('./core/trackerLink.js').then((mod) => {
      trackerLinkModuleRef = mod;
      return mod;
    });
  }
  return trackerLinkModulePromise;
}

function closeAllActiveRunners({ disconnectXrHost = false } = {}) {
  if (gameShell.activeGameInstance || !dom.gameRunnerRoot.hidden) {
    gameShell.destroy();
  }
  if (xrRunnerInstance && !dom.xrRunnerRoot.hidden) {
    xrRunnerInstance.destroy(disconnectXrHost);
  }
  if (phoneTrackerInstance && !dom.phoneTrackerRoot.hidden) {
    phoneTrackerInstance.destroy(true);
  }
  if (disconnectXrHost && trackerLinkModuleRef && trackerLinkModuleRef.trackerLink.role === 'headset') {
    trackerLinkModuleRef.trackerLink.disconnect();
  }
}

function handleReturnFromRunner(preferredMode = null) {
  if (dom.appShell) {
    dom.appShell.hidden = false;
  }
  if (preferredMode === 'projector' || preferredMode === 'xr') {
    playMode = preferredMode;
    savePlayMode(preferredMode);
  } else if (playMode === 'tracker') {
    playMode = 'xr';
    savePlayMode('xr');
  }
  updateReadinessStatus();
  syncModeSwitcherUi();
}

async function ensureXrRunner() {
  const { CardioDashXRRunner } = await import('./games/cardioDashXR.js');
  if (!xrRunnerInstance) {
    xrRunnerInstance = new CardioDashXRRunner(dom.xrRunnerRoot, {
      onSwitchMode: (nextMode) => launchCardioDashInMode(nextMode),
      onExitToHub: () => handleReturnFromRunner('xr'),
    });
  }
  return xrRunnerInstance;
}

/**
 * Launches WebXR directly from a hub card button while preserving WebXR user activation.
 */
async function launchDirectXrFromHub(xrMode) {
  audioEngine.unlock();
  if (dom.appShell) dom.appShell.hidden = false;
  playMode = 'xr';
  savePlayMode('xr');
  syncModeSwitcherUi();

  let preRequestedSession = null;
  if (navigator.xr && (xrMode === 'immersive-ar' || xrMode === 'immersive-vr')) {
    try {
      const sessionInit = {
        optionalFeatures: ['local-floor', 'hand-tracking'],
      };
      preRequestedSession = await navigator.xr.requestSession(xrMode, sessionInit);
    } catch (err) {
      console.warn('Direct XR session request fell back to setup view:', err);
      preRequestedSession = null;
    }
  }

  closeAllActiveRunners({ disconnectXrHost: false });
  const runner = await ensureXrRunner();
  await runner.open({ autoStartMode: preRequestedSession ? xrMode : null, preSession: preRequestedSession });
}

async function launchCardioDashInMode(targetMode, options = {}) {
  audioEngine.unlock();
  playMode = targetMode;
  savePlayMode(targetMode);

  if (targetMode === 'tracker') {
    if (dom.appShell) {
      dom.appShell.hidden = true;
    }
    closeAllActiveRunners({ disconnectXrHost: true });
    const { PhoneTrackerNodeUI } = await getTrackerLinkModule();
    if (!phoneTrackerInstance) {
      phoneTrackerInstance = new PhoneTrackerNodeUI(dom.phoneTrackerRoot, {
        initialCode: options.trackerCode || '',
        onSwitchMode: (nextMode) => launchCardioDashInMode(nextMode),
        onExitToHub: (nextMode) => handleReturnFromRunner(nextMode || 'xr'),
      });
    }
    await phoneTrackerInstance.open(options.trackerCode || null);
    return;
  }

  if (dom.appShell) {
    dom.appShell.hidden = false;
  }
  syncModeSwitcherUi();
  closeAllActiveRunners({ disconnectXrHost: targetMode !== 'xr' });

  if (targetMode === 'xr') {
    const runner = await ensureXrRunner();
    await runner.open();
    return;
  }

  const cardioMeta = getGameById('cardio-dash');
  if (cardioMeta) {
    await launch2DGameModule(cardioMeta);
  }
}

const gameShell = new GameShell(dom.gameRunnerRoot, {
  calibrationUI,
  onToggleFullscreen: toggleFullscreenMode,
  onExitToHub: updateReadinessStatus,
  onSwitchMode: (nextMode) => launchCardioDashInMode(nextMode),
});

function buildResultsSummaryText(count) {
  const surfaceText =
    filterState.surface === 'floor'
      ? 'Floor Games'
      : filterState.surface === 'screen'
        ? 'Screen / Wall Games'
        : 'Games';

  const audienceText =
    filterState.audience === 'kids'
      ? ' for Kids'
      : filterState.audience === 'adults'
        ? ' for Adults'
        : filterState.audience === 'elders'
          ? ' for Elders'
          : '';

  if (filterState.surface === 'all' && filterState.audience === 'all') {
    return `Showing all ${count} Games`;
  }
  if (count === 1 && surfaceText === 'Games') {
    return `Showing 1 Game${audienceText}`;
  }
  return `Showing ${count} ${surfaceText}${audienceText}`;
}

const GAME_LOADERS = {
  'cardio-dash': () => import('./games/cardioDash.js'),
};

async function launch2DGameModule(game) {
  try {
    const loader = GAME_LOADERS[game.id];
    const mod = loader ? await loader() : await import(/* @vite-ignore */ game.modulePath);
    const factory = mod.default || mod.createGame;
    if (typeof factory !== 'function') {
      throw new Error(`Game module ${game.modulePath} does not export a factory function.`);
    }
    await gameShell.launch(game, factory);
  } catch (err) {
    console.error('Failed to launch game module:', err);
    calibrationUI.openGamePreviewModal(game);
  }
}

async function handleGameCardClick(game) {
  audioEngine.unlock();

  if (game.status !== 'ready') {
    calibrationUI.openGamePreviewModal(game);
    return;
  }

  if (game.id === 'cardio-dash') {
    await launchCardioDashInMode(playMode);
    return;
  }

  await launch2DGameModule(game);
}

function getReadyCardCtaLabel(game) {
  if (game.id === 'cardio-dash') {
    if (playMode === 'xr') return 'XR Setup / 3D Preview';
    if (playMode === 'tracker') return 'Open Phone Node';
    return 'Launch 2D';
  }
  return 'Launch';
}

function getReadyCardStatusLabel(game) {
  if (game.id === 'cardio-dash') {
    if (playMode === 'xr') return 'Ready · MR / VR Headset';
    if (playMode === 'tracker') return 'Ready · Tripod Node';
    return 'Ready • 2D Projector';
  }
  return 'Ready to Play';
}

function formatXrHubStatusPill(snap) {
  if (!snap || snap.role !== 'headset') {
    return { text: 'Initializing...', cls: 'xr-hub-pill is-status' };
  }
  if (snap.connected) {
    return { text: 'Connected · Phone Live', cls: 'xr-hub-pill is-status is-live' };
  }
  if (snap.status === 'waiting') {
    return { text: 'Ready · Waiting for Phone (/tracker)', cls: 'xr-hub-pill is-status' };
  }
  if (snap.status === 'error') {
    return {
      text: `Error: ${snap.errorMsg || 'PeerJS connection failed'}`,
      cls: 'xr-hub-pill is-status is-error',
    };
  }
  return { text: 'Initializing...', cls: 'xr-hub-pill is-status' };
}

function getFallbackSavedHubCode() {
  try {
    const raw =
      sessionStorage.getItem('lk_weheal_headset_code_v1') ||
      localStorage.getItem('lk_weheal_headset_code_v1') ||
      '';
    const match = raw.match(/(\d{4})/);
    return match ? `weheal-${match[1]}` : 'weheal-----';
  } catch {
    return 'weheal-----';
  }
}

function closeXrPairingQrModal() {
  if (xrQrEscapeHandler) {
    window.removeEventListener('keydown', xrQrEscapeHandler);
    xrQrEscapeHandler = null;
  }
  calibrationUI.close();
}

async function openXrPairingQrModal(fullCode) {
  const mod = await getTrackerLinkModule();
  const activeCode = mod.formatFullRoomCode(fullCode || mod.trackerLink.roomCode) || fullCode;
  const pairingUrl = mod.getPairingUrl(activeCode);

  calibrationUI.close();
  dom.modalBackdrop.hidden = false;
  dom.modalBackdrop.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');

  dom.modalBackdrop.innerHTML = `
    <div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="xrQrModalTitle">
      <div class="modal-header">
        <h2 class="modal-title" id="xrQrModalTitle">Scan with Tripod Phone Camera</h2>
        <button type="button" class="modal-close-btn" id="xrQrCloseBtn" aria-label="Close QR modal">&times;</button>
      </div>
      <div class="modal-body">
        <div class="xr-qr-modal-box">
          <canvas id="xrQrModalCanvas" class="xr-qr-modal-canvas" width="260" height="260"></canvas>
          <div class="xr-qr-modal-code">${activeCode}</div>
          <p class="xr-hub-desc" style="text-align:center;">
            Point your smartphone camera at this QR code to open <strong>/tracker</strong> and pair automatically.
          </p>
          <a href="${pairingUrl}" target="_blank" rel="noopener noreferrer" class="xr-hub-btn is-accent">Open /tracker in New Tab</a>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn-outline" id="xrQrDoneBtn">Close</button>
      </div>
    </div>
  `;

  const qrCanvas = dom.modalBackdrop.querySelector('#xrQrModalCanvas');
  await mod.renderPairingQrToCanvas(qrCanvas, activeCode, { size: 260 });

  dom.modalBackdrop.querySelector('#xrQrCloseBtn')?.addEventListener('click', closeXrPairingQrModal);
  dom.modalBackdrop.querySelector('#xrQrDoneBtn')?.addEventListener('click', closeXrPairingQrModal);

  if (xrQrEscapeHandler) {
    window.removeEventListener('keydown', xrQrEscapeHandler);
  }
  xrQrEscapeHandler = (e) => {
    if (dom.modalBackdrop.hidden) {
      window.removeEventListener('keydown', xrQrEscapeHandler);
      xrQrEscapeHandler = null;
      return;
    }
    if (e.key === 'Escape') {
      closeXrPairingQrModal();
    }
  };
  window.addEventListener('keydown', xrQrEscapeHandler);
}

function renderXrHubPairingSkeleton() {
  const card = dom.xrHubPairingCard;
  if (!card) return;
  if (card.dataset.initialized === '1') return;
  card.dataset.initialized = '1';

  const initialFullCode = getFallbackSavedHubCode();
  const initialHref =
    /^weheal-\d{4}$/i.test(initialFullCode)
      ? `/?mode=tracker&code=${encodeURIComponent(initialFullCode)}`
      : '/?mode=tracker';

  card.innerHTML = `
    <div class="xr-hub-badges">
      <span class="xr-hub-pill">Meta Quest Smartphone Leg Tracker</span>
      <span class="xr-hub-pill is-status" id="xrHubStatusPill">Initializing...</span>
    </div>
    <h2 class="xr-hub-heading">Pair your phone camera for Lower-Limb Mixed Reality games</h2>
    <p class="xr-hub-desc">
      Open /tracker on a smartphone propped to view your legs, or scan the QR code to stream live 3D MediaPipe leg landmarks to Neon Cardio Dash.
    </p>
    <div class="xr-hub-controls-row">
      <div class="xr-hub-code-box">
        <span class="xr-hub-code-label">HEADSET ROOM CODE</span>
        <span class="xr-hub-code-value" id="xrHubCodeValue">${initialFullCode}</span>
      </div>
      <button type="button" class="xr-hub-btn" id="xrHubCopyBtn">Copy</button>
      <button type="button" class="xr-hub-btn" id="xrHubRefreshBtn" aria-label="Generate new room code" title="Generate new room code">
        <svg class="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <polyline points="23 4 23 10 17 10" />
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
        </svg>
        <span>Refresh</span>
      </button>
      <button type="button" class="xr-hub-btn" id="xrHubQrBtn">QR Code</button>
      <a href="${initialHref}" target="_blank" rel="noopener noreferrer" class="xr-hub-btn is-accent" id="xrHubOpenTrackerLink">Open /tracker</a>
    </div>
  `;

  const copyBtn = card.querySelector('#xrHubCopyBtn');
  const refreshBtn = card.querySelector('#xrHubRefreshBtn');
  const qrBtn = card.querySelector('#xrHubQrBtn');

  copyBtn?.addEventListener('click', async () => {
    const codeText = card.querySelector('#xrHubCodeValue')?.textContent?.trim() || '';
    if (!/^weheal-\d{4}$/i.test(codeText)) return;
    try {
      await navigator.clipboard?.writeText(codeText);
      copyBtn.textContent = 'Copied!';
      copyBtn.classList.add('is-copied');
      if (xrCopyResetTimer) clearTimeout(xrCopyResetTimer);
      xrCopyResetTimer = setTimeout(() => {
        copyBtn.textContent = 'Copy';
        copyBtn.classList.remove('is-copied');
      }, 1500);
    } catch {
      copyBtn.textContent = 'Copied!';
      if (xrCopyResetTimer) clearTimeout(xrCopyResetTimer);
      xrCopyResetTimer = setTimeout(() => {
        copyBtn.textContent = 'Copy';
      }, 1500);
    }
  });

  refreshBtn?.addEventListener('click', async () => {
    audioEngine.unlock();
    const statusPill = card.querySelector('#xrHubStatusPill');
    if (statusPill) {
      statusPill.textContent = 'Initializing...';
      statusPill.className = 'xr-hub-pill is-status';
    }
    try {
      const mod = await getTrackerLinkModule();
      await mod.trackerLink.refreshHeadsetHost();
    } catch (err) {
      console.error('Failed to refresh PeerJS headset room:', err);
      if (statusPill) {
        statusPill.textContent = `Error: ${err?.message || err?.type || 'PeerJS refresh failed'}`;
        statusPill.className = 'xr-hub-pill is-status is-error';
      }
    }
  });

  qrBtn?.addEventListener('click', () => {
    audioEngine.unlock();
    const codeText = card.querySelector('#xrHubCodeValue')?.textContent?.trim() || '';
    openXrPairingQrModal(codeText);
  });
}

function updateXrHubPairingCardFromSnapshot(snap) {
  const card = dom.xrHubPairingCard;
  if (!card) return;
  renderXrHubPairingSkeleton();

  const statusPill = card.querySelector('#xrHubStatusPill');
  const codeValue = card.querySelector('#xrHubCodeValue');
  const openLink = card.querySelector('#xrHubOpenTrackerLink');

  const pill = formatXrHubStatusPill(snap);
  if (statusPill) {
    statusPill.textContent = pill.text;
    statusPill.className = pill.cls;
  }

  const fullCode = snap?.peerId || (snap?.roomCode ? `weheal-${snap.roomCode}` : '');
  if (fullCode && codeValue) {
    codeValue.textContent = fullCode;
  }
  if (openLink && fullCode) {
    openLink.href = `/?mode=tracker&code=${encodeURIComponent(fullCode)}`;
  }
}

async function ensureXrHubPairingReady() {
  if (!dom.xrHubPairingCard) return;
  renderXrHubPairingSkeleton();

  try {
    const mod = await getTrackerLinkModule();
    if (!xrPairingUnsub) {
      xrPairingUnsub = mod.trackerLink.subscribeStatus((snap) => {
        if (playMode === 'xr') {
          updateXrHubPairingCardFromSnapshot(snap);
        }
      });
    }
    updateXrHubPairingCardFromSnapshot(mod.trackerLink.getStatusSnapshot());
    await mod.trackerLink.ensureHeadsetHostActive();
    updateXrHubPairingCardFromSnapshot(mod.trackerLink.getStatusSnapshot());
  } catch (err) {
    console.error('Failed to initialize Hub PeerJS headset host:', err);
    const statusPill = dom.xrHubPairingCard.querySelector('#xrHubStatusPill');
    if (statusPill) {
      statusPill.textContent = `Error: ${err?.message || err?.type || 'PeerJS failed to open'}`;
      statusPill.className = 'xr-hub-pill is-status is-error';
    }
  }
}

function syncModeSwitcherUi() {
  if (dom.hubModeSwitcher) {
    dom.hubModeSwitcher.querySelectorAll('button[data-play-mode]').forEach((btn) => {
      const active = btn.dataset.playMode === playMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  const isProjector = playMode === 'projector';
  const isXr = playMode === 'xr';

  if (dom.projectorQuickActions) {
    dom.projectorQuickActions.hidden = !isProjector;
  }
  if (dom.readinessBar) {
    dom.readinessBar.hidden = !isProjector;
  }
  if (dom.xrHubPairingCard) {
    dom.xrHubPairingCard.hidden = !isXr;
  }

  if (dom.hubSubtitle) {
    if (isXr) {
      dom.hubSubtitle.textContent =
        'Matless WebXR Passthrough AR & Enclosed VR launcher with PeerJS QR tripod phone pairing and automatic solo play.';
    } else if (playMode === 'tracker') {
      dom.hubSubtitle.textContent =
        'Rear-camera 4 ft tripod foot tracker node. Scan the QR code inside your headset or enter the 4-digit lobby code.';
    } else {
      dom.hubSubtitle.textContent =
        'Touch-ready launcher for projected EVA foam floor therapy (1.55m × 0.87m) and wall-mounted upper-limb tracking.';
    }
  }

  if (isXr) {
    ensureXrHubPairingReady();
  }

  renderGamesGrid();
}

function renderGamesGrid() {
  const matching = filterGames(filterState);
  dom.resultsCount.textContent = buildResultsSummaryText(matching.length);

  if (matching.length === 0) {
    dom.gamesGrid.innerHTML = `
      <div class="empty-grid-state">
        <h2>No matching games</h2>
        <p>No rehabilitation modules match the selected surface and player combination.</p>
        <button type="button" class="btn-solid-cyan" id="btnResetFilters">Show All Games</button>
      </div>
    `;
    dom.gamesGrid.querySelector('#btnResetFilters').addEventListener('click', () => {
      setSurfaceFilter('all');
      setAudienceFilter('all');
    });
    return;
  }

  dom.gamesGrid.innerHTML = '';
  matching.forEach((game) => {
    const isCardioReady = game.id === 'cardio-dash' && game.status === 'ready';
    const card = document.createElement(isCardioReady ? 'div' : 'button');
    if (!isCardioReady) {
      card.type = 'button';
    } else {
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
    }
    card.className = isCardioReady ? 'game-card game-card-div' : 'game-card';
    card.dataset.accent = game.accentColor || 'cyan';
    card.dataset.gameId = game.id;

    const isReady = game.status === 'ready';
    const statusLabel = isReady ? getReadyCardStatusLabel(game) : 'Coming Soon';
    const ctaLabel = isReady ? getReadyCardCtaLabel(game) : 'Preview';

    const directXrHtml = isCardioReady
      ? `
      <div class="card-xr-actions">
        <button type="button" class="card-xr-btn is-ar" data-direct-xr="immersive-ar">Enter AR</button>
        <button type="button" class="card-xr-btn is-vr" data-direct-xr="immersive-vr">Enter VR</button>
      </div>`
      : '';

    card.innerHTML = `
      <div>
        <div class="card-kicker">
          <span class="card-surface-label" data-surface="${game.surface}">${formatSurfaceLabel(game.surface)}</span>
          <span class="card-status-text ${isReady ? 'is-ready' : ''}">${statusLabel}</span>
        </div>
        <h2 class="card-title">${game.title}</h2>
        <p class="card-goal">${game.rehabGoal}</p>
      </div>
      ${directXrHtml}
      <div class="card-footer">
        <span class="card-audiences">${formatAudienceList(game.audiences)}</span>
        <span class="card-cta-hint">${ctaLabel}</span>
      </div>
    `;

    if (isCardioReady) {
      card.querySelectorAll('[data-direct-xr]').forEach((xrBtn) => {
        xrBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          launchDirectXrFromHub(xrBtn.dataset.directXr);
        });
      });
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-direct-xr]')) return;
        handleGameCardClick(game);
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target !== card) return;
          e.preventDefault();
          handleGameCardClick(game);
        }
      });
    } else {
      card.addEventListener('click', () => handleGameCardClick(game));
    }
    dom.gamesGrid.appendChild(card);
  });
}

function setSurfaceFilter(surface) {
  filterState.surface = surface;
  dom.surfaceFilterGroup.querySelectorAll('.filter-btn').forEach((btn) => {
    const active = btn.dataset.surface === surface;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  renderGamesGrid();
}

function setAudienceFilter(audience) {
  filterState.audience = audience;
  dom.audienceFilterGroup.querySelectorAll('.filter-btn').forEach((btn) => {
    const active = btn.dataset.audience === audience;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  renderGamesGrid();
}

function bindEvents() {
  if (dom.hubModeSwitcher) {
    dom.hubModeSwitcher.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-play-mode]');
      if (!btn) return;
      const nextMode = btn.dataset.playMode;
      if (nextMode !== 'projector' && nextMode !== 'xr' && nextMode !== 'tracker') return;

      if (nextMode === 'tracker') {
        launchCardioDashInMode('tracker');
        return;
      }

      if (dom.appShell) {
        dom.appShell.hidden = false;
      }
      playMode = nextMode;
      savePlayMode(nextMode);
      syncModeSwitcherUi();

      if (nextMode === 'projector') {
        if (trackerLinkModuleRef && trackerLinkModuleRef.trackerLink.role === 'headset') {
          trackerLinkModuleRef.trackerLink.disconnect();
        }
        cameraManager.refreshDevices();
      }
    });
  }

  dom.surfaceFilterGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-surface]');
    if (!btn) return;
    setSurfaceFilter(btn.dataset.surface);
  });

  dom.audienceFilterGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-audience]');
    if (!btn) return;
    setAudienceFilter(btn.dataset.audience);
  });

  dom.btnCameraSetup.addEventListener('click', () => {
    audioEngine.unlock();
    calibrationUI.openCameraSetupModal();
  });

  dom.btnFloorCalib.addEventListener('click', () => {
    audioEngine.unlock();
    calibrationUI.openFloorCalibrationModal();
  });

  dom.btnStanceCalib.addEventListener('click', () => {
    audioEngine.unlock();
    calibrationUI.openStanceCalibrationModal();
  });

  dom.btnFullscreen.addEventListener('click', () => {
    audioEngine.unlock();
    toggleFullscreenMode();
  });

  dom.btnAudioToggle.addEventListener('click', () => {
    audioEngine.unlock();
    audioEngine.toggleMuted();
    syncAudioLabel();
  });

  document.addEventListener('fullscreenchange', syncFullscreenLabel);

  cameraManager.subscribe(updateReadinessStatus);
  floorHomography.subscribe(updateReadinessStatus);
  poseEngine.subscribe(updateReadinessStatus);
  audioEngine.subscribe(syncAudioLabel);
}

function init() {
  bindEvents();
  syncFullscreenLabel();
  syncAudioLabel();
  updateReadinessStatus();

  if (initialRoute.routeMode === 'tracker' || playMode === 'tracker') {
    launchCardioDashInMode('tracker', { trackerCode: initialRoute.trackerCode });
    return;
  }

  syncModeSwitcherUi();

  if (playMode === 'projector') {
    cameraManager.refreshDevices();
  }
}

init();
