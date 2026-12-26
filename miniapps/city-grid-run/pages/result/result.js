const app = getApp();
const store = require('../../utils/store.js');
const colors = require('../../utils/colors.js');
const grid = require('../../utils/grid.js');

Page({
  data: {
    testMode: false,
    canShareRun: false,
    fromHistory: false,
    summary: { time: '', occupiedCells: 0, newArea: grid.formatArea(0), distance: 0, distanceUnit: 'm', durationText: '—', paceText: '—', areaDisplay: grid.formatArea(0), nearbyRate: 0 },
    myColor: '#3B82F6'
  },
  onLoad(options) {
    const testMode = !!options && options.mode === 'test';
    const fromHistory = !!options && options.source === 'history';
    const profile = store.getProfile(testMode);
    const lastRun = app.globalData.lastRun;
    const match = !fromHistory && lastRun && lastRun.testMode === testMode && (testMode || lastRun.playerId === profile.playerId);
    this.run = match ? lastRun : store.latestRun(testMode, profile.playerId, grid.getCity().code);
    const raw = this.run || {
      time: '', newCells: 0, distance: 0, totalCells: 0, area: 0, nearbyRate: 0
    };
    const distance = raw.distance || 0;
    const seconds = raw.durationMs > 0 ? raw.durationMs / 1000 : 0;
    const movingSeconds = raw.movingDurationMs > 0 ? raw.movingDurationMs / 1000 : seconds;
    const summary = Object.assign({}, raw, {
      distance: distance >= 1000 ? (distance / 1000).toFixed(2) : distance,
      distanceUnit: distance >= 1000 ? 'km' : 'm',
      durationText: seconds ? clockText(seconds, true) : '—',
      paceText: movingSeconds && distance ? clockText(movingSeconds * 1000 / distance) : '—',
      occupiedCells: grid.areaToCells(raw.area),
      areaDisplay: grid.formatArea(raw.area || 0),
      newArea: grid.formatArea((raw.newCells || 0) * grid.CELL_AREA_M2)
    });
    const myColor = raw.color || colors.getColor(profile.colorIndex || 0).hex;
    this.setData({
      testMode,
      fromHistory,
      canShareRun: !!this.run,
      summary,
      myColor
    });
    if (this.data.canShareRun) {
      if (typeof wx.showShareMenu === 'function') wx.showShareMenu({ menus: ['shareAppMessage'] });
    } else if (typeof wx.hideShareMenu === 'function') {
      wx.hideShareMenu();
    }
  },
  goBack() {
    const goToMap = () => wx.reLaunch({ url: '/pages/run/run' });
    if (typeof wx.navigateBack === 'function') wx.navigateBack({ fail: goToMap });
    else goToMap();
  },
  onShareAppMessage() {
    if (this.data.canShareRun) return app.shareCard(this.run);
  }
});

function clockText(seconds, showHours = false) {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const hours = showHours ? Math.floor(minutes / 60) : 0;
  const time = String(hours ? minutes % 60 : minutes).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
  return hours ? hours + ':' + time : time;
}
