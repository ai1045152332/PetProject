const store = require('../../utils/store.js');
const mock = require('../../utils/mock.js');

Page({
  data: { testMode: false, tab: 'city', list: [] },
  onLoad(options = {}) {
    const testMode = options.mode === 'test';
    this.setData({ testMode, tab: options.tab === 'friend' ? 'friend' : 'city' });
    if (testMode && typeof wx.hideShareMenu === 'function') wx.hideShareMenu();
    this.refresh();
  },
  switchTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab });
    this.refresh();
  },
  refresh() {
    if (!this.data.testMode) return;
    const profile = store.getProfile(true);
    const ranks = mock.buildRanks(store.getCells(true), profile.colorIndex || 0);
    this.setData({ list: ranks[this.data.tab] || ranks.city });
  },
  onShareAppMessage() {
    if (this.data.testMode) return { title: '城格跑', path: '/pages/run/run' };
    const myCells = store.countCells(store.getCells(), 'me');
    return {
      title: '我跑出了 ' + (myCells * 10000).toLocaleString('zh-CN') + ' m² 地盘，来挑战我',
      path: '/pages/run/run?scene=challenge&score=' + myCells
    };
  }
});
