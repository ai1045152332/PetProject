const app = getApp();
const api = require('../../utils/api.js');
const store = require('../../utils/store.js');
const colors = require('../../utils/colors.js');
const grid = require('../../utils/grid.js');
const { estimatedCalories } = require('../../utils/run-metrics.js');

const MINI_COLS = 11;
const MINI_ROWS = 5;
const FOOTBALL_FIELD_M2 = 7140;
const BASKETBALL_COURT_M2 = 420;
const FORBIDDEN_CITY_M2 = 720000;

Page({
  data: {
    testMode: false,
    canShareRun: false,
    fromHistory: false,
    ceremonyActive: false,
    displayOccupiedCells: 0,
    generatingPoster: false,
    shareOpen: false,
    posterPath: '',
    posterError: '',
    playerNickname: '微信玩家',
    playerAvatarUrl: '',
    playerInitial: '微',
    territoryCells: [],
    hasNewPreviewCells: false,
    hasOwnedPreviewCells: false,
    highlights: [],
    summary: {
      time: '',
      cityName: '北京市',
      occupiedCells: 0,
      newCells: 0,
      newArea: grid.formatArea(0),
      distance: 0,
      distanceUnit: 'm',
      durationText: '—',
      paceText: '—',
      areaDisplay: grid.formatArea(0),
      areaComparison: '',
      areaShortComparison: '',
      newAreaComparison: '',
      nearbyRate: 0
    },
    myColor: '#3B82F6',
    myColorSoft: '#3B82F659'
  },
  onLoad(options) {
    const testMode = !!options && options.mode === 'test';
    const fromHistory = !!options && options.source === 'history';
    const profile = store.getProfile(testMode);
    const account = store.getProfile(false);
    const playerId = api.getSessionPlayerId() || profile.playerId;
    const lastRun = app.globalData.lastRun;
    const match = !fromHistory && lastRun && lastRun.testMode === testMode && (testMode || lastRun.playerId === playerId);
    this.run = match ? lastRun : store.latestRun(testMode, playerId, (options && options.city) || grid.getCity().code);
    const raw = this.run || {
      time: '', newCells: 0, distance: 0, totalCells: 0, area: 0, nearbyRate: 0
    };
    const distance = raw.distance || 0;
    const seconds = raw.durationMs > 0 ? raw.durationMs / 1000 : 0;
    const movingSeconds = raw.movingDurationMs > 0 ? raw.movingDurationMs / 1000 : seconds;
    const occupiedCells = grid.areaToCells(raw.area);
    const newCells = raw.newCells || 0;
    const comparison = formatAreaComparison(raw.area || 0, newCells * grid.CELL_AREA_M2);
    const previousRuns = filterPreviousRuns(store.getRuns(testMode), raw, testMode, profile.playerId);
    const highlights = this.run ? buildHighlights(raw, occupiedCells, previousRuns) : [];
    const preview = this.run ? buildTerritoryPreview(raw, occupiedCells, newCells) : { cells: [], hasNew: false, hasOwned: false };
    const summary = Object.assign({}, raw, {
      cityName: raw.cityName || grid.getCity().name || '北京市',
      distance: distance >= 1000 ? (distance / 1000).toFixed(2) : distance,
      distanceUnit: distance >= 1000 ? 'km' : 'm',
      durationText: movingSeconds ? clockText(movingSeconds, true) : '—',
      ascentText: Number.isFinite(raw.ascentMeters) ? String(raw.ascentMeters) : '—',
      caloriesText: !testMode && distance > 0 ? String(estimatedCalories(distance)) : '—',
      paceText: movingSeconds && distance ? clockText(movingSeconds * 1000 / distance) : '—',
      occupiedCells,
      newCells,
      areaDisplay: grid.formatArea(raw.area || 0),
      newArea: grid.formatArea(newCells * grid.CELL_AREA_M2),
      areaComparison: comparison.total,
      areaShortComparison: comparison.shortTotal,
      newAreaComparison: comparison.gain
    });
    const myColor = raw.color || colors.getColor(profile.colorIndex || 0).hex;
    this.playerNickname = account.nickname || '微信玩家';
    this.playerAvatarUrl = account.avatarUrl || '';
    const ceremonyActive = !fromHistory && !!this.run;
    const startCells = ceremonyActive ? Math.max(0, occupiedCells - Math.max(newCells, Math.min(occupiedCells, 10))) : occupiedCells;
    this.setData({
      testMode,
      fromHistory,
      canShareRun: !!this.run,
      ceremonyActive,
      displayOccupiedCells: startCells,
      playerNickname: this.playerNickname,
      playerAvatarUrl: this.playerAvatarUrl,
      playerInitial: getNicknameInitial(this.playerNickname),
      territoryCells: preview.cells,
      hasNewPreviewCells: preview.hasNew,
      hasOwnedPreviewCells: preview.hasOwned,
      highlights,
      summary,
      myColor,
      myColorSoft: colors.withAlpha(myColor, 0x59)
    });
    if (this.data.canShareRun) {
      if (typeof wx.showShareMenu === 'function') wx.showShareMenu({ menus: ['shareAppMessage'] });
    } else if (typeof wx.hideShareMenu === 'function') {
      wx.hideShareMenu();
    }
    if (ceremonyActive) this.startCeremony(startCells, occupiedCells);
  },
  onUnload() {
    if (this.countTimer) {
      clearInterval(this.countTimer);
      this.countTimer = null;
    }
  },
  onPlayerAvatarError() {
    this.playerAvatarUrl = '';
    this.setData({ playerAvatarUrl: '' });
  },
  startCeremony(fromCount, toCount) {
    if (typeof wx.vibrateShort === 'function') {
      try { wx.vibrateShort({ type: 'light' }); } catch (err) {}
    }
    if (fromCount >= toCount) {
      this.setData({ displayOccupiedCells: toCount });
      return;
    }
    const totalSteps = 16;
    let step = 0;
    this.countTimer = setInterval(() => {
      step++;
      const progress = 1 - Math.pow(1 - step / totalSteps, 3);
      const current = step >= totalSteps ? toCount : Math.round(fromCount + (toCount - fromCount) * progress);
      this.setData({ displayOccupiedCells: current });
      if (step >= totalSteps) {
        clearInterval(this.countTimer);
        this.countTimer = null;
      }
    }, 28);
  },
  openShare() {
    if (!this.data.canShareRun) return;
    this.setData({ shareOpen: true });
    if (!this.data.posterPath) this.preparePoster();
  },
  closeShare() {
    this.setData({ shareOpen: false });
  },
  async preparePoster() {
    if (this.data.generatingPoster) return;
    this.setData({ generatingPoster: true, posterError: '' });
    try {
      const canvas = await queryPosterCanvas(this);
      await renderPoster(canvas, {
        summary: this.data.summary,
        myColor: this.data.myColor,
        highlights: this.data.highlights,
        territoryCells: this.data.territoryCells,
        hasNew: this.data.hasNewPreviewCells,
        hasOwned: this.data.hasOwnedPreviewCells,
        nickname: this.playerNickname,
        avatarUrl: this.playerAvatarUrl,
        testMode: this.data.testMode
      });
      const posterPath = await exportPosterFile(canvas);
      this.shareImagePath = await exportPosterFile(canvas, true).catch(() => '');
      this.setData({ posterPath });
    } catch (err) {
      this.setData({ posterError: (err && err.message) || '海报生成失败，请重试' });
    } finally {
      this.setData({ generatingPoster: false });
    }
  },
  async savePoster() {
    if (!this.data.posterPath) return;
    try {
      await persistPosterImage(this.data.posterPath);
    } catch (err) {
      toast((err && err.message) || '保存失败，请重试');
    }
  },
  goBack() {
    const goToMap = () => wx.reLaunch({ url: '/pages/run/run' });
    if (typeof wx.navigateBack === 'function') wx.navigateBack({ fail: goToMap });
    else goToMap();
  },
  onShareAppMessage() {
    if (!this.data.canShareRun) return;
    const card = app.shareCard(this.run);
    if (this.shareImagePath) card.imageUrl = this.shareImagePath;
    const { distance, distanceUnit, newCells } = this.data.summary;
    card.title = `城格跑 · ${distance} ${distanceUnit} · 新占 ${newCells} 格`;
    return card;
  }
});

