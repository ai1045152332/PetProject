const app = getApp();
const grid = require('../../utils/grid.js');
const colors = require('../../utils/colors.js');
const loc = require('../../utils/loc.js');
const store = require('../../utils/store.js');
const mock = require('../../utils/mock.js');
const config = require('../../utils/config.js');
const api = require('../../utils/api.js');

const MAX_RUN_POINTS = 5000;
const MAX_RUN_SECONDS = 4 * 60 * 60;
const MAX_SAMPLE_GAP_MS = 120000;

Page({
  data: {
    latitude: grid.ORIGIN.lat,
    longitude: grid.ORIGIN.lng,
    scale: 16,
    polygons: [],
    polylines: [],
    distance: 0,
    gainArea: 0,
    myArea: 0,
    pace: '--',
    nearbyRate: 0,
    testMode: false,
    positionKnown: false,
    mapMoved: false,
    canFinish: false,
    tracking: false,
    runBtnText: '开始跑步',
    statusText: '准备出发',
    myColor: '#3B82F6',
    myColorName: '天空蓝',
    theme: colors.themeOf('#3B82F6'),
    challengeArea: 0,
    mapSubkey: '',
    showNativeMap: true,
    viewCells: [],
    gridBgStyle: '',
    tab: 'run',
    tabRunStyle: '',
    tabCityStyle: '',
    tabFriendStyle: '',
    tabCardStyle: '',
    cityRanks: [],
    friendRanks: [],
    rankStatus: '',
    mapStatus: '',
    canDiscardRun: false
  },
  onLoad(options) {
    if (options && options.scene === 'challenge' && options.score) {
      const score = Number(options.score);
      if (Number.isInteger(score) && score > 0 && score < 1000000) this.setData({ challengeArea: score * 10000 });
    }
    const key = config.TMAP_SUBKEY;
    this.setData({ mapSubkey: key && key.indexOf('Please apply') !== 0 ? key : '' });
    this.initRun(false);
  },
  initRun(testMode) {
    this.modeVersion = (this.modeVersion || 0) + 1;
    this.cells = testMode ? store.getCells(true) : {};
    if (testMode && Object.keys(this.cells).length === 0) mock.seedNearby(this.cells, loc.MOCK_START);
    this.trail = [];
    this.runPoints = [];
    this.serverCells = {};
    this.serverRanks = [];
    this.playerId = null;
    this.lastCellsRequest = null;
    this.rankLoading = false;
    this.pendingRun = testMode ? null : store.getPendingRun();
    this.running = false;
    this.distance = 0;
    this.newCells = 0;
    this.elapsed = 0;
    this.lastPoint = null;
    this.lastPointAt = null;
    this.runPosition = null;
    this.stopTracking = null;
    this.summary = null;
    this.mockRoute = testMode ? { index: 0, position: loc.MOCK_START } : null;
    this.center = testMode ? loc.MOCK_START : { latitude: grid.ORIGIN.lat, longitude: grid.ORIGIN.lng };
    this.scale = 16;
    this.setData({
      testMode, positionKnown: testMode, mapMoved: false, canFinish: false, tracking: false,
      showNativeMap: supportsNativeMap(),
      rankStatus: '', mapStatus: '', canDiscardRun: false,
      distance: 0, pace: '--', runBtnText: '开始跑步', statusText: '准备出发'
    });
    this.refreshColor();
    this.buildRender();
    if (testMode) this.startRun();
    else {
      if (this.pendingRun) this.setData({ runBtnText: '重试上传', statusText: '有一条待上传战绩', canDiscardRun: true });
      this.loadNearbyCells();
      this.locateCurrent(false);
      if (this.data.tab === 'city') this.loadCityRanks();
    }
  },
  toggleTestMode() {
    if (this.summary || this.uploading) return;
    if (!this.data.testMode && this.distance > 0 && !this.pendingRun) {
      toast('请先结束并结算当前跑步');
      return;
    }
    this.stopRun();
    this.initRun(!this.data.testMode);
    if (this.data.testMode && typeof wx.hideShareMenu === 'function') wx.hideShareMenu();
    if (!this.data.testMode && typeof wx.showShareMenu === 'function') wx.showShareMenu();
  },
  locateMe() { this.locateCurrent(true); },
  locateCurrent(notify) {
    const testMode = this.data.testMode;
    const version = this.modeVersion;
    const finish = (pos, fromGps) => {
      if (this.modeVersion !== version) return;
      this.center = pos;
      if (fromGps && !this.runPoints.length) this.runPosition = pos;
      this.setData({ positionKnown: true, mapMoved: false });
      this.buildRender();
      if (!testMode) this.loadNearbyCells(notify);
      if (notify) toast(fromGps ? '已定位到当前位置' : '已回到当前位置');
    };
    if (testMode) {
      finish(this.runPosition || loc.MOCK_START, false);
      return;
    }
    if (typeof wx.getLocation !== 'function') {
      if (notify) toast('当前微信版本不支持定位');
      return;
    }
    wx.getLocation({
      type: 'gcj02',
      isHighAccuracy: true,
      success: res => {
        if (Number.isFinite(res.latitude) && Number.isFinite(res.longitude)) {
          finish({ latitude: res.latitude, longitude: res.longitude }, true);
        } else if (notify) toast('暂未获取到当前位置');
      },
      fail: () => {
        if (this.modeVersion !== version) return;
        if (this.runPosition) finish(this.runPosition, false);
        else if (notify) toast('定位失败，请检查定位权限');
      }
    });
  },
  onHide() {
    if (this.running) {
      this.wasRunning = true;
      this.stopRun();
      this.setData({ tracking: false, statusText: '已暂停' });
    }
  },
  onShow() {
    if (this.wasRunning && !this.summary && !this.running) this.startRun();
    if (!this.data.testMode) this.loadNearbyCells();
  },
  onUnload() {
    this.modeVersion++;
    this.stopRun();
  },
  refreshColor() {
    const profile = store.getProfile(this.data.testMode);
    const color = colors.getColor(profile.colorIndex || 0);
    const theme = colors.themeOf(color.hex);
    this.myColor = color.hex;
    this.setData({ myColor: color.hex, myColorName: color.name, theme });
    this.syncTabStyles();
    this.refreshRanks();
  },
  syncTabStyles() {
    const main = colors.themeOf(this.myColor).main;
    const tab = this.data.tab;
    this.setData({
      tabRunStyle: tab === 'run' ? 'color:' + main : '',
      tabCityStyle: tab === 'city' ? 'color:' + main : '',
      tabFriendStyle: tab === 'friend' ? 'color:' + main : '',
      tabCardStyle: tab === 'card' ? 'color:' + main : ''
    });
  },
  switchTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab });
    this.syncTabStyles();
    this.refreshRanks();
    if (!this.data.testMode && this.data.tab === 'city') this.loadCityRanks();
  },
  refreshRanks() {
    const profile = store.getProfile(this.data.testMode);
    const theme = colors.themeOf(this.myColor);
    if (!this.data.testMode) {
      this.setData({ cityRanks: colors.cityRankRows(this.serverRanks, this.playerId, theme), friendRanks: [] });
      return;
    }
    const ranks = mock.buildRanks(this.cells, profile.colorIndex || 0);
    const decorate = list => (list || []).map(item => Object.assign({}, item, {
      rowStyle: item.id === 'me' ? 'background:' + theme.soft : '',
      noStyle: item.id === 'me' ? 'color:' + theme.main : ''
    }));
    this.setData({ cityRanks: decorate(ranks.city), friendRanks: decorate(ranks.friend) });
  },
  async loadCityRanks() {
    if (this.data.testMode || this.rankLoading) return;
    const version = this.modeVersion;
    this.rankLoading = true;
    this.setData({ rankStatus: '正在加载城市榜' });
    try {
      const { playerId, result } = await api.leaderboard();
      if (version !== this.modeVersion) return;
      this.applyPlayer(playerId);
      this.serverRanks = result;
      this.refreshRanks();
      this.setData({ rankStatus: result.length ? '' : '暂无城市战绩' });
      this.buildRender();
    } catch (err) {
      if (version === this.modeVersion) this.setData({ rankStatus: err.message });
    } finally {
      if (version === this.modeVersion) this.rankLoading = false;
    }
  },
  applyPlayer(playerId) {
    if (this.playerId === playerId) return;
    this.playerId = playerId;
    this.serverCells = {};
    this.serverRanks = [];
  },
  async loadNearbyCells(force = false) {
    if (this.data.testMode || !grid.inCity(this.center)) return;
    const position = this.center;
    const range = grid.visibleRange(position, this.scale);
    const radius = Math.min(24, range.radius + 2);
    const previous = this.lastCellsRequest;
    if (!force && previous && previous.radius === radius && (
      (Math.abs(previous.row - range.centerRow) <= 2 && Math.abs(previous.col - range.centerCol) <= 2 &&
        !previous.failed && Date.now() - previous.at < 30000) ||
      (previous.failed && Date.now() - previous.at < 15000)
    )) return;
    const query = { row: range.centerRow, col: range.centerCol, radius, at: Date.now() };
    this.lastCellsRequest = query;
    const version = this.modeVersion;
    try {
      const { playerId, result } = await api.nearbyCells(position, radius);
      if (version !== this.modeVersion || this.lastCellsRequest !== query) return;
      this.applyPlayer(playerId);
      const cells = {};
      for (const cell of result) {
        cells[grid.cellKey(cell.row, cell.col)] = cell.playerId === playerId ? 'me' : String(cell.playerId);
      }
      this.serverCells = cells;
      this.setData({ mapStatus: '' });
      this.buildRender();
    } catch (err) {
      if (version !== this.modeVersion || this.lastCellsRequest !== query) return;
      query.failed = true;
      this.setData({ mapStatus: err.message });
    }
  },
  buildRender() {
    const profile = store.getProfile(this.data.testMode);
    const cells = this.data.testMode ? this.cells : Object.assign({}, this.serverCells, this.cells);
    const rivals = this.data.testMode ? mock.RIVALS : Array.from(new Set(Object.values(this.serverCells)))
      .filter(id => id !== 'me').map(id => ({ id, color: colors.runnerColor(Number(id)) }));
    const colorMap = colors.buildColorMap(profile.colorIndex || 0, rivals);
    const built = grid.buildPolygons(cells, this.center, this.scale, colorMap);
    const lines = grid.buildGridLines(built.range);
    const polylines = this.trail.length > 1
      ? lines.concat([{ points: this.trail, color: this.myColor, width: 5 }])
      : lines;
    const position = this.runPosition || (this.data.testMode ? loc.MOCK_START : null);
    this.setData({
      latitude: this.center.latitude,
      longitude: this.center.longitude,
      scale: this.scale,
      polygons: built.polygons,
      polylines,
      myArea: this.data.testMode ? store.countCells(cells, 'me') * 10000 : this.confirmedArea(),
      gainArea: this.newCells * 10000,
      nearbyRate: position && (this.data.testMode || grid.inCity(position)) ? calcNearbyRate(cells, position) : null
    });
    if (this.data.testMode) this.refreshRanks();
    if (!this.data.showNativeMap) this.buildViewCells(built.polygons);
  },
  confirmedArea() {
    const rank = this.serverRanks.find(entry => entry.playerId === this.playerId);
    if (rank) return rank.area;
    const latest = this.playerId && store.getRuns(false).find(run => run.playerId === this.playerId);
    return latest ? latest.area : null;
  },
  // 示意图沿用当前定位和地盘，横纵使用同一比例。
  buildViewCells(polygons) {
    const spanM = 1000 * Math.pow(2, 16 - this.scale); // 视野横向宽度（米）
    const vwPerMeter = 100 / spanM; // 100vw 对应 spanM 米
    const cellVw = 100 * vwPerMeter; // 100m 格边长（vw）
    const viewCells = polygons.map((p, i) => {
      const tl = p.points[0], br = p.points[2];
      const dxVw = (tl.longitude - this.center.longitude) * grid.M_PER_DEG_LNG * vwPerMeter;
      const dyVw = -(tl.latitude - this.center.latitude) * grid.M_PER_DEG_LAT * vwPerMeter;
      return {
        key: i,
        left: calcCenter(dxVw),
        top: calcCenter(dyVw),
        width: ((br.longitude - tl.longitude) * grid.M_PER_DEG_LNG * vwPerMeter).toFixed(2) + 'vw',
        height: ((tl.latitude - br.latitude) * grid.M_PER_DEG_LAT * vwPerMeter).toFixed(2) + 'vw',
        bg: hexToRgba(p.fillColor.slice(0, 7), 0.45),
        border: hexToRgba(p.strokeColor.slice(0, 7), 0.9)
      };
    });
    this.setData({
      viewCells,
      gridBgStyle: 'background-size:' + cellVw.toFixed(2) + 'vw ' + cellVw.toFixed(2) + 'vw'
    });
  },
  toggleRun() {
    if (this.uploading || this.openingResult) return;
    if (this.summary || this.pendingRun || this.running) this.endRun();
    else this.startRun();
  },
  stopRun() {
    this.running = false;
    if (this.stopTracking) this.stopTracking();
    this.stopTracking = null;
    this.lastPoint = null;
    this.lastPointAt = null;
  },
  startRun() {
    if (this.running || this.summary || this.pendingRun) return;
    this.running = true;
    this.wasRunning = true;
    this.setData({
      tracking: true,
      runBtnText: '结算',
      statusText: this.data.testMode ? '模拟定位采点中' : '等待微信定位'
    });
    // 已有当前位置时先占下脚下这格，不等首个定位回调
    if (this.data.testMode && this.runPosition && this.claimHere(this.runPosition)) {
      this.newCells++;
      this.buildRender();
    }
    const stopTracking = loc.startTracking(pt => this.onPoint(pt), err => {
      this.stopRun();
      this.wasRunning = false;
      this.setData({ tracking: false, runBtnText: this.data.canFinish ? '继续跑步' : '开始跑步', statusText: '定位失败' });
      toast('无法定位，请检查定位权限后重试');
      console.error('location error', err);
    }, this.mockRoute);
    if (this.running) this.stopTracking = stopTracking;
  },
  claimHere(pt) {
    const rc = grid.cellOf(pt.latitude, pt.longitude);
    if (!this.data.testMode && this.serverCells[grid.cellKey(rc.row, rc.col)] === 'me') return false;
    return store.claimCell(this.cells, rc.row, rc.col, 'me');
  },
  onPoint(pt) {
    if (!this.running) return;
    const now = Date.now();
    const testMode = this.data.testMode;
    const previous = this.lastPoint;
    const delta = now - this.lastPointAt;
    const distance = previous ? grid.distanceMeters(previous, pt) : 0;
    let segmentStart = !previous;
    if (!testMode) {
      if (!grid.inCity(pt)) {
        this.stopRun();
        this.wasRunning = false;
        this.setData({ tracking: false, runBtnText: '开始跑步', statusText: '线上占地目前仅支持北京' });
        toast('当前位置超出北京服务范围');
        return;
      }
      const last = this.runPoints[this.runPoints.length - 1];
      if (last && now <= last.timestampMs) return;
      if (previous && delta > MAX_SAMPLE_GAP_MS) segmentStart = true;
      if (!segmentStart && distance > 12 * delta / 1000) return;
      if (!segmentStart && this.elapsed + delta / 1000 > MAX_RUN_SECONDS) {
        this.endRun();
        return;
      }
      this.runPoints.push({ latitude: pt.latitude, longitude: pt.longitude, timestampMs: now, segmentStart });
      if (!segmentStart && distance > 0.5 && this.claimHere(pt)) this.newCells++;
    } else if (this.claimHere(pt)) {
      this.newCells++;
    }
    if (!segmentStart) {
      this.elapsed += testMode ? 3 : delta / 1000;
      if (distance > 0.5) this.distance += distance;
    }
    this.lastPoint = pt;
    this.lastPointAt = now;
    this.trail.push({ latitude: pt.latitude, longitude: pt.longitude });
    if (this.trail.length > 400) this.trail.shift();
    this.runPosition = { latitude: pt.latitude, longitude: pt.longitude };
    this.center = this.runPosition;
    this.setData({
      positionKnown: true,
      mapMoved: false,
      canFinish: this.distance >= 1,
      statusText: this.data.testMode ? '模拟定位采点中' : '前台定位采点中',
      distance: Math.round(this.distance),
      pace: this.distance > 5 ? formatPace(this.elapsed / (this.distance / 1000)) : '--'
    });
    this.buildRender();
    if (!testMode) {
      this.loadNearbyCells();
      if (this.runPoints.length >= MAX_RUN_POINTS || this.elapsed >= MAX_RUN_SECONDS) this.endRun();
    }
  },
  onRegionChange(e) {
    if (e.type === 'end' && e.causedBy !== 'update' && e.detail && e.detail.centerLocation) {
      this.center = e.detail.centerLocation;
      this.scale = e.detail.scale || this.scale;
      this.setData({ mapMoved: !!this.runPosition && grid.distanceMeters(this.runPosition, this.center) > 5 });
      this.buildRender();
      this.loadNearbyCells();
    }
  },
  onMapError() {
    if (!this.data.showNativeMap) return;
    this.center = this.runPosition || this.center;
    this.setData({ showNativeMap: false, mapMoved: false });
    this.buildRender();
    if (!this.data.testMode) toast('底图加载失败，已切换到网格视图');
  },
  changeColor() {
    const profile = store.getProfile(this.data.testMode);
    const next = ((profile.colorIndex || 0) + 1) % colors.PALETTE.length;
    store.saveProfile({ colorIndex: next }, this.data.testMode);
    this.refreshColor();
    this.buildRender();
    toast('已换为' + colors.getColor(next).name);
  },
  rivalGrab() {
    if (!this.data.testMode || this.summary) return;
    const res = mock.grabNearby(this.cells, this.center, 2);
    this.buildRender();
    toast(res.who.name + '抢了 ' + res.changed + ' 格');
  },
  endRun() {
    if (this.openingResult || this.uploading) return;
    if (this.summary) {
      this.openResult();
      return;
    }
    this.wasRunning = false;
    this.stopRun();
    if (this.data.testMode) {
      this.saveTestRun();
      this.openResult();
      return;
    }
    if (!this.pendingRun && this.distance < 1) {
      this.setData({ tracking: false, runBtnText: '开始跑步', statusText: '至少移动 1 米后才能结算' });
      return;
    }
    this.uploadRun();
  },
  async uploadRun() {
    if (!this.pendingRun) {
      this.pendingRun = {
        run: {
          runId: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2),
          city: grid.CITY,
          points: this.runPoints.slice()
        }
      };
    }
    const pending = this.pendingRun;
    const version = this.modeVersion;
    this.uploading = true;
    this.setData({ tracking: false, canFinish: false, runBtnText: '正在上传', statusText: '正在同步跑步战绩', canDiscardRun: false });
    try {
      store.savePendingRun(pending);
      const { playerId, result } = await api.submitRun(pending.run, id => {
        if (pending.playerId && pending.playerId !== id) throw new Error('请切回提交该战绩时使用的微信账号');
        if (version !== this.modeVersion) throw new Error('跑步页面已关闭');
        if (!pending.playerId) {
          pending.playerId = id;
          store.savePendingRun(pending);
        }
      });
      const summary = Object.assign({}, result, {
        playerId, testMode: false, cityName: '北京市', color: this.myColor,
        time: formatTime(new Date(result.settledAtMs))
      });
      store.saveSyncedRun(summary);
      store.clearPendingRun(pending.run.runId);
      if (version !== this.modeVersion) return;
      this.pendingRun = null;
      this.summary = summary;
      this.setData({ statusText: '已结算', runBtnText: '查看结果' });
      app.globalData.lastRun = summary;
      this.openResult();
    } catch (err) {
      if (version !== this.modeVersion) return;
      this.setData({ statusText: err.message || '战绩待上传', runBtnText: '重试上传', canDiscardRun: true });
    } finally {
      this.uploading = false;
    }
  },
  discardPendingRun() {
    if (!this.pendingRun || this.uploading || this.data.testMode) return;
    const pending = this.pendingRun;
    wx.showModal({
      title: '清除待上传战绩',
      content: '清除后将无法再次上传这条本地战绩。',
      success: ({ confirm }) => {
        if (!confirm || this.pendingRun !== pending || this.uploading) return;
        try {
          store.clearPendingRun(pending.run.runId);
          this.initRun(false);
        } catch (err) {
          toast('清除失败，请重试');
        }
      }
    });
  },
  openResult() {
    this.openingResult = true;
    wx.redirectTo({
      url: '/pages/result/result' + (this.data.testMode ? '?mode=test' : ''),
      fail: () => {
        this.openingResult = false;
        toast('结算已保存，请重试打开结果');
      }
    });
  },
  saveTestRun() {
    store.saveCells(this.cells, true);
    const totalCells = store.countCells(this.cells, 'me');
    const nearbyRate = calcNearbyRate(this.cells, this.runPosition || loc.MOCK_START);
    const summary = {
      testMode: true,
      distance: Math.round(this.distance),
      newCells: this.newCells,
      totalCells,
      area: totalCells * 10000,
      nearbyRate,
      cityName: '北京市',
      color: this.myColor,
      time: formatTime(new Date())
    };
    this.summary = summary;
    this.setData({ tracking: false, canFinish: false, statusText: '已结算', runBtnText: '查看结果' });
    const profile = store.getProfile(true);
    store.saveProfile({
      bestCells: Math.max(profile.bestCells || 0, totalCells),
      totalDistance: (profile.totalDistance || 0) + summary.distance
    }, true);
    store.pushRun(summary, true);
    app.globalData.lastRun = summary;
  },
  onShareAppMessage() {
    if (this.data.testMode) return { title: '城格跑', path: '/pages/run/run' };
    const area = this.confirmedArea();
    if (!area) return { title: '城格跑', path: '/pages/run/run' };
    return {
      title: '我跑出了 ' + area.toLocaleString('zh-CN') + ' m² 地盘，来挑战我',
      path: '/pages/run/run?scene=challenge&score=' + area / 10000
    };
  }
});

