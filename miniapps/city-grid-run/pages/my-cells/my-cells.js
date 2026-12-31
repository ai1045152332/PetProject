const api = require('../../utils/api.js');
const colors = require('../../utils/colors.js');
const grid = require('../../utils/grid.js');
const store = require('../../utils/store.js');

const MAX_DRAW_CELLS = 240;
const MAX_PAGE_DRAW_CELLS = 360;
const HEX_WIDTH = 22;
const HEX_HEIGHT = 25;
const HEX_ROW_STEP = 19;
const HEX_HALF = HEX_WIDTH / 2;
const CLUSTER_FILL_ALPHA = 0x33;
const MAX_THUMB_WIDTH = 96;
const MAX_THUMB_HEIGHT = 68;

function keyOf(row, col) {
  return row + ':' + col;
}

function isOddRow(row) {
  return Math.abs(row) % 2 === 1;
}

// 六边形邻居与 utils/grid.js 的 odd-r 邻接保持一致。
function neighborsOf(row, col) {
  return grid.hexNeighbors(row, col);
}

// 把坐标聚成连续领地；返回按格数降序排列的聚类。
function clusterCells(coordinates) {
  const cellMap = new Map();
  (coordinates || []).forEach(item => {
    if (!item || !Number.isFinite(item.row) || !Number.isFinite(item.col)) return;
    cellMap.set(keyOf(item.row, item.col), { row: item.row, col: item.col });
  });
  const clusters = [];
  const visited = new Set();
  cellMap.forEach((_cell, key) => {
    if (visited.has(key)) return;
    visited.add(key);
    const queue = [key];
    const members = [];
    for (let index = 0; index < queue.length; index++) {
      const current = cellMap.get(queue[index]);
      members.push(current);
      neighborsOf(current.row, current.col).forEach(neighbor => {
        const neighborKey = keyOf(neighbor.row, neighbor.col);
        if (cellMap.has(neighborKey) && !visited.has(neighborKey)) {
          visited.add(neighborKey);
          queue.push(neighborKey);
        }
      });
    }
    members.sort((a, b) => a.row - b.row || a.col - b.col);
    clusters.push(members);
  });
  clusters.sort((a, b) => b.length - a.length);
  return clusters;
}

// 聚类缩略图：绝对定位的小六边形，超出上限时只画代表格并标记“示意”。
function buildThumbnail(members, maxDraw = MAX_DRAW_CELLS) {
  const drawn = members.slice(0, Math.max(0, maxDraw));
  const schematic = members.length > drawn.length;
  let minRow = Infinity;
  let minCol = Infinity;
  let maxRow = -Infinity;
  let maxCol = -Infinity;
  drawn.forEach(cell => {
    if (cell.row < minRow) minRow = cell.row;
    if (cell.row > maxRow) maxRow = cell.row;
    if (cell.col < minCol) minCol = cell.col;
    if (cell.col > maxCol) maxCol = cell.col;
  });
  if (!drawn.length) return { hexes: [], width: 0, height: 0, schematic };
  const rawWidth = (maxCol - minCol + 1) * HEX_WIDTH + HEX_HALF;
  const rawHeight = (maxRow - minRow + 1) * HEX_ROW_STEP + HEX_HEIGHT - HEX_ROW_STEP;
  const scale = Math.min(1, MAX_THUMB_WIDTH / rawWidth, MAX_THUMB_HEIGHT / rawHeight);
  const hexes = drawn.map((cell, index) => {
    const left = ((cell.col - minCol) * HEX_WIDTH + (isOddRow(cell.row) ? HEX_HALF : 0)) * scale;
    const top = (cell.row - minRow) * HEX_ROW_STEP * scale;
    return {
      id: index,
      left,
      top,
      width: HEX_WIDTH * scale,
      height: HEX_HEIGHT * scale
    };
  });
  return { hexes, width: rawWidth * scale, height: rawHeight * scale, schematic };
}

