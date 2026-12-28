const grid = require('./grid.js');
const BASE_COLOR_COUNT = 22;
const CITY_RANK_LIMIT = 10;
const FRIEND_RANK_LIMIT = 50;

// 每位玩家一个稳定专属色；格子只存 owner，渲染时按 owner 取色，换色即时同步历史格。
const PALETTE = [
  { name: '天空蓝', hex: '#3B82F6' },
  { name: '活力橙', hex: '#F97316' },
  { name: '薄荷绿', hex: '#10B981' },
  { name: '紫罗兰', hex: '#A855F7' },
  { name: '樱花粉', hex: '#EC4899' },
  { name: '琥珀黄', hex: '#EAB308' },
  { name: '青碧色', hex: '#06B6D4' },
  { name: '珊瑚红', hex: '#EF4444' },
  { name: '靛青色', hex: '#6366F1' },
  { name: '青柠绿', hex: '#84CC16' },
  { name: '玫红色', hex: '#F43F5E' },
  { name: '天青色', hex: '#0EA5E9' },
  { name: '焦糖棕', hex: '#B45309' },
  { name: '松石绿', hex: '#14B8A6' },
  { name: '葡萄紫', hex: '#9333EA' },
  { name: '石板灰', hex: '#64748B' },
  { name: '深海蓝', hex: '#1D4ED8' },
  { name: '墨绿', hex: '#047857' },
  { name: '酒红', hex: '#991B1B' },
  { name: '深紫', hex: '#6D28D9' },
  { name: '炭灰', hex: '#334155' },
  { name: '深棕', hex: '#78350F' },
  { name: '极光青', hex: '#00A896' },
  { name: '午夜蓝', hex: '#253494' },
  { name: '落日金', hex: '#D97706' },
  { name: '霓虹紫', hex: '#C026D3' }
];

function withAlpha(hex, alphaByte) {
  const a = alphaByte.toString(16).toUpperCase().padStart(2, '0');
  return hex + a;
}

function getColor(index) {
  return PALETTE[((index || 0) % PALETTE.length + PALETTE.length) % PALETTE.length];
}

function runnerColor(playerId) { return getColor(playerId % BASE_COLOR_COUNT).hex; }

function cityRankRows(entries, playerId, myColor, limit = CITY_RANK_LIMIT) {
  return entries.slice(0, limit).map(entry => {
    const isMe = entry.playerId === playerId;
    const hasChosenColor = Number.isInteger(entry.colorIndex) && entry.colorIndex >= 0 && entry.colorIndex < PALETTE.length;
    return Object.assign({}, entry, {
      id: isMe ? 'me' : String(entry.playerId),
      areaText: grid.formatArea(entry.area).text,
      color: isMe ? myColor : (hasChosenColor ? getColor(entry.colorIndex).hex : runnerColor(entry.playerId))
    });
  });
}

function rankSections(entries) {
  return { podium: entries.slice(0, 3), rows: entries.slice(3) };
}

function colorChoices() {
  return PALETTE.map((color, index) => ({ index, name: color.name, hex: color.hex }));
}

// 生成 <map> polygons 所需的 fill/stroke 颜色映射
function buildColorMap(myColorIndex, rivals) {
  const map = {};
  map.me = {
    fill: withAlpha(getColor(myColorIndex).hex, 0x34),
    stroke: getColor(myColorIndex).hex
  };
  (rivals || []).forEach(p => {
    map[p.id] = { fill: withAlpha(p.color, 0x28), stroke: p.color };
  });
  return map;
}

module.exports = { PALETTE, BASE_COLOR_COUNT, CITY_RANK_LIMIT, FRIEND_RANK_LIMIT, getColor, withAlpha, buildColorMap, runnerColor, cityRankRows, rankSections, colorChoices };