function clockText(seconds, showHours = false) {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const hours = showHours ? Math.floor(minutes / 60) : 0;
  const time = String(hours ? minutes % 60 : minutes).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
  return hours ? hours + ':' + time : time;
}

function toast(title, icon = 'none') {
  if (typeof wx.showToast === 'function') wx.showToast({ title, icon });
}

function formatAreaComparison(areaM2, newAreaM2) {
  let total = '走满 1 格就相当于 1.4 个足球场';
  let shortTotal = '等待开拓首格';
  if (areaM2 >= FORBIDDEN_CITY_M2) {
    const count = trimDecimal(areaM2 / FORBIDDEN_CITY_M2);
    total = '相当于 ' + count + ' 座故宫';
    shortTotal = '约 ' + count + ' 座故宫';
  } else if (areaM2 >= FOOTBALL_FIELD_M2) {
    const count = trimDecimal(areaM2 / FOOTBALL_FIELD_M2);
    total = '相当于 ' + count + ' 个标准足球场';
    shortTotal = '约 ' + count + ' 个足球场';
  } else if (areaM2 > 0) {
    const count = Math.max(1, Math.round(areaM2 / BASKETBALL_COURT_M2));
    total = '相当于 ' + count + ' 个标准篮球场';
    shortTotal = '约 ' + count + ' 个篮球场';
  }
  let gain = '';
  if (newAreaM2 >= FOOTBALL_FIELD_M2) {
    gain = '约 ' + trimDecimal(newAreaM2 / FOOTBALL_FIELD_M2) + ' 个足球场';
  } else if (newAreaM2 > 0) {
    gain = '约 ' + Math.max(1, Math.round(newAreaM2 / BASKETBALL_COURT_M2)) + ' 个篮球场';
  }
  return { total, shortTotal, gain };
}

