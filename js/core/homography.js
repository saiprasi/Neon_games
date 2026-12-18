const STORAGE_FLOOR_CORNERS = 'lk_floor_corners_v1';

export const MAT_WIDTH_M = 1.55;
export const MAT_DEPTH_M = 0.87;

// Ordered from player's standing perspective facing the tripod camera
export const CORNER_SPECS = [
  {
    index: 0,
    shortLabel: '1. FL',
    label: "1. Front-Left (Near Camera, Player's Left)",
    floorCoord: { x: 0, y: 0 },
    color: '#00f5ff',
  },
  {
    index: 1,
    shortLabel: '2. FR',
    label: "2. Front-Right (Near Camera, Player's Right)",
    floorCoord: { x: 1, y: 0 },
    color: '#ff2bd6',
  },
  {
    index: 2,
    shortLabel: '3. BR',
    label: "3. Back-Right (Farther from Camera, Player's Right)",
    floorCoord: { x: 1, y: 1 },
    color: '#ffd500',
  },
  {
    index: 3,
    shortLabel: '4. BL',
    label: "4. Back-Left (Farther from Camera, Player's Left)",
    floorCoord: { x: 0, y: 1 },
    color: '#39ff14',
  },
];

export const DEFAULT_CORNERS = [
  { x: 0.16, y: 0.86 }, // 1. Front-Left -> (0, 0)
  { x: 0.84, y: 0.86 }, // 2. Front-Right -> (1, 0)
  { x: 0.72, y: 0.44 }, // 3. Back-Right -> (1, 1)
  { x: 0.28, y: 0.44 }, // 4. Back-Left -> (0, 1)
];

/**
 * Solve an 8x8 linear system A * x = b using Gaussian elimination with partial pivoting.
 */
function solveLinear8(A, b) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }

    if (maxAbs < 1e-10) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Compute 3x3 homography matrix mapping srcPts[0..3] -> dstPts[0..3].
 * Returns flat 9-element array [h0..h8] with h8 = 1, or null if degenerate.
 */
export function computeHomographyMatrix(srcPts, dstPts) {
  if (!srcPts || !dstPts || srcPts.length !== 4 || dstPts.length !== 4) {
    return null;
  }

  const A = [];
  const b = [];

  for (let i = 0; i < 4; i++) {
    const { x, y } = srcPts[i];
    const { x: u, y: v } = dstPts[i];
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }

  const h = solveLinear8(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(H, x, y) {
  if (!H) return { x: 0.5, y: 0.5 };
  const denom = H[6] * x + H[7] * y + H[8];
  if (Math.abs(denom) < 1e-9) {
    return { x: 0.5, y: 0.5 };
  }
  return {
    x: (H[0] * x + H[1] * y + H[2]) / denom,
    y: (H[3] * x + H[4] * y + H[5]) / denom,
  };
}

/**
 * Manages 4-point perspective calibration mapping camera coordinates to 1.55m x 0.87m floor mat.
 */
export class FloorHomography {
  constructor() {
    this.dstCorners = CORNER_SPECS.map((c) => ({ ...c.floorCoord }));
    this.corners = DEFAULT_CORNERS.map((p) => ({ ...p }));
    this.saved = false;
    this.matrixCamToFloor = null;
    this.matrixFloorToCam = null;
    this._listeners = new Set();

    this.load();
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
        console.error('Homography listener error:', err);
      }
    }
  }

  _recompute() {
    const camToFloor = computeHomographyMatrix(this.corners, this.dstCorners);
    const floorToCam = computeHomographyMatrix(this.dstCorners, this.corners);
    if (camToFloor && floorToCam) {
      this.matrixCamToFloor = camToFloor;
      this.matrixFloorToCam = floorToCam;
      return true;
    }
    return false;
  }

  hasSavedCalibration() {
    return this.saved;
  }

  getCorners() {
    return this.corners.map((c) => ({ ...c }));
  }

  setCorners(nextCorners, persist = false) {
    if (!Array.isArray(nextCorners) || nextCorners.length !== 4) return false;
    const clamped = nextCorners.map((p) => ({
      x: Math.max(0.01, Math.min(0.99, Number(p.x) || 0)),
      y: Math.max(0.01, Math.min(0.99, Number(p.y) || 0)),
    }));

    const prev = this.corners;
    this.corners = clamped;
    if (!this._recompute()) {
      this.corners = prev;
      this._recompute();
      return false;
    }

    if (persist) {
      this.save();
    } else {
      this._notify();
    }
    return true;
  }

  updateCorner(index, x, y, persist = false) {
    if (index < 0 || index > 3) return false;
    const next = this.getCorners();
    next[index] = { x, y };
    return this.setCorners(next, persist);
  }

  save() {
    try {
      localStorage.setItem(STORAGE_FLOOR_CORNERS, JSON.stringify(this.corners));
      this.saved = true;
    } catch {
      // Ignore storage errors
    }
    this._notify();
  }

  load() {
    let loaded = null;
    try {
      const raw = localStorage.getItem(STORAGE_FLOOR_CORNERS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length === 4) {
          loaded = parsed;
        }
      }
    } catch {
      loaded = null;
    }

    if (loaded) {
      this.corners = loaded.map((p) => ({
        x: Math.max(0.01, Math.min(0.99, Number(p.x) || 0.5)),
        y: Math.max(0.01, Math.min(0.99, Number(p.y) || 0.5)),
      }));
      this.saved = true;
    } else {
      this.corners = DEFAULT_CORNERS.map((p) => ({ ...p }));
      this.saved = false;
    }

    if (!this._recompute()) {
      this.corners = DEFAULT_CORNERS.map((p) => ({ ...p }));
      this.saved = false;
      this._recompute();
    }
    this._notify();
  }

  resetToDefault(persist = true) {
    this.corners = DEFAULT_CORNERS.map((p) => ({ ...p }));
    this._recompute();
    if (persist) {
      try {
        localStorage.removeItem(STORAGE_FLOOR_CORNERS);
      } catch {
        // Ignore storage errors
      }
      this.saved = false;
    }
    this._notify();
  }

  cameraToFloor(camX, camY) {
    const pt = applyHomography(this.matrixCamToFloor, camX, camY);
    const inBounds = pt.x >= -0.05 && pt.x <= 1.05 && pt.y >= -0.05 && pt.y <= 1.05;
    return {
      x: Math.max(-0.25, Math.min(1.25, pt.x)),
      y: Math.max(-0.25, Math.min(1.25, pt.y)),
      clampedX: Math.max(0, Math.min(1, pt.x)),
      clampedY: Math.max(0, Math.min(1, pt.y)),
      inBounds,
    };
  }

  floorToCamera(floorX, floorY) {
    return applyHomography(this.matrixFloorToCam, floorX, floorY);
  }

  toMeters(floorX, floorY) {
    return {
      xMeters: floorX * MAT_WIDTH_M,
      yMeters: floorY * MAT_DEPTH_M,
    };
  }
}

export const floorHomography = new FloorHomography();
