const store = require('../../utils/store.js');
const mock = require('../../utils/mock.js');
const colors = require('../../utils/colors.js');
const api = require('../../utils/api.js');

Page({
  data: {
    testMode: false, tab: 'city', list: [], status: '',
    theme: colors.themeOf('#3B82F6'), tabCityStyle: '', tabFriendStyle: ''
  },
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
  async refresh() {
    const version = this.version = (this.version || 0) + 1;
    const profile = store.getProfile(this.data.testMode);
    const theme = colors.themeOf(colors.getColor(profile.colorIndex || 0).hex);
    this.setData({
      list: [], status: '', theme,
      tabCityStyle: this.data.tab === 'city' ? 'color:' + theme.main : '',
      tabFriendStyle: this.data.tab === 'friend' ? 'color:' + theme.main : ''
    });
    if (this.data.testMode) {
      const ranks = mock.buildRanks(store.getCells(true), profile.colorIndex || 0);
      const list = ranks[this.data.tab].map(item => Object.assign({}, item, {
        rowStyle: item.id === 'me' ? 'background:' + theme.soft : '',
        noStyle: item.id === 'me' ? 'color:' + theme.main : ''
      }));
      this.setData({ list });
      return;
    }
    if (this.data.tab === 'friend') {
      this.setData({ status: '真实好友榜尚未接入' });
      return;
    }
    this.setData({ status: '正在加载城市榜' });
    try {
      const { playerId, result } = await api.leaderboard();
      if (this.version !== version) return;
      this.setData({ list: colors.cityRankRows(result, playerId, theme), status: result.length ? '' : '暂无城市战绩' });
    } catch (err) {
      if (this.version === version) this.setData({ status: err.message });
    }
  },
  onUnload() { this.version++; },
  onShareAppMessage() {
    if (this.data.testMode) return { title: '城格跑', path: '/pages/run/run' };
    const me = this.data.list.find(item => item.id === 'me');
    if (!me) return { title: '城格跑', path: '/pages/run/run' };
    return {
      title: '我跑出了 ' + me.area.toLocaleString('zh-CN') + ' m² 地盘，来挑战我',
      path: '/pages/run/run?scene=challenge&score=' + me.cells
    };
  }
});