// 微信真机/开发者工具提供原生 <map>；WorkBuddy 网页预览容器不提供，改用网格视图兜底
function supportsNativeMap() {
  return typeof wx.createSelectorQuery === 'function';
}
function calcCenter(offsetVw) {
  return 'calc(50% ' + (offsetVw >= 0 ? '+ ' : '- ') + Math.abs(offsetVw).toFixed(2) + 'vw)';
}
function hexToRgba(hex, a) {
  const v = parseInt(hex.slice(1), 16);
  return 'rgba(' + ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255) + ',' + a + ')';
}
function toast(title) {
  if (typeof wx.showToast === 'function') wx.showToast({ title, icon: 'none' });
}
function formatPace(secondsPerKm) {
  const totalSeconds = Math.round(secondsPerKm);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return m + "'" + (s < 10 ? '0' : '') + s + '"';
}
function calcNearbyRate(cells, center) {
  const c = grid.cellOf(center.latitude, center.longitude);
  const radius = 5; // 周边约 1km×1km
  let mine = 0;
  for (let r = c.row - radius; r <= c.row + radius; r++) {
    for (let col = c.col - radius; col <= c.col + radius; col++) {
      if (cells[grid.cellKey(r, col)] === 'me') mine++;
    }
  }
  return Math.round(mine * 1000 / ((radius * 2 + 1) ** 2)) / 10;
}
function formatTime(d) {
  const p = n => (n < 10 ? '0' : '') + n;
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
