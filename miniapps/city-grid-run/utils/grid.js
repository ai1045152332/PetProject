// 北京全域约 10,000m² 逻辑格（GCJ-02）
// 格号按坐标实时计算，地图使用等面积六边形呈现。

const cities = require('./cities.js');

let CITY = 'beijing';
let cityName = '北京市';
let currentCity = cities.findCity('beijing') || { code: 'beijing', name: '北京市', lat: 39.9042, lng: 116.4074, radiusKm: 110 };
const ORIGIN = { lat: 39.9042, lng: 116.4074 }; // 北京沿用历史原点，其他城市共用全国网格
const M_PER_DEG_LAT = 111320;
const CELL_METERS = 100;
const CELL_AREA_M2 = CELL_METERS * CELL_METERS;
const HEX_RADIUS_M = Math.sqrt(2 * CELL_AREA_M2 / (3 * Math.sqrt(3)));
const HEX_WIDTH_M = Math.sqrt(3) * HEX_RADIUS_M;
const HEX_ROW_STEP_M = 1.5 * HEX_RADIUS_M;
const HEX_FILL_SCALE = 1.012;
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
  const eastM = (lng - ORIGIN.lng) * M_PER_DEG_LNG;
  const southM = (ORIGIN.lat - lat) * M_PER_DEG_LAT - HEX_RADIUS_M;
  const axialRow = southM / HEX_ROW_STEP_M;
  const axialCol = eastM / HEX_WIDTH_M - axialRow / 2;
  const rounded = roundHexAxial(axialCol, axialRow);
  return {
    row: rounded.row,
    col: rounded.col + Math.floor(rounded.row / 2)
  };
}

function roundHexAxial(col, row) {
  let cubeX = col;
  let cubeZ = row;
  let cubeY = -cubeX - cubeZ;
  let roundedX = Math.floor(cubeX + 0.5);
  let roundedY = Math.floor(cubeY + 0.5);
  let roundedZ = Math.floor(cubeZ + 0.5);
  const dx = Math.abs(roundedX - cubeX);
  const dy = Math.abs(roundedY - cubeY);
  const dz = Math.abs(roundedZ - cubeZ);
  if (dx > dy && dx > dz) roundedX = -roundedY - roundedZ;
  else if (dy > dz) roundedY = -roundedX - roundedZ;
  else roundedZ = -roundedX - roundedY;
  return { row: roundedZ, col: roundedX };
}

function cellKey(row, col) {
  return CITY + ':' + row + ':' + col;
}

function parseKey(key) {
  const parts = String(key).split(':');
  return { city: parts[0], row: Number(parts[1]), col: Number(parts[2]) };
}

function cellCenter(row, col) {
  const eastM = (col + (Math.abs(row) % 2 ? 0.5 : 0)) * HEX_WIDTH_M;
  const southM = row * HEX_ROW_STEP_M + HEX_RADIUS_M;
  return {
    latitude: ORIGIN.lat - southM / M_PER_DEG_LAT,
    longitude: ORIGIN.lng + eastM / M_PER_DEG_LNG
  };
}

function rowLatitude(row) { return ORIGIN.lat - row * LAT_STEP; }
function colLongitude(col) { return ORIGIN.lng + col * LNG_STEP; }

// 顺时针六个顶点，供 <map> polygons 和前端网格视图使用。
function cellPoints(row, col) {
  return hexPoints(row, col);
}

