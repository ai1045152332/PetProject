// 北京全域 100m×100m 网格（GCJ-02）
// 格号按坐标实时计算，不预生成 164 万格；数据库只存被占领的格。

const cities = require('./cities.js');

let CITY = 'beijing';
let cityName = '北京市';
let currentCity = cities.findCity('beijing') || { code: 'beijing', name: '北京市', lat: 39.9042, lng: 116.4074, radiusKm: 110 };
const ORIGIN = { lat: 39.9042, lng: 116.4074 }; // 北京沿用历史原点，其他城市共用全国网格
const M_PER_DEG_LAT = 111320;
const CELL_METERS = 100;
const CELL_AREA_M2 = CELL_METERS * CELL_METERS;
let M_PER_DEG_LNG = 111320 * Math.cos(ORIGIN.lat * Math.PI / 180);
let LAT_STEP = CELL_METERS / M_PER_DEG_LAT;
let LNG_STEP = CELL_METERS / M_PER_DEG_LNG;
const api = {};

function useCity(city) {
  const code = city && city.code ? String(city.code) : 'beijing';
  const canonicalCode = code === '110000' ? 'beijing' : code;
  const legacyBeijing = canonicalCode === 'beijing';
  currentCity = cities.findCity(canonicalCode) || Object.assign({}, currentCity, city || {}, { code: canonicalCode });
  const originLat = legacyBeijing ? 39.9042 : 35;
  const originLng = legacyBeijing ? 116.4074 : 105;
  const referenceLat = legacyBeijing ? originLat : 35;
  CITY = legacyBeijing ? 'beijing' : code;
  cityName = currentCity.name || (legacyBeijing ? '北京市' : CITY);
  ORIGIN.lat = originLat;
  ORIGIN.lng = originLng;
  M_PER_DEG_LNG = 111320 * Math.cos(referenceLat * Math.PI / 180);
  LAT_STEP = CELL_METERS / M_PER_DEG_LAT;
  LNG_STEP = CELL_METERS / M_PER_DEG_LNG;
  api.CITY = CITY;
  api.cityName = cityName;
  api.M_PER_DEG_LNG = M_PER_DEG_LNG;
  api.LAT_STEP = LAT_STEP;
  api.LNG_STEP = LNG_STEP;
}

function getCity() { return currentCity; }

function formatArea(areaM2) {
  let value, unit;
  if (areaM2 >= 1000000) {
    value = String(Number((areaM2 / 1000000).toFixed(1)));
    unit = 'km²';
  } else if (areaM2 >= 10000) {
    value = String(Number((areaM2 / 10000).toFixed(1))) + '万';
    unit = 'm²';
  } else {
    value = String(areaM2);
    unit = 'm²';
  }
  return { value, unit, text: value + ' ' + unit };
}

function areaToCells(areaM2) {
  return Math.max(0, Math.round((areaM2 || 0) / CELL_AREA_M2));
}

function cellOf(lat, lng) {
  return {
    row: Math.floor((ORIGIN.lat - lat) / LAT_STEP),
    col: Math.floor((lng - ORIGIN.lng) / LNG_STEP)
  };
}

function cellKey(row, col) {
  return CITY + ':' + row + ':' + col;
}

function parseKey(key) {
  const parts = String(key).split(':');
  return { city: parts[0], row: Number(parts[1]), col: Number(parts[2]) };
}

function cellCenter(row, col) {
  return {
    latitude: ORIGIN.lat - (row + 0.5) * LAT_STEP,
    longitude: ORIGIN.lng + (col + 0.5) * LNG_STEP
  };
}

function rowLatitude(row) { return ORIGIN.lat - row * LAT_STEP; }
function colLongitude(col) { return ORIGIN.lng + col * LNG_STEP; }

// 顺时针四角，供 <map> polygons / 合并大多边形使用
function cellPoints(row, col) {
  return rectPoints(row, col, col);
}

function rectPoints(row, colStart, colEnd, rowEnd = row) {
  const latTop = rowLatitude(row);
  const latBottom = rowLatitude(rowEnd + 1);
  const lngLeft = colLongitude(colStart);
  const lngRight = colLongitude(colEnd + 1);
  return [
    { latitude: latTop, longitude: lngLeft },
    { latitude: latTop, longitude: lngRight },
    { latitude: latBottom, longitude: lngRight },
    { latitude: latBottom, longitude: lngLeft }
  ];
}

function distanceMeters(a, b) {
  const dy = (a.latitude - b.latitude) * M_PER_DEG_LAT;
  const meanLatitude = (a.latitude + b.latitude) / 2 * Math.PI / 180;
  const dx = (a.longitude - b.longitude) * M_PER_DEG_LAT * Math.cos(meanLatitude);
  return Math.hypot(dx, dy);
}

function inCity(position) {
  if (CITY === 'beijing') {
    return position.latitude >= 39.4 && position.latitude <= 41.1 &&
      position.longitude >= 115.4 && position.longitude <= 117.6;
  }
  return cities.contains(currentCity, position);
}

// 根据地图缩放级别估算视野行列范围；scale 16 约 1km×1km，scale 15 约 2km×2km
function visibleRange(center, scale) {
  const spanM = 1000 * Math.pow(2, 16 - (scale || 16));
  const radius = Math.max(3, Math.min(Math.round(spanM / CELL_METERS / 2) + 1, 24));
  const c = cellOf(center.latitude, center.longitude);
  return {
    rowMin: c.row - radius,
    rowMax: c.row + radius,
    colMin: c.col - radius,
    colMax: c.col + radius,
    centerRow: c.row,
    centerCol: c.col,
    radius
  };
}