function trimDecimal(value) {
  return String(Number(value.toFixed(1)));
}

function getNicknameInitial(nickname) {
  const value = String(nickname || '').trim();
  return value ? Array.from(value)[0] : '我';
}

function filterPreviousRuns(runs, current, testMode, playerId) {
  let skippedCurrent = false;
  return (runs || []).filter(item => {
    if (!item) return false;
    if (!testMode && playerId && item.playerId !== playerId) return false;
    if (!skippedCurrent && (
      (current.runId && item.runId === current.runId) ||
      (current.settledAtMs && item.settledAtMs === current.settledAtMs) ||
      (item.time === current.time && item.distance === current.distance && item.newCells === current.newCells)
    )) {
      skippedCurrent = true;
      return false;
    }
    return true;
  });
}

function buildHighlights(raw, occupiedCells, previousRuns) {
  const badges = [];
  const newCells = raw.newCells || 0;
  const stolenCells = raw.stolenCells || 0;
  const distance = raw.distance || 0;
  const push = (label, tone) => {
    if (badges.length < 3) badges.push({ label, tone });
  };
  if (stolenCells > 0) push('抢地成功 +' + stolenCells + '格', 'gold');
  if (newCells >= 5) push('开疆猛将 +' + newCells + '格', 'accent');
  else if (newCells > 0) push('新开疆 +' + newCells + '格', 'accent');

  if (previousRuns.length === 0 && occupiedCells > 0) {
    push('首次插旗', 'mint');
  } else if (distance >= 500 && previousRuns.every(item => (item.distance || 0) < distance)) {
    push('刷新单次最远', 'gold');
  } else if (newCells >= 2 && previousRuns.every(item => (item.newCells || 0) < newCells)) {
    push('刷新单次最多新格', 'gold');
  }

  const timestamp = raw.settledAtMs ? new Date(raw.settledAtMs) : new Date();
  const hour = timestamp.getHours();
  if (hour >= 5 && hour < 9) push('清晨开拓者', 'mint');
  else if (hour >= 21 || hour < 5) push('夜行领主', 'violet');

  if (distance >= 1000) push('单次破公里', 'mint');
  return badges;
}