function hexPoints(row, col, scale = 1) {
  const center = cellCenter(row, col);
  const radius = HEX_RADIUS_M * scale;
  const halfWidth = HEX_WIDTH_M * scale / 2;
  const halfRadius = radius / 2;
  const offsets = [
    [0, radius],
    [halfWidth, halfRadius],
    [halfWidth, -halfRadius],
    [0, -radius],
    [-halfWidth, -halfRadius],
    [-halfWidth, halfRadius]
  ];
  return offsets.map(([eastM, northM]) => ({
    latitude: center.latitude + northM / M_PER_DEG_LAT,
    longitude: center.longitude + eastM / M_PER_DEG_LNG
  }));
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

// 每个逻辑格绘制为一个等面积正六边形。填充轻微外扩，避免相邻半透明格出现细缝。
function buildPolygons(cells, center, scale, colorMap) {
  const range = visibleRange(center, scale);
  const items = [];
  Object.keys(cells).forEach(key => {
    const rc = parseKey(key);
    if (rc.city !== CITY) return;
    if (rc.row < range.rowMin || rc.row > range.rowMax || rc.col < range.colMin || rc.col > range.colMax) return;
    const owner = cells[key];
    if (!colorMap[owner]) return;
    items.push({ row: rc.row, col: rc.col, owner });
  });
  items.sort((a, b) => a.row - b.row || a.col - b.col);
  const hexCells = items.map(item => ({
    row: item.row,
    col: item.col,
    points: hexPoints(item.row, item.col),
    fillColor: colorMap[item.owner].fill,
    owner: item.owner
  }));
  const polygons = hexCells.map(cell => ({
    points: hexPoints(cell.row, cell.col, HEX_FILL_SCALE),
    fillColor: cell.fillColor,
    strokeColor: '#00000000',
    strokeWidth: 0
  }));
  return { polygons, hexCells, range };
}

// 仅外轮廓加粗：自己的外轮廓为实线，其他玩家为虚线；同色内部格使用细线。
function buildGridLines(cells, range, scale, colorMap) {
  const edges = [];
  const seenEdges = new Set();
  const visible = [];
  Object.keys(cells).forEach(key => {
    const rc = parseKey(key);
    if (rc.city !== CITY) return;
    if (rc.row < range.rowMin || rc.row > range.rowMax || rc.col < range.colMin || rc.col > range.colMax) return;
    const owner = cells[key];
    if (!colorMap[owner]) return;
    visible.push({ row: rc.row, col: rc.col, owner });
  });
  visible.sort((a, b) => a.row - b.row || a.col - b.col);
  visible.forEach(cell => {
    const points = hexPoints(cell.row, cell.col);
    hexNeighbors(cell.row, cell.col).forEach((neighbor, edge) => {
      const currentKey = cell.row + ':' + cell.col;
      const adjacentKey = neighbor.row + ':' + neighbor.col;
      const edgeKey = currentKey < adjacentKey
        ? currentKey + '|' + adjacentKey
        : adjacentKey + '|' + currentKey;
      if (seenEdges.has(edgeKey)) return;
      seenEdges.add(edgeKey);
      const neighborOwner = cells[cellKey(neighbor.row, neighbor.col)];
      const sameOwner = neighborOwner === cell.owner;
      const hasMine = cell.owner === 'me' || neighborOwner === 'me';
      const hasCurrent = cell.owner === 'current' || neighborOwner === 'current';
      const hasFocus = cell.owner === 'focus' || neighborOwner === 'focus';
      let color, width, dottedLine, group;
      if (sameOwner) {
        if (scale < 15) return;
        color = colorMap[cell.owner].stroke.slice(0, 7) + '30';
        width = 1;
        dottedLine = false;
        group = 'internal:' + cell.owner;
      } else if (hasFocus) {
        color = colorMap.focus.stroke;
        width = 4;
        dottedLine = false;
        group = 'boundary:focus';
      } else if (hasMine) {
        color = colorMap.me.stroke;
        width = 4;
        dottedLine = false;
        group = 'boundary:me';
      } else if (hasCurrent) {
        color = colorMap.current.stroke;
        width = 2;
        dottedLine = false;
        group = 'boundary:current';
      } else {
        color = colorMap[cell.owner].stroke;
        width = 3;
        dottedLine = true;
        group = 'boundary:' + cell.owner;
      }
      const start = points[edge];
      const end = points[(edge + 1) % points.length];
      edges.push({
        start,
        end,
        startKey: gridPointKey(start),
        endKey: gridPointKey(end),
        color,
        width,
        dottedLine,
        zIndex: hasMine || hasFocus ? 3 : 2,
        group: group + ':' + color + ':' + width
      });
    });
  });
  return joinGridEdges(edges);
}

function gridPointKey(point) {
  return point.latitude.toFixed(9) + ',' + point.longitude.toFixed(9);
}

// 相邻边界线合并成连续路径，保证粗实线拐角完整、虚线节奏跨格连续。
function joinGridEdges(edges) {
  const groups = new Map();
  edges.forEach((edge, index) => {
    if (!groups.has(edge.group)) groups.set(edge.group, []);
    groups.get(edge.group).push(index);
  });
  const lines = [];
  groups.forEach(indices => {
    const remaining = new Set(indices);
    const adjacency = new Map();
    indices.forEach(index => {
      const edge = edges[index];
      if (!adjacency.has(edge.startKey)) adjacency.set(edge.startKey, []);
      if (!adjacency.has(edge.endKey)) adjacency.set(edge.endKey, []);
      adjacency.get(edge.startKey).push(index);
      adjacency.get(edge.endKey).push(index);
    });
    const nextEdge = vertexKey => (adjacency.get(vertexKey) || []).find(index => remaining.has(index));
    while (remaining.size) {
      const firstIndex = remaining.values().next().value;
      const firstEdge = edges[firstIndex];
      remaining.delete(firstIndex);
      const points = [firstEdge.start, firstEdge.end];
      while (true) {
        const index = nextEdge(gridPointKey(points[points.length - 1]));
        if (index === undefined) break;
        remaining.delete(index);
        const edge = edges[index];
        points.push(edge.startKey === gridPointKey(points[points.length - 1]) ? edge.end : edge.start);
      }
      while (true) {
        const index = nextEdge(gridPointKey(points[0]));
        if (index === undefined) break;
        remaining.delete(index);
        const edge = edges[index];
        points.unshift(edge.endKey === gridPointKey(points[0]) ? edge.start : edge.end);
      }
      const style = edges[firstIndex];
      lines.push({
        points,
        color: style.color,
        width: style.width,
        dottedLine: style.dottedLine,
        zIndex: style.zIndex
      });
    }
  });
  return lines;
}

function hexNeighbors(row, col) {
  const offsets = Math.abs(row) % 2 === 1
    ? [[-1, 1], [0, 1], [1, 1], [1, 0], [0, -1], [-1, 0]]
    : [[-1, 0], [0, 1], [1, 0], [1, -1], [0, -1], [-1, -1]];
  return offsets.map(([rowDelta, colDelta]) => ({
    row: row + rowDelta,
    col: col + colDelta
  }));
}

// 同一玩家共边的格子形成一个连片地盘，返回每个连片的中心点。
function buildTerritoryCenters(cells, owner) {
  const remaining = new Set(
    Object.keys(cells).filter(key => cells[key] === owner && parseKey(key).city === CITY)
  );
  const centers = [];
  while (remaining.size) {
    const start = remaining.values().next().value;
    remaining.delete(start);
    const queue = [start];
    let latitudeSum = 0;
    let longitudeSum = 0;
    for (let index = 0; index < queue.length; index++) {
      const current = parseKey(queue[index]);
      const center = cellCenter(current.row, current.col);
      latitudeSum += center.latitude;
      longitudeSum += center.longitude;
      const oddRow = Math.abs(current.row) % 2 === 1;
      const directions = oddRow
        ? [[0, 1], [0, -1], [1, 0], [1, 1], [-1, 0], [-1, 1]]
        : [[0, 1], [0, -1], [1, 0], [1, -1], [-1, 0], [-1, -1]];
      for (const [rowDelta, colDelta] of directions) {
        const neighbor = cellKey(current.row + rowDelta, current.col + colDelta);
        if (remaining.delete(neighbor)) queue.push(neighbor);
      }
    }
    centers.push({
      latitude: latitudeSum / queue.length,
      longitude: longitudeSum / queue.length,
      cells: queue.length
    });
  }
  return centers;
}

Object.assign(api, {
  CITY, cityName, ORIGIN, CELL_METERS, CELL_AREA_M2, M_PER_DEG_LAT, M_PER_DEG_LNG, LAT_STEP, LNG_STEP,
  formatArea, areaToCells,
  cellOf, cellKey, parseKey, cellCenter, cellPoints, hexPoints, hexNeighbors, rectPoints,
  distanceMeters, inCity, useCity, getCity, visibleRange, buildPolygons, buildGridLines, buildTerritoryCenters
});

module.exports = api;
