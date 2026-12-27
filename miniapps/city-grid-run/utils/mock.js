// 测试模式的模拟版图、城市榜和好友榜。
const grid = require('./grid.js');
const colors = require('./colors.js');

const RIVALS = [
  { id: 'p1', name: '阿哲', color: colors.PALETTE[1].hex, base: 42 },
  { id: 'p2', name: '小雨', color: colors.PALETTE[2].hex, base: 36 },
  { id: 'p3', name: '老王', color: colors.PALETTE[3].hex, base: 28 },
  { id: 'p4', name: 'Kiki', color: colors.PALETTE[4].hex, base: 21 },
  { id: 'p5', name: '大飞', color: colors.PALETTE[5].hex, base: 15 }
];

// 补足测试榜单的前十，和地图上的模拟对手分开。
const CITY_RANK_EXTRAS = [
  { id: 'p6', name: '晨风', color: colors.PALETTE[6].hex, cells: 2 },
  { id: 'p7', name: '小鹿', color: colors.PALETTE[7].hex, cells: 2 },
  { id: 'p8', name: '青禾', color: colors.PALETTE[8].hex, cells: 1 },
  { id: 'p9', name: '阿麦', color: colors.PALETTE[9].hex, cells: 1 }
];

const FRIEND_PAGE_SIZE = 10;
const FRIEND_RANK_EXTRAS = ['小满', '阿森', '晴天', '米粒', '橙子', '阿乐', '山茶', '白露', '七七', '小北',
  '豆包', '池鱼', '雪球', '星河', '小宇', '暖阳', '林林', '默默', '团子'].map((name, i) => ({
  id: 'friend-' + i, name, color: colors.runnerColor(i + 6), cells: 19 - i
}));
const SEASON_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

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

function buildRanks(cells, myColorIndex, friendLimit = FRIEND_PAGE_SIZE) {
  const counts = countPlayerCells(cells);
  const all = [{ id: 'me', name: '我', color: colors.getColor(myColorIndex).hex, cells: counts.me }]
    .concat(RIVALS.map(p => ({ id: p.id, name: p.name, color: p.color, cells: counts[p.id] + p.base })), CITY_RANK_EXTRAS);
  all.sort((a, b) => b.cells - a.cells);
  const friendIds = ['me', 'p1', 'p2', 'p4'];
  const friends = all.filter(p => friendIds.indexOf(p.id) >= 0).concat(FRIEND_RANK_EXTRAS);
  friends.sort((a, b) => b.cells - a.cells);
  return {
    city: all.slice(0, colors.CITY_RANK_LIMIT).map((p, i) => Object.assign({ rank: i + 1, area: p.cells * grid.CELL_AREA_M2 }, p)),
    friend: friends.slice(0, friendLimit).map((p, i) => Object.assign({ rank: i + 1, area: p.cells * grid.CELL_AREA_M2 }, p)),
    hasMoreFriends: friends.length > friendLimit
  };
}

function seasonData(nowMS = Date.now()) {
  const local = new Date(nowMS + BEIJING_OFFSET_MS);
  const daysSinceMonday = (local.getUTCDay() + 6) % 7;
  const localMidnightUTC = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const startsAtMs = localMidnightUTC - BEIJING_OFFSET_MS - daysSinceMonday * 24 * 60 * 60 * 1000;
  return {
    current: { number: 1, startsAtMs, endsAtMs: startsAtMs + SEASON_WEEK_MS },
    previous: null,
    rewards: []
  };
}

module.exports = { RIVALS, FRIEND_PAGE_SIZE, seedNearby, grabNearby, countPlayerCells, buildRanks, seasonData };
