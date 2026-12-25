// 模拟同城玩家版图与榜单（用于无后端阶段演示；真实版由云数据库与开放数据域提供）
const grid = require('./grid.js');
const colors = require('./colors.js');

const RIVALS = [
  { id: 'p1', name: '阿哲', color: colors.PALETTE[1].hex, base: 42 },
  { id: 'p2', name: '小雨', color: colors.PALETTE[2].hex, base: 36 },
  { id: 'p3', name: '老王', color: colors.PALETTE[3].hex, base: 28 },
  { id: 'p4', name: 'Kiki', color: colors.PALETTE[4].hex, base: 21 },
  { id: 'p5', name: '大飞', color: colors.PALETTE[5].hex, base: 15 }
];

function seedNearby(cells, center) {
  const c = grid.cellOf(center.latitude, center.longitude);
  const seeds = [
    { id: 'p1', dr: 1, dc: -2, n: 5 },
    { id: 'p2', dr: -4, dc: 0, n: 5 },
    { id: 'p3', dr: 2, dc: 3, n: 4 },
    { id: 'p4', dr: -2, dc: -4, n: 4 },
    { id: 'p5', dr: 4, dc: -1, n: 3 }
  ];
  seeds.forEach(s => {
    for (let i = 0; i < s.n; i++) {
      const row = c.row + s.dr + (i % 3);
      const col = c.col + s.dc + Math.floor(i / 3);
      cells[grid.cellKey(row, col)] = s.id;
    }
  });
  cells[grid.cellKey(c.row - 1, c.col)] = 'me';
  cells[grid.cellKey(c.row - 1, c.col + 1)] = 'me';
  cells[grid.cellKey(c.row, c.col + 1)] = 'me';
  return cells;
}

function grabNearby(cells, center, count) {
  const c = grid.cellOf(center.latitude, center.longitude);
  const who = RIVALS[Math.floor(Math.random() * RIVALS.length)];
  let changed = 0;
  for (let i = 0; i < (count || 2); i++) {
    const row = c.row + Math.floor(Math.random() * 9) - 4;
    const col = c.col + Math.floor(Math.random() * 9) - 4;
    const key = grid.cellKey(row, col);
    if (cells[key] !== who.id) { cells[key] = who.id; changed++; }
  }
  return { who, changed };
}

function countPlayerCells(cells) {
  const counts = { me: 0 };
  RIVALS.forEach(p => { counts[p.id] = 0; });
  Object.keys(cells).forEach(k => {
    const owner = cells[k];
    if (counts[owner] !== undefined) counts[owner]++;
  });
  return counts;
}

function buildRanks(cells, myColorIndex) {
  const counts = countPlayerCells(cells);
  const all = [{ id: 'me', name: '我', color: colors.getColor(myColorIndex).hex, cells: counts.me }]
    .concat(RIVALS.map(p => ({ id: p.id, name: p.name, color: p.color, cells: counts[p.id] + p.base })));
  all.sort((a, b) => b.cells - a.cells);
  const friendIds = ['me', 'p1', 'p2', 'p4'];
  const friends = all.filter(p => friendIds.indexOf(p.id) >= 0);
  return {
    city: all.map((p, i) => Object.assign({ rank: i + 1, area: p.cells * 10000 }, p)),
    friend: friends.map((p, i) => Object.assign({ rank: i + 1, area: p.cells * 10000 }, p))
  };
}

module.exports = { RIVALS, seedNearby, grabNearby, countPlayerCells, buildRanks };