// 填色矩形不描边，边界由网格邻接关系单独绘制。
function buildPolygons(cells, center, scale, colorMap) {
  const range = visibleRange(center, scale);
  const rows = {};
  Object.keys(cells).forEach(key => {
    const rc = parseKey(key);
    if (rc.city !== CITY) return;
    if (rc.row < range.rowMin || rc.row > range.rowMax || rc.col < range.colMin || rc.col > range.colMax) return;
    const owner = cells[key];
    if (!colorMap[owner]) return;
    if (!rows[rc.row]) rows[rc.row] = [];
    rows[rc.row].push({ col: rc.col, owner });
  });
  const rectangles = [];
  let previous = new Map();
  for (let row = range.rowMin; row <= range.rowMax; row++) {
    const current = new Map();
    if (!rows[row]) {
      previous = current;
      continue;
    }
    const list = rows[row].sort((a, b) => a.col - b.col);
    let start = 0;
    while (start < list.length) {
      let end = start;
      while (end + 1 < list.length && list[end + 1].col === list[end].col + 1 && list[end + 1].owner === list[start].owner) {
        end++;
      }
      const { col: colStart, owner } = list[start];
      const colEnd = list[end].col;
      const key = colStart + ':' + colEnd + ':' + owner;
      let rectangle = previous.get(key);
      if (rectangle) rectangle.rowEnd = row;
      else {
        rectangle = { rowStart: row, rowEnd: row, colStart, colEnd, owner };
        rectangles.push(rectangle);
      }
      current.set(key, rectangle);
      start = end + 1;
    }
    previous = current;
  }
  const polygons = rectangles.map(rectangle => ({
    points: rectPoints(rectangle.rowStart, rectangle.colStart, rectangle.colEnd, rectangle.rowEnd),
    fillColor: colorMap[rectangle.owner].fill,
    strokeColor: '#00000000',
    strokeWidth: 0
  }));
  return { polygons, range };
}

// 每条共边只检查一次。空格线和地盘轮廓互不重叠。
function buildGridLines(cells, range, scale, colorMap) {
  const lines = [];
  const emptyLine = scale >= 16 ? '#64748B24' : '';
  const sharedBorder = '#475569A6';
  const ownerAt = (row, col) => {
    const owner = cells[cellKey(row, col)];
    return Object.prototype.hasOwnProperty.call(colorMap, owner) ? owner : undefined;
  };
  const edgeColor = (a, b) => {
    if (a === b) return a === undefined ? emptyLine : '';
    if (a !== undefined && b !== undefined) return sharedBorder;
    return colorMap[a === undefined ? b : a].stroke;
  };
  function addLine(row1, col1, row2, col2, color) {
    lines.push({
      points: [
        { latitude: rowLatitude(row1), longitude: colLongitude(col1) },
        { latitude: rowLatitude(row2), longitude: colLongitude(col2) }
      ],
      color,
      width: color === emptyLine ? 1 : 2
    });
  }
  for (let r = range.rowMin; r <= range.rowMax + 1; r++) {
    let start = range.colMin;
    let color = '';
    for (let c = range.colMin; c <= range.colMax + 1; c++) {
      const next = c > range.colMax ? '' : edgeColor(ownerAt(r - 1, c), ownerAt(r, c));
      if (next === color) continue;
      if (color) addLine(r, start, r, c, color);
      start = c;
      color = next;
    }
  }
  for (let c = range.colMin; c <= range.colMax + 1; c++) {
    let start = range.rowMin;
    let color = '';
    for (let r = range.rowMin; r <= range.rowMax + 1; r++) {
      const next = r > range.rowMax ? '' : edgeColor(ownerAt(r, c - 1), ownerAt(r, c));
      if (next === color) continue;
      if (color) addLine(start, c, r, c, color);
      start = r;
      color = next;
    }
  }
  return lines;
}

// 同一玩家共边的格子形成一个连片地盘，返回每个连片的中心点。
function buildTerritoryCenters(cells, owner) {
  const remaining = new Set(
    Object.keys(cells).filter(key => cells[key] === owner && parseKey(key).city === CITY)
  );
  const centers = [];
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (remaining.size) {
    const start = remaining.values().next().value;
    remaining.delete(start);
    const queue = [start];
    let rowSum = 0;
    let colSum = 0;
    for (let index = 0; index < queue.length; index++) {
      const current = parseKey(queue[index]);
      rowSum += current.row + 0.5;
      colSum += current.col + 0.5;
      for (const [rowDelta, colDelta] of directions) {
        const neighbor = cellKey(current.row + rowDelta, current.col + colDelta);
        if (remaining.delete(neighbor)) queue.push(neighbor);
      }
    }
    centers.push({
      latitude: ORIGIN.lat - rowSum / queue.length * LAT_STEP,
      longitude: ORIGIN.lng + colSum / queue.length * LNG_STEP,
      cells: queue.length
    });
  }
  return centers;
}

Object.assign(api, {
  CITY, cityName, ORIGIN, CELL_METERS, CELL_AREA_M2, M_PER_DEG_LAT, M_PER_DEG_LNG, LAT_STEP, LNG_STEP,
  formatArea, areaToCells,
  cellOf, cellKey, parseKey, cellCenter, cellPoints, rectPoints,
  distanceMeters, inCity, useCity, getCity, visibleRange, buildPolygons, buildGridLines, buildTerritoryCenters
});

module.exports = api;
