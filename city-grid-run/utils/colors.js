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

function cityRankRows(entries, playerId, theme) {
  return entries.map(entry => {
    const isMe = entry.playerId === playerId;
    return Object.assign({}, entry, {
      id: isMe ? 'me' : String(entry.playerId),
      color: isMe ? theme.main : runnerColor(entry.playerId),
      rowStyle: isMe ? 'background:' + theme.soft : '',
      noStyle: isMe ? 'color:' + theme.main : ''
    });
  });
}

// 由专属色派生整套页面主题色：主色、浅底、边框、阴影与按钮文字色
function themeOf(hex) {
  const v = parseInt((hex || '#3B82F6').replace('#', ''), 16);
  const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const rgb = r + ',' + g + ',' + b;
  return {
    main: hex,
    on: lum > 0.62 ? '#0f172a' : '#ffffff',
    soft: 'rgba(' + rgb + ',0.10)',
    tint: 'rgba(' + rgb + ',0.16)',
    border: 'rgba(' + rgb + ',0.26)',
    shadow: 'rgba(' + rgb + ',0.24)',
    top: 'rgba(' + rgb + ',0.24)'
  };
}

// 生成 <map> polygons 所需的 fill/stroke 颜色映射
function buildColorMap(myColorIndex, rivals) {
  const map = {};
  map.me = {
    fill: withAlpha(getColor(myColorIndex).hex, 0x73),
    stroke: withAlpha(getColor(myColorIndex).hex, 0xE6)
  };
  (rivals || []).forEach(p => {
    map[p.id] = { fill: withAlpha(p.color, 0x73), stroke: withAlpha(p.color, 0xE6) };
  });
  return map;
}

module.exports = { PALETTE, getColor, withAlpha, buildColorMap, themeOf, runnerColor, cityRankRows };