// 取离聚类中心最近的成员，作为地图定位点。
function focusCell(members) {
  let sumRow = 0;
  let sumCol = 0;
  members.forEach(cell => {
    sumRow += cell.row;
    sumCol += cell.col;
  });
  const centerRow = sumRow / members.length;
  const centerCol = sumCol / members.length;
  let best = members[0];
  let bestDistance = Infinity;
  members.forEach(cell => {
    const distance = Math.pow(cell.row - centerRow, 2) + Math.pow(cell.col - centerCol, 2);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = cell;
    }
  });
  return { row: best.row, col: best.col };
}

function buildClusters(coordinates, cityCode, previewBudget) {
  return clusterCells(coordinates).map((members, index) => {
    const drawLimit = Math.min(MAX_DRAW_CELLS, previewBudget.remaining);
    const thumbnail = buildThumbnail(members, drawLimit);
    previewBudget.remaining -= thumbnail.hexes.length;
    const area = members.length * grid.CELL_AREA_M2;
    const focus = focusCell(members);
    return {
      id: cityCode + '-' + index,
      cells: members.length,
      area,
      areaText: grid.formatArea(area).text,
      hexes: thumbnail.hexes,
      width: thumbnail.width,
      height: thumbnail.height,
      schematic: thumbnail.schematic,
      focus
    };
  });
}

function normalizeCities(payload) {
  const list = Array.isArray(payload && payload.cities) ? payload.cities : [];
  const previewBudget = { remaining: MAX_PAGE_DRAW_CELLS };
  return list.map((item, index) => {
    const cityCode = String((item && item.city) || '');
    const clusters = buildClusters(item && item.coordinates, cityCode || ('city-' + index), previewBudget);
    const cells = Number.isFinite(item && item.cells) ? item.cells : clusters.reduce((sum, c) => sum + c.cells, 0);
    const area = Number.isFinite(item && item.area) ? item.area : cells * grid.CELL_AREA_M2;
    return {
      city: cityCode,
      name: (item && item.name) || cityCode || '未知城市',
      cells,
      area,
      areaText: grid.formatArea(area).text,
      clusters
    };
  }).filter(city => city.cells > 0 || city.clusters.length);
}

Page({
  data: {
    loading: true,
    error: '',
    totalCells: 0,
    totalAreaText: '0 m²',
    myColor: '#3B82F6',
    myColorSoft: 'rgba(59, 130, 246, 0.2)',
    myColorName: '',
    cities: [],
    empty: false
  },

  onShow() {
    this.load();
  },

  async load() {
    const version = this.version = (this.version || 0) + 1;
    const profile = store.getProfile(false);
    const color = colors.getColor(profile.colorIndex || 0);
    this.setData({
      loading: true,
      error: '',
      myColor: color.hex,
      myColorSoft: colors.withAlpha(color.hex, CLUSTER_FILL_ALPHA),
      myColorName: color.name
    });
    try {
      const response = await api.myCells();
      if (this.version !== version) return;
      const payload = response && response.result ? response.result : response;
      const cities = normalizeCities(payload || {});
      const totalCells = Number.isFinite(payload && payload.totalCells)
        ? payload.totalCells
        : cities.reduce((sum, city) => sum + city.cells, 0);
      const totalArea = Number.isFinite(payload && payload.area)
        ? payload.area
        : totalCells * grid.CELL_AREA_M2;
      this.setData({
        loading: false,
        error: '',
        totalCells,
        totalAreaText: grid.formatArea(totalArea).text,
        cities,
        empty: !totalCells && !cities.length
      });
    } catch (err) {
      if (this.version !== version) return;
      this.setData({ loading: false, error: (err && err.message) || '加载失败，请重试' });
    }
  },

  retry() {
    this.load();
  },

  goRun() {
    wx.reLaunch({ url: '/pages/run/run' });
  },

  viewOnMap(event) {
    const { city, row, col } = event.currentTarget.dataset;
    const app = getApp();
    if (!app.globalData) app.globalData = {};
    app.globalData.myCellsFocus = { city: String(city || ''), row: Number(row), col: Number(col) };
    if (getCurrentPages().length > 1) {
      wx.navigateBack({ delta: 1 });
      return;
    }
    wx.reLaunch({ url: '/pages/run/run' });
  }
});
