const app = getApp();
const store = require('../../utils/store.js');
const colors = require('../../utils/colors.js');

Page({
  data: {
    testMode: false,
    summary: { time: '', newArea: 0, distance: 0, totalCells: 0, area: 0, nearbyRate: 0 },
    myColor: '#3B82F6',
    theme: colors.themeOf('#3B82F6')
  },
  onLoad(options) {
    const testMode = !!options && options.mode === 'test';
    const lastRun = app.globalData.lastRun;
    const raw = (lastRun && lastRun.testMode === testMode ? lastRun : store.getRuns(testMode)[0]) || {
      time: '', newCells: 0, distance: 0, totalCells: 0, area: 0, nearbyRate: 0
    };
    const summary = Object.assign({}, raw, { newArea: (raw.newCells || 0) * 10000 });
    const profile = store.getProfile(testMode);
    const myColor = raw.color || colors.getColor(profile.colorIndex || 0).hex;
    this.setData({
      testMode,
      summary,
      myColor,
      theme: colors.themeOf(myColor)
    });
    if (testMode && typeof wx.hideShareMenu === 'function') wx.hideShareMenu();
    if (!testMode && typeof wx.showShareMenu === 'function') wx.showShareMenu({ withShareTicket: true });
  },
  goRun() { wx.redirectTo({ url: '/pages/run/run' }); },
  goRank() { wx.navigateTo({ url: '/pages/rank/rank?tab=city' + (this.data.testMode ? '&mode=test' : '') }); },
  goHome() { wx.reLaunch({ url: '/pages/run/run' }); },
  onShareAppMessage() {
    if (this.data.testMode) return { title: '城格跑', path: '/pages/run/run' };
    const s = this.data.summary;
    return {
      title: '我跑出了 ' + s.area.toLocaleString('zh-CN') + ' m² 地盘，来挑战我',
      path: '/pages/run/run?scene=challenge&score=' + s.totalCells
    };
  }
});
