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

let playMode = loadSavedPlayMode();
let xrRunnerInstance = null;
let phoneTrackerInstance = null;

const filterState = {
  surface: 'all',
  audience: 'all',
};

const dom = {
  gamesGrid: document.getElementById('gamesGrid'),
  resultsCount: document.getElementById('resultsCount'),
  surfaceFilterGroup: document.getElementById('surfaceFilterGroup'),
  audienceFilterGroup: document.getElementById('audienceFilterGroup'),
  hubModeSwitcher: document.getElementById('hubModeSwitcher'),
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

function closeAllActiveRunners() {
  if (gameShell.activeGameInstance || !dom.gameRunnerRoot.hidden) {
    gameShell.destroy();
  }
  if (xrRunnerInstance && !dom.xrRunnerRoot.hidden) {
    xrRunnerInstance.destroy(true);
  }
  if (phoneTrackerInstance && !dom.phoneTrackerRoot.hidden) {
    phoneTrackerInstance.destroy(true);
  }
}

async function launchCardioDashInMode(targetMode) {
  audioEngine.unlock();
  playMode = targetMode;
  savePlayMode(targetMode);
  syncModeSwitcherUi();

  closeAllActiveRunners();

  if (targetMode === 'xr') {
    const { CardioDashXRRunner } = await import('./games/cardioDashXR.js');
    if (!xrRunnerInstance) {
      xrRunnerInstance = new CardioDashXRRunner(dom.xrRunnerRoot, {
        onSwitchMode: (nextMode) => launchCardioDashInMode(nextMode),
        onExitToHub: updateReadinessStatus,
      });
    }
    await xrRunnerInstance.open();
    return;
  }

  if (targetMode === 'tracker') {
    const { PhoneTrackerNodeUI } = await import('./core/trackerLink.js');
    if (!phoneTrackerInstance) {
      phoneTrackerInstance = new PhoneTrackerNodeUI(dom.phoneTrackerRoot, {
        calibrationUI,
        onSwitchMode: (nextMode) => launchCardioDashInMode(nextMode),
        onExitToHub: updateReadinessStatus,
      });
    }
    await phoneTrackerInstance.open();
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
    if (playMode === 'xr') return 'Launch MR / VR';
    if (playMode === 'tracker') return 'Open Phone Node';
    return 'Launch 2D';
  }
  return 'Launch';
}

function getReadyCardStatusLabel(game) {
  if (game.id === 'cardio-dash') {
    if (playMode === 'xr') return 'Ready • MR Headset';
    if (playMode === 'tracker') return 'Ready • Tripod Node';
    return 'Ready • 2D Projector';
  }
  return 'Ready to Play';
}

function syncModeSwitcherUi() {
  if (dom.hubModeSwitcher) {
    dom.hubModeSwitcher.querySelectorAll('button[data-play-mode]').forEach((btn) => {
      const active = btn.dataset.playMode === playMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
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
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'game-card';
    card.dataset.accent = game.accentColor || 'cyan';
    card.dataset.gameId = game.id;

    const isReady = game.status === 'ready';
    const statusLabel = isReady ? getReadyCardStatusLabel(game) : 'Coming Soon';
    const ctaLabel = isReady ? getReadyCardCtaLabel(game) : 'Preview';

    card.innerHTML = `
      <div>
        <div class="card-kicker">
          <span class="card-surface-label" data-surface="${game.surface}">${formatSurfaceLabel(game.surface)}</span>
          <span class="card-status-text ${isReady ? 'is-ready' : ''}">${statusLabel}</span>
        </div>
        <h2 class="card-title">${game.title}</h2>
        <p class="card-goal">${game.rehabGoal}</p>
      </div>
      <div class="card-footer">
        <span class="card-audiences">${formatAudienceList(game.audiences)}</span>
        <span class="card-cta-hint">${ctaLabel}</span>
      </div>
    `;

    card.addEventListener('click', () => handleGameCardClick(game));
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
      playMode = nextMode;
      savePlayMode(nextMode);
      syncModeSwitcherUi();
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
  syncModeSwitcherUi();
  cameraManager.refreshDevices();
}

init();

