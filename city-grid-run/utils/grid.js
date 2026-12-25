// 北京全域 100m×100m 网格（GCJ-02）
// 格号按坐标实时计算，不预生成 164 万格；数据库只存被占领的格。

const CITY = 'beijing';
const ORIGIN = { lat: 39.9042, lng: 116.4074 }; // 北京基准点（天安门附近，GCJ-02）
const M_PER_DEG_LAT = 111320;
const M_PER_DEG_LNG = 111320 * Math.cos(ORIGIN.lat * Math.PI / 180);
const CELL_METERS = 100;
const LAT_STEP = CELL_METERS / M_PER_DEG_LAT;
const LNG_STEP = CELL_METERS / M_PER_DEG_LNG;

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

// 顺时针四角，供 <map> polygons / 合并大多边形使用
function cellPoints(row, col) {
  const latTop = ORIGIN.lat - row * LAT_STEP;
  const lngLeft = ORIGIN.lng + col * LNG_STEP;
  return [
    { latitude: latTop, longitude: lngLeft },
    { latitude: latTop, longitude: lngLeft + LNG_STEP },
    { latitude: latTop - LAT_STEP, longitude: lngLeft + LNG_STEP },
    { latitude: latTop - LAT_STEP, longitude: lngLeft }
  ];
}

function rectPoints(row, colStart, colEnd) {
  const latTop = ORIGIN.lat - row * LAT_STEP;
  const lngLeft = ORIGIN.lng + colStart * LNG_STEP;
  const lngRight = ORIGIN.lng + (colEnd + 1) * LNG_STEP;
  return [
    { latitude: latTop, longitude: lngLeft },
    { latitude: latTop, longitude: lngRight },
    { latitude: latTop - LAT_STEP, longitude: lngRight },
    { latitude: latTop - LAT_STEP, longitude: lngLeft }
  ];
}

function distanceMeters(a, b) {
  const dy = (a.latitude - b.latitude) * M_PER_DEG_LAT;
  const meanLatitude = (a.latitude + b.latitude) / 2 * Math.PI / 180;
  const dx = (a.longitude - b.longitude) * M_PER_DEG_LAT * Math.cos(meanLatitude);
  return Math.sqrt(dx * dx + dy * dx);
}

function inCity(position) {
  return position.latitude >= 39.4 && position.latitude <= 41.1 &&
    position.longitude >= 115.4 && position.longitude <= 117.6;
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

// 视野裁剪 + 相邻同色横向合并，输出 <map> polygons 数组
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
  const polygons = [];
  Object.keys(rows).forEach(rowStr => {
    const row = Number(rowStr);
    const list = rows[rowStr].sort((a, b) => a.col - b.col);
    let start = 0;
    while (start < list.length) {
      let end = start;
      while (end + 1 < list.length && list[end + 1].col === list[end].col + 1 && list[end + 1].owner === list[start].owner) {
        end++;
      }
      const style = colorMap[list[start].owner];
      polygons.push({
        points: rectPoints(row, list[start].col, list[end].col),
        fillColor: style.fill,
        strokeColor: style.stroke,
        strokeWidth: 1
      });
      start = end + 1;
    }
  });
  return { polygons, range, mergedFrom: countVisible(cells, range) };
}

function countVisible(cells, range) {
  let n = 0;
  Object.keys(cells).forEach(k => {
    const rc = parseKey(k);
    if (rc.row >= range.rowMin && rc.row <= range.rowMax && rc.col >= range.colMin && rc.col <= range.colMax) n++;
  });
  return n;
}

// 视野内网格线（polyline 数组）
function buildGridLines(range) {
  const lines = [];
  const latTop = ORIGIN.lat - (range.rowMin - 0.5) * LAT_STEP;
  const latBottom = ORIGIN.lat - (range.rowMax + 0.5) * LAT_STEP;
  const lngLeft = ORIGIN.lng + (range.colMin - 0.5) * LNG_STEP;
  const lngRight = ORIGIN.lng + (range.colMax + 0.5) * LNG_STEP;
  for (let r = range.rowMin; r <= range.rowMax + 1; r++) {
    const lat = ORIGIN.lat - r * LAT_STEP;
    lines.push([{ latitude: lat, longitude: lngLeft }, { latitude: lat, longitude: lngRight }]);
  }
  for (let c = range.colMin; c <= range.colMax + 1; c++) {
    const lng = ORIGIN.lng + c * LNG_STEP;
    lines.push([{ latitude: latTop, longitude: lng }, { latitude: latBottom, longitude: lng }]);
  }
  return lines.map(points => ({ points, color: '#64748B38', width: 1 }));
}

module.exports = {
  CITY, ORIGIN, CELL_METERS, M_PER_DEG_LAT, M_PER_DEG_LNG, LAT_STEP, LNG_STEP,
  cellOf, cellKey, parseKey, cellCenter, cellPoints, rectPoints,
  distanceMeters, inCity, visibleRange, buildPolygons, buildGridLines
};
