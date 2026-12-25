// 本地存档（首版无后端）；云端上报接口预留
const config = require('./config.js');

const KEY_CELLS = 'cgr_cells_v1';
const KEY_PROFILE = 'cgr_profile_v1';
const KEY_RUNS = 'cgr_runs_v1';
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

// 二期后端接入点：跑步结束后批量上报轨迹与占领格列表，由云函数校验速度/距离后合并写库
function reportRunToCloud(run, cellsDelta) {
  if (!config.CLOUD_ENABLED) return Promise.resolve({ skipped: true });
  return wx.cloud.callFunction({
    name: 'reportRun',
    data: { city: 'beijing', run, cellsDelta }
  }).then(res => res.result);
}

module.exports = {
  getCells, saveCells, claimCell, countCells,
  getProfile, saveProfile, pushRun, getRuns, reportRunToCloud
};
