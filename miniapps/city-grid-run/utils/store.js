// 本地存档与待上传的真实占地记录

const KEY_CELLS = 'cgr_cells_v1';
const KEY_PROFILE = 'cgr_profile_v1';
const KEY_RUNS = 'cgr_runs_v1';
const KEY_PENDING_RUN = 'cgr_pending_run_v1';
const KEY_PENDING_INVITE = 'cgr_pending_invite_v1';
const MAX_CELLS = 20000; // 单 key 存储上限保护，超出后分片或迁云端
const mem = {};

// v1 存档来自模拟版，留给测试模式继续使用。
function storageKey(key, testMode) {
  return testMode ? key : key + '_real';
}

function readStore(key) {
  if (Object.prototype.hasOwnProperty.call(mem, key)) return mem[key];
  try {
    if (typeof wx.getStorageSync === 'function') return wx.getStorageSync(key);
  } catch (e) {}
}
function writeStore(key, val) {
  mem[key] = val;
  try {
    if (typeof wx.setStorageSync === 'function') wx.setStorageSync(key, val);
  } catch (e) {}
}

function getCells(testMode) {
  return Object.assign({}, readStore(storageKey(KEY_CELLS, testMode)));
}
function saveCells(cells, testMode) {
  writeStore(storageKey(KEY_CELLS, testMode), Object.assign({}, cells));
}
function claimCell(cells, row, col, owner) {
  const key = require('./grid.js').cellKey(row, col);
  if (cells[key] === owner) return false;
  if (cells[key] === undefined && Object.keys(cells).length >= MAX_CELLS) return false;
  cells[key] = owner;
  return true;
}
function countCells(cells, owner) {
  let n = 0;
  Object.keys(cells).forEach(k => { if (cells[k] === owner) n++; });
  return n;
}
function getProfile(testMode) {
  return readStore(storageKey(KEY_PROFILE, testMode)) || { city: 'beijing', cityName: '北京市', colorIndex: 0, bestCells: 0, totalDistance: 0 };
}
function saveProfile(patch, testMode) {
  const next = Object.assign({}, getProfile(testMode), patch);
  writeStore(storageKey(KEY_PROFILE, testMode), next);
  return next;
}
function pushRun(run, testMode) {
  const list = [run].concat(getRuns(testMode));
  writeStore(storageKey(KEY_RUNS, testMode), list.slice(0, 20));
}
function getRuns(testMode) {
  return readStore(storageKey(KEY_RUNS, testMode)) || [];
}

function latestRun(testMode, playerId, city) {
  const runs = getRuns(testMode);
  if (testMode) return runs[0];
  if (playerId) {
    return runs.find(run => run.playerId === playerId && (!city || (run.city || 'beijing') === city));
  }
}

function saveSyncedRun(summary) {
  const key = storageKey(KEY_RUNS, false);
  const runs = getRuns(false).filter(run => run.runId !== summary.runId || run.playerId !== summary.playerId);
  const next = [summary].concat(runs).slice(0, 20);
  wx.setStorageSync(key, next);
  mem[key] = next;
}

function getPendingRun() { return readStore(KEY_PENDING_RUN) || null; }

// 上传前须保留相同的 runId 和轨迹，以便超时或重启后安全重试。
function savePendingRun(pending) { wx.setStorageSync(KEY_PENDING_RUN, pending); }

function clearPendingRun(runId) {
  const current = getPendingRun();
  if (current && current.run.runId === runId) wx.removeStorageSync(KEY_PENDING_RUN);
}

function getPendingInvite() {
  const token = readStore(KEY_PENDING_INVITE);
  return typeof token === 'string' ? token : '';
}
function savePendingInvite(token) {
  writeStore(KEY_PENDING_INVITE, token);
}
function clearPendingInvite(token) {
  if (token && getPendingInvite() !== token) return;
  delete mem[KEY_PENDING_INVITE];
  try {
    if (typeof wx.removeStorageSync === 'function') wx.removeStorageSync(KEY_PENDING_INVITE);
  } catch (e) {}
}

module.exports = {
  getCells, saveCells, claimCell, countCells,
  getProfile, saveProfile, pushRun, getRuns, latestRun,
  getPendingRun, savePendingRun, clearPendingRun,
  getPendingInvite, savePendingInvite, clearPendingInvite,
  saveSyncedRun
};