function buildTerritoryPreview(raw, occupiedCells, newCells) {
  const matrix = Array.from({ length: MINI_ROWS * MINI_COLS }, (_, index) => ({
    key: index,
    kind: 'empty',
    delay: 0
  }));
  const snapshot = raw && raw.snapshotCells;
  const newly = snapshot && Array.isArray(snapshot.newly) ? snapshot.newly : [];
  const owned = snapshot && Array.isArray(snapshot.owned) ? snapshot.owned : [];

  if (newly.length || owned.length) {
    const focus = newly.length ? newly : owned;
    let minRow = Infinity, maxRow = -Infinity, minCol = Infinity, maxCol = -Infinity;
    focus.forEach(([row, col]) => {
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
    });
    const spanRow = maxRow - minRow + 1;
    const spanCol = maxCol - minCol + 1;
    const needsScale = spanRow > MINI_ROWS || spanCol > MINI_COLS;
    const mapPoint = ([row, col]) => {
      if (needsScale) {
        const scale = Math.max(spanRow / MINI_ROWS, spanCol / MINI_COLS);
        const scaledRows = Math.max(1, Math.ceil(spanRow / scale));
        const scaledCols = Math.max(1, Math.ceil(spanCol / scale));
        const padRow = Math.floor((MINI_ROWS - scaledRows) / 2);
        const padCol = Math.floor((MINI_COLS - scaledCols) / 2);
        return [
          padRow + Math.floor((row - minRow) / scale),
          padCol + Math.floor((col - minCol) / scale)
        ];
      }
      const padRow = Math.floor((MINI_ROWS - spanRow) / 2);
      const padCol = Math.floor((MINI_COLS - spanCol) / 2);
      return [padRow + (row - minRow), padCol + (col - minCol)];
    };
    owned.forEach(coord => {
      const [row, col] = mapPoint(coord);
      if (row >= 0 && row < MINI_ROWS && col >= 0 && col < MINI_COLS) {
        matrix[row * MINI_COLS + col].kind = 'owned';
      }
    });
    let popOrder = 0;
    newly.forEach(coord => {
      const [row, col] = mapPoint(coord);
      if (row >= 0 && row < MINI_ROWS && col >= 0 && col < MINI_COLS) {
        const slot = matrix[row * MINI_COLS + col];
        slot.kind = 'new';
        slot.delay = Math.min(popOrder * 55, 360);
        popOrder++;
      }
    });
  } else if (occupiedCells > 0 || newCells > 0) {
    const spiral = [
      [2, 5], [2, 6], [2, 4], [1, 5], [3, 5], [1, 6], [3, 6], [1, 4], [3, 4],
      [2, 7], [2, 3], [1, 7], [3, 7], [1, 3], [3, 3], [2, 8], [2, 2], [0, 5], [4, 5]
    ];
    const totalFill = Math.min(spiral.length, Math.max(occupiedCells, newCells));
    const newFill = Math.min(totalFill, newCells);
    for (let index = 0; index < totalFill; index++) {
      const [row, col] = spiral[index];
      const isNew = index < newFill;
      matrix[row * MINI_COLS + col] = {
        key: row * MINI_COLS + col,
        kind: isNew ? 'new' : 'owned',
        delay: isNew ? Math.min(index * 55, 360) : 0
      };
    }
  }
  return {
    cells: matrix,
    hasNew: matrix.some(item => item.kind === 'new'),
    hasOwned: matrix.some(item => item.kind === 'owned')
  };
}

