const grid = require('./grid.js');
const CITY_RANK_LIMIT = 10;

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
  { name: '石板灰', hex: '#64748B' }
];

function withAlpha(hex, alphaByte) {
  const a = alphaByte.toString(16).toUpperCase().padStart(2, '0');
  return hex + a;
}

function getColor(index) {
  return PALETTE[((index || 0) % PALETTE.length + PALETTE.length) % PALETTE.length];
}

function runnerColor(playerId) { return getColor(playerId).hex; }

function cityRankRows(entries, playerId, myColor) {
  return entries.slice(0, CITY_RANK_LIMIT).map(entry => {
    const isMe = entry.playerId === playerId;
    return Object.assign({}, entry, {
      id: isMe ? 'me' : String(entry.playerId),
      areaText: grid.formatArea(entry.area).text,
      color: isMe ? myColor : runnerColor(entry.playerId)
    });
  });
}

function rankSections(entries) {
  return { podium: entries.slice(0, 3), rows: entries.slice(3) };
}

// 生成 <map> polygons 所需的 fill/stroke 颜色映射
function buildColorMap(myColorIndex, rivals) {
  const map = {};
  map.me = {
    fill: withAlpha(getColor(myColorIndex).hex, 0x38),
    stroke: withAlpha(getColor(myColorIndex).hex, 0xC7)
  };
  (rivals || []).forEach(p => {
    map[p.id] = { fill: withAlpha(p.color, 0x38), stroke: withAlpha(p.color, 0xC7) };
  });
  return map;
}

module.exports = { PALETTE, CITY_RANK_LIMIT, getColor, withAlpha, buildColorMap, runnerColor, cityRankRows, rankSections };
