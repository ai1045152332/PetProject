const grid = require('./grid.js');

// 与 PetServer 的 city_grid_tracking.go 保持一致，服务端重新计算占地结果。
const DWELL_MS = 20000;
const CELL_CLAIM_DISTANCE_METERS = 30;
const MAX_GAP_MS = 10000;
const MAX_ACCURACY_METERS = 50;
const SPEED_WINDOW_MS = 6000;
const MIN_SPEED_WINDOW_MS = 3000;
const MAX_SPEED_MPS = 5;
const MAX_STEP_SPEED_MPS = 12;
const MIN_MOVEMENT_METERS = 5;
const MIN_MOVING_SPEED_MPS = 0.4;
const STARTUP_SPEED_GRACE_SAMPLES = 3;

class RunTracking {
  constructor() {
    this.startCellClaimed = false;
    this.reset();
  }

  reset() {
    this.speedSamples = [];
    this.validSamples = 0;
    this.distanceAnchor = null;
    this.cell = null;
    this.cellSince = 0;
    this.cellAnchor = null;
    this.cellDistance = 0;
  }

  add(point) {
    if (!(point.accuracy > 0 && point.accuracy <= MAX_ACCURACY_METERS)) {
      this.reset();
      return { blocked: '定位精度不足，等待有效定位' };
    }

    const previous = this.speedSamples[this.speedSamples.length - 1];
    const gap = previous ? point.timestampMs - previous.timestampMs : 0;
    const { row, col } = grid.cellOf(point.latitude, point.longitude);
    const cell = grid.cellKey(row, col);
    if (!previous || point.segmentStart || gap > MAX_GAP_MS) {
      this.reset();
      this.validSamples = 1;
      this.speedSamples.push(point);
      this.distanceAnchor = point;
      this.cell = cell;
      this.cellSince = point.timestampMs;
      this.cellAnchor = point;
      this.cellDistance = 0;
      const initialClaim = !this.startCellClaimed;
      if (initialClaim) this.startCellClaimed = true;
      return {
        movingMs: 0,
        remainingMs: initialClaim ? 0 : DWELL_MS,
        remainingMeters: initialClaim ? 0 : CELL_CLAIM_DISTANCE_METERS,
        claimed: initialClaim,
        initialClaim
      };
    }

    const stepDistance = grid.distanceMeters(previous, point);
    const windowStart = point.timestampMs - SPEED_WINDOW_MS;
    while (this.speedSamples.length > 1 && this.speedSamples[1].timestampMs <= windowStart) {
      this.speedSamples.shift();
    }
    const anchor = this.speedSamples[0];
    const windowMs = point.timestampMs - anchor.timestampMs;
    this.speedSamples.push(point);
    this.validSamples += 1;
    const speedExceeded = stepDistance * 1000 > MAX_STEP_SPEED_MPS * gap ||
      (windowMs >= MIN_SPEED_WINDOW_MS &&
       grid.distanceMeters(anchor, point) * 1000 > MAX_SPEED_MPS * windowMs);
    if (speedExceeded && this.validSamples <= STARTUP_SPEED_GRACE_SAMPLES) {
      this.speedSamples = [point];
      this.distanceAnchor = point;
      this.cell = cell;
      this.cellSince = point.timestampMs;
      this.cellAnchor = point;
      this.cellDistance = 0;
      return {
        movingMs: 0,
        remainingMs: DWELL_MS,
        remainingMeters: CELL_CLAIM_DISTANCE_METERS,
        claimed: false
      };
    }
    if (speedExceeded) {
      this.cell = null;
      this.cellSince = 0;
      this.cellDistance = 0;
      this.distanceAnchor = point;
      this.cellAnchor = point;
      return { movingMs: 0, blocked: '移动过快，当前格子计时已重置' };
    }

    if (this.cell !== cell) {
      this.cell = cell;
      this.cellSince = point.timestampMs;
      this.cellAnchor = point;
      this.cellDistance = 0;
    } else if (this.cellAnchor) {
      const cellStep = grid.distanceMeters(this.cellAnchor, point);
      if (cellStep >= MIN_MOVEMENT_METERS) {
        this.cellDistance += cellStep;
        this.cellAnchor = point;
      }
    }
    const stepSeconds = stepDistance / Math.max(gap / 1000, 0.001);
    const stepMoving = stepSeconds >= MIN_MOVING_SPEED_MPS;
    const movement = grid.distanceMeters(this.distanceAnchor, point);
    const distance = movement >= MIN_MOVEMENT_METERS ? movement : 0;
    if (distance) {
      this.distanceAnchor = point;
    }
    const remainingMs = Math.max(0, DWELL_MS - (point.timestampMs - this.cellSince));
    const remainingMeters = Math.max(0, Math.ceil(CELL_CLAIM_DISTANCE_METERS - this.cellDistance));
    return {
      durationMs: gap,
      distance,
      movingMs: stepMoving ? gap : 0,
      remainingMs,
      remainingMeters,
      claimed: remainingMs === 0 || this.cellDistance >= CELL_CLAIM_DISTANCE_METERS
    };
  }
}

module.exports = { RunTracking, DWELL_MS, CELL_CLAIM_DISTANCE_METERS, MAX_GAP_MS };
