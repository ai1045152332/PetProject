const app = getApp();
const grid = require('../../utils/grid.js');
const colors = require('../../utils/colors.js');
const loc = require('../../utils/loc.js');
const store = require('../../utils/store.js');
const mock = require('../../utils/mock.js');
const config = require('../../utils/config.js');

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
    runBtnText: '开始跑步',
    statusText: '准备出发',
    myColor: '#3B82F6',
    myColorName: '天空蓝',
    challengeArea: 0,
    mapSubkey: '',
    showNativeMap: true,
    viewCells: [],
    gridBgStyle: '',
    tab: 'run',
    cityRanks: [],
    friendRanks: []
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
    this.cells = store.getCells(testMode);
    if (testMode && Object.keys(this.cells).length === 0) mock.seedNearby(this.cells, loc.MOCK_START);
    this.trail = [];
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
      testMode, positionKnown: testMode, mapMoved: false, canFinish: false,
      showNativeMap: !testMode || !!this.data.mapSubkey,
      distance: 0, pace: '--', runBtnText: '开始跑步', statusText: '准备出发'
    });
    this.refreshColor();
    this.buildRender();
    if (testMode) this.startRun();
  },
  toggleTestMode() {
    if (this.summary) return;
    if (!this.data.testMode && this.distance > 0) {
      toast('请先结束并结算当前跑步');
      return;
    }
    this.stopRun();
    this.initRun(!this.data.testMode);
    if (this.data.testMode && typeof wx.hideShareMenu === 'function') wx.hideShareMenu();
    if (!this.data.testMode && typeof wx.showShareMenu === 'function') wx.showShareMenu();
  },
  onHide() {
    if (this.running) this.pauseRun();
  },
  onUnload() {
    this.stopRun();
  },
  refreshColor() {
    const profile = store.getProfile(this.data.testMode);
    const color = colors.getColor(profile.colorIndex || 0);
    this.myColor = color.hex;
    this.setData({ myColor: color.hex, myColorName: color.name });
  },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ tab });
    this.refreshRanks();
  },
  refreshRanks() {
    const profile = store.getProfile(this.data.testMode);
    const ranks = this.data.testMode ? mock.buildRanks(this.cells, profile.colorIndex || 0) : { city: [], friend: [] };
    this.setData({ cityRanks: ranks.city, friendRanks: ranks.friend });
  },
  buildRender() {
    const profile = store.getProfile(this.data.testMode);
    const colorMap = colors.buildColorMap(profile.colorIndex || 0, this.data.testMode ? mock.RIVALS : []);
    const built = grid.buildPolygons(this.cells, this.center, this.scale, colorMap);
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
      myArea: store.countCells(this.cells, 'me') * 10000,
      gainArea: this.newCells * 10000,
      nearbyRate: position ? calcNearbyRate(this.cells, position) : null
    });
    this.refreshRanks();
    if (!this.data.showNativeMap) this.buildViewCells(built.polygons);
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
    if (this.running) this.pauseRun();
    else this.startRun();
  },
  stopRun() {
    this.running = false;
    if (this.stopTracking) this.stopTracking();
    this.stopTracking = null;
    this.lastPoint = null;
    this.lastPointAt = null;
  },
  pauseRun() {
    this.stopRun();
    this.setData({
      runBtnText: '继续跑步',
      statusText: '已暂停'
    });
  },
  startRun() {
    if (this.running || this.summary) return;
    this.running = true;
    this.setData({
      runBtnText: '暂停跑步',
      statusText: this.data.testMode ? '模拟定位采点中' : '等待微信定位'
    });
    const stopTracking = loc.startTracking(pt => this.onPoint(pt), err => {
      this.stopRun();
      this.setData({ runBtnText: this.distance > 0 ? '继续跑步' : '开始跑步', statusText: '定位失败' });
      toast('无法定位，请检查定位权限后重试');
      console.error('location error', err);
    }, this.mockRoute);
    if (this.running) this.stopTracking = stopTracking;
  },
  onPoint(pt) {
    if (!this.running) return;
    const now = Date.now();
    if (this.lastPoint) {
      const d = grid.distanceMeters(this.lastPoint, pt);
      this.elapsed += this.data.testMode ? 3 : (now - this.lastPointAt) / 1000;
      if (d > 0.5) {
        this.distance += d;
        const rc = grid.cellOf(pt.latitude, pt.longitude);
        if (store.claimCell(this.cells, rc.row, rc.col, 'me')) this.newCells++;
      }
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
      canFinish: this.distance > 0,
      statusText: this.data.testMode ? '模拟定位采点中' : '前台定位采点中',
      distance: Math.round(this.distance),
      pace: this.distance > 5 ? formatPace(this.elapsed / (this.distance / 1000)) : '--'
    });
    this.buildRender();
  },
  onRegionChange(e) {
    if (e.type === 'end' && e.causedBy !== 'update' && e.detail && e.detail.centerLocation) {
      this.center = e.detail.centerLocation;
      this.scale = e.detail.scale || this.scale;
      this.setData({ mapMoved: !!this.runPosition && grid.distanceMeters(this.runPosition, this.center) > 5 });
      this.buildRender();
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
    if (this.distance <= 0 || this.openingResult) return;
    if (!this.summary) this.saveRun();
    this.openingResult = true;
    wx.redirectTo({
      url: '/pages/result/result' + (this.data.testMode ? '?mode=test' : ''),
      fail: () => {
        this.openingResult = false;
        toast('结算已保存，请重试打开结果');
      }
    });
  },
  saveRun() {
    this.stopRun();
    const testMode = this.data.testMode;
    store.saveCells(this.cells, testMode);
    const totalCells = store.countCells(this.cells, 'me');
    const nearbyRate = calcNearbyRate(this.cells, this.runPosition);
    const summary = {
      testMode,
      distance: Math.round(this.distance),
      newCells: this.newCells,
      totalCells,
      area: totalCells * 10000,
      nearbyRate,
      cityName: testMode ? '北京市' : '',
      color: this.myColor,
      time: formatTime(new Date())
    };
    this.summary = summary;
    this.setData({ statusText: '已结算', runBtnText: '已结束' });
    const profile = store.getProfile(testMode);
    store.saveProfile({
      bestCells: Math.max(profile.bestCells || 0, totalCells),
      totalDistance: (profile.totalDistance || 0) + summary.distance
    }, testMode);
    store.pushRun(summary, testMode);
    if (!testMode) store.reportRunToCloud(summary, this.newCells).catch(() => {});
    app.globalData.lastRun = summary;
  },
  onShareAppMessage() {
    if (this.data.testMode) return { title: '城格跑', path: '/pages/run/run' };
    return {
      title: '我跑出了 ' + (store.countCells(this.cells, 'me') * 10000).toLocaleString('zh-CN') + ' m² 地盘，来挑战我',
      path: '/pages/run/run?scene=challenge&score=' + store.countCells(this.cells, 'me')
    };
  }
});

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