function queryPosterCanvas(page) {
  return new Promise((resolve, reject) => {
    wx.createSelectorQuery().in(page).select('#poster-canvas').fields({ node: true, size: true }).exec(res => {
      const canvas = res && res[0] && res[0].node;
      if (!canvas) reject(new Error('当前预览环境不支持生成海报，请在微信中打开'));
      else resolve(canvas);
    });
  });
}

function loadPosterImage(canvas, src) {
  if (!src || typeof canvas.createImage !== 'function') return Promise.resolve(null);
  return new Promise(resolve => {
    let settled = false;
    const done = img => { if (!settled) { settled = true; resolve(img); } };
    const timer = setTimeout(() => done(null), 3500);
    const image = canvas.createImage();
    image.onload = () => { clearTimeout(timer); done(image); };
    image.onerror = () => { clearTimeout(timer); done(null); };
    image.src = src;
  });
}

async function renderPoster(canvas, payload) {
  const width = 750;
  const height = 1280;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const { summary, myColor, highlights, territoryCells, hasNew, hasOwned, nickname, avatarUrl } = payload;

  // Background
  ctx.fillStyle = '#101933';
  ctx.fillRect(0, 0, width, height);

  // Top dark hero card
  const cardX = 36, cardY = 36, cardW = width - 72, cardH = 590;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 34);
  const field = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  field.addColorStop(0, '#27235c');
  field.addColorStop(1, '#122648');
  ctx.fillStyle = field;
  ctx.fill();

  // Top color accent bar
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 34);
  ctx.clip();
  ctx.fillStyle = myColor;
  ctx.fillRect(cardX, cardY, cardW, 10);
  ctx.restore();

  // Header: avatar + nickname + city/time
  const avatarImg = await loadPosterImage(canvas, avatarUrl);
  const headerX = cardX + 36;
  const headerY = cardY + 46;
  if (avatarImg) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(headerX + 26, headerY + 26, 26, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(avatarImg, headerX, headerY, 52, 52);
    ctx.restore();
  } else {
    ctx.beginPath();
    ctx.arc(headerX + 26, headerY + 26, 26, 0, Math.PI * 2);
    ctx.fillStyle = myColor;
    ctx.fill();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 28px -apple-system, PingFang SC, sans-serif';
  ctx.fillText(nickname || '微信玩家', headerX + 68, headerY + 25);
  ctx.fillStyle = '#9fb0c8';
  ctx.font = '400 21px -apple-system, PingFang SC, sans-serif';
  ctx.fillText((summary.cityName || '北京市') + ' · ' + (summary.time || '户外占地'), headerX + 68, headerY + 52);

  // Hero headline
  ctx.fillStyle = '#a8b8cf';
  ctx.font = '500 24px -apple-system, PingFang SC, sans-serif';
  ctx.fillText('我占领了', headerX, cardY + 154);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 84px -apple-system, PingFang SC, sans-serif';
  const numText = String(summary.occupiedCells || 0);
  ctx.fillText(numText, headerX, cardY + 244);
  const numWidth = ctx.measureText(numText).width;
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 30px -apple-system, PingFang SC, sans-serif';
  ctx.fillText('个格子', headerX + numWidth + 14, cardY + 240);

  // Fun conversion pill
  const funText = summary.areaComparison || '';
  ctx.font = '600 22px -apple-system, PingFang SC, sans-serif';
  const pillW = Math.min(cardW - 72, ctx.measureText(funText).width + 40);
  drawRoundedRect(ctx, headerX, cardY + 266, pillW, 44, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  ctx.fill();
  ctx.fillStyle = '#f1f5f9';
  ctx.fillText(funText, headerX + 20, cardY + 296);

  // Territory shape thumbnail box
  const mapX = headerX, mapY = cardY + 334, mapW = cardW - 72, mapH = 224;
  drawRoundedRect(ctx, mapX, mapY, mapW, mapH, 22);
  ctx.fillStyle = '#0d1422';
  ctx.fill();
  const padX = 24, padTop = 20, gap = 7;
  const cellSize = Math.floor(Math.min((mapW - padX * 2 - gap * (MINI_COLS - 1)) / MINI_COLS, (mapH - 64 - gap * (MINI_ROWS - 1)) / MINI_ROWS));
  const gridW = cellSize * MINI_COLS + gap * (MINI_COLS - 1);
  const startX = mapX + Math.floor((mapW - gridW) / 2);
  const startY = mapY + padTop;
  (territoryCells || []).forEach((cell, idx) => {
    const row = Math.floor(idx / MINI_COLS);
    const col = idx % MINI_COLS;
    const cx = startX + col * (cellSize + gap);
    const cy = startY + row * (cellSize + gap);
    drawRoundedRect(ctx, cx, cy, cellSize, cellSize, 8);
    if (cell.kind === 'new') {
      ctx.fillStyle = myColor;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (cell.kind === 'owned') {
      ctx.fillStyle = colors.withAlpha(myColor, 0x59);
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fill();
    }
  });
  // Legend inside map box
  const legendY = mapY + mapH - 22;
  ctx.font = '400 20px -apple-system, PingFang SC, sans-serif';
  let lx = startX;
  if (hasNew) {
    ctx.fillStyle = myColor;
    ctx.beginPath(); ctx.arc(lx + 7, legendY - 7, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('本次新占', lx + 20, legendY);
    lx += 126;
  }
  if (hasOwned) {
    ctx.fillStyle = colors.withAlpha(myColor, 0x66);
    ctx.beginPath(); ctx.arc(lx + 7, legendY - 7, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('已有地盘', lx + 20, legendY);
  }

  // Highlight badges row
  let nextY = cardY + cardH + 26;
  if (highlights && highlights.length) {
    let bx = cardX;
    ctx.font = '600 22px -apple-system, PingFang SC, sans-serif';
    highlights.forEach(item => {
      const bw = ctx.measureText(item.label).width + 36;
      if (bx + bw > cardX + cardW) return;
      drawRoundedRect(ctx, bx, nextY, bw, 46, 23);
      ctx.fillStyle = item.tone === 'gold' ? '#fef3c7' : (item.tone === 'mint' ? '#dcfce7' : (item.tone === 'violet' ? '#ede9fe' : '#e0edff'));
      ctx.fill();
      ctx.fillStyle = item.tone === 'gold' ? '#92400e' : (item.tone === 'mint' ? '#166534' : (item.tone === 'violet' ? '#5b21b6' : '#1d4ed8'));
      ctx.fillText(item.label, bx + 18, nextY + 31);
      bx += bw + 14;
    });
    nextY += 68;
  }

  // Metrics white card
  drawRoundedRect(ctx, cardX, nextY, cardW, 134, 28);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  const metrics = [
    { title: '距离', value: String(summary.distance) + ' ' + summary.distanceUnit },
    { title: '运动时间', value: summary.durationText },
    { title: '平均配速', value: summary.paceText === '—' ? '—' : summary.paceText + '/km' }
  ];
  const colW = cardW / 3;
  metrics.forEach((metric, idx) => {
    const centerX = cardX + colW * idx + colW / 2;
    if (idx > 0) {
      ctx.strokeStyle = 'rgba(60,60,67,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cardX + colW * idx, nextY + 28);
      ctx.lineTo(cardX + colW * idx, nextY + 106);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#636366';
    ctx.font = '400 22px -apple-system, PingFang SC, sans-serif';
    ctx.fillText(metric.title, centerX, nextY + 52);
    ctx.fillStyle = '#1c1c1e';
    ctx.font = '700 32px -apple-system, PingFang SC, sans-serif';
    ctx.fillText(metric.value, centerX, nextY + 98);
  });
  ctx.textAlign = 'left';
  nextY += 156;

  const ascent = summary.ascentText === '—' ? '—' : summary.ascentText + ' m';
  const calories = summary.caloriesText === '—' ? '—' : summary.caloriesText + ' kcal';
  const weather = summary.weather || {};
  const conditions = [
    weather.nowTemp && weather.nowTemp + ' °C',
    weather.humidity && '湿度 ' + weather.humidity + '%',
    weather.windSpeed && (weather.windDir || '') + ' ' + weather.windSpeed + ' km/h'
  ].filter(Boolean).join('   ');
  ctx.fillStyle = '#dce5ff';
  ctx.font = '500 24px -apple-system, PingFang SC, sans-serif';
  ctx.fillText('累计上升 ' + ascent + '     估算热量 ' + calories, cardX + 20, nextY + 31, cardW - 40);
  if (conditions) ctx.fillText(conditions, cardX + 20, nextY + 70, cardW - 40);
  nextY += conditions ? 98 : 61;

  // Territory summary rows card
  drawRoundedRect(ctx, cardX, nextY, cardW, 152, 28);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  const rows = [
    { label: '累计占领', value: (summary.areaDisplay && summary.areaDisplay.text) || '0 m²' },
    { label: '周边 1km 占领率', value: (summary.nearbyRate || 0) + '%' }
  ];
  rows.forEach((row, idx) => {
    const ry = nextY + idx * 76;
    if (idx > 0) {
      ctx.strokeStyle = 'rgba(60,60,67,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cardX + 28, ry);
      ctx.lineTo(cardX + cardW - 28, ry);
      ctx.stroke();
    }
    ctx.fillStyle = '#636366';
    ctx.font = '400 24px -apple-system, PingFang SC, sans-serif';
    ctx.fillText(row.label, cardX + 28, ry + 47);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1c1c1e';
    ctx.font = '600 26px -apple-system, PingFang SC, sans-serif';
    ctx.fillText(row.value, cardX + cardW - 28, ry + 47);
    ctx.textAlign = 'left';
  });

  // Footer watermark
  const footerY = height - 42;
  ctx.fillStyle = myColor;
  ctx.beginPath();
  ctx.arc(cardX + 10, footerY - 8, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#636366';
  ctx.font = '600 22px -apple-system, PingFang SC, sans-serif';
  ctx.fillText('抢地盘Pro', cardX + 28, footerY);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#8e8e93';
  ctx.font = '400 21px -apple-system, PingFang SC, sans-serif';
  ctx.fillText('散步也能占领城市', cardX + cardW, footerY);
  ctx.textAlign = 'left';
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function exportPosterFile(canvas, thumbnail = false) {
  return new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      ...(thumbnail ? { x: 36, y: 36, width: 678, height: 542 } : {}),
      destWidth: thumbnail ? 540 : canvas.width,
      destHeight: thumbnail ? 432 : canvas.height,
      fileType: 'png',
      success: res => res && res.tempFilePath ? resolve(res.tempFilePath) : reject(new Error('海报导出失败')),
      fail: () => reject(new Error('海报导出失败，请重试'))
    });
  });
}

function persistPosterImage(filePath) {
  if (typeof wx.saveImageToPhotosAlbum !== 'function') {
    if (typeof wx.previewImage === 'function') {
      wx.previewImage({ urls: [filePath] });
      return Promise.resolve();
    }
    return Promise.reject(new Error('当前环境不支持保存相册'));
  }
  return new Promise((resolve, reject) => {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        if (typeof wx.vibrateShort === 'function') {
          try { wx.vibrateShort({ type: 'light' }); } catch (err) {}
        }
        toast('海报已保存到相册', 'success');
        resolve();
      },
      fail: err => {
        const msg = (err && err.errMsg) || '';
        if (msg.includes('cancel')) {
          resolve();
          return;
        }
        if (typeof wx.previewImage === 'function') {
          wx.previewImage({ urls: [filePath] });
          toast('长按图片即可保存或转发海报');
          resolve();
          return;
        }
        reject(new Error('请允许相册权限后重试'));
      }
    });
  });
}
