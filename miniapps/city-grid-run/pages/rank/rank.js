const store = require('../../utils/store.js');
const mock = require('../../utils/mock.js');
const colors = require('../../utils/colors.js');
const api = require('../../utils/api.js');
const grid = require('../../utils/grid.js');

Page({
  data: {
    testMode: false, tab: 'city', rankBoard: { podium: [], rows: [] }, canLoadMoreFriends: false, status: ''
  },
  onLoad(options = {}) {
    const testMode = options.mode === 'test';
    this.friendRankLimit = mock.FRIEND_PAGE_SIZE;
    this.setData({ testMode, tab: options.tab === 'friend' ? 'friend' : 'city' });
    this.refresh();
  },
  switchTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab });
    this.refresh();
  },
  async refresh() {
    const version = this.version = (this.version || 0) + 1;
    const profile = store.getProfile(this.data.testMode);
    this.setData({ rankBoard: colors.rankSections([]), canLoadMoreFriends: false, status: '' });
    if (this.data.testMode) {
      this.refreshTestRanks(profile.colorIndex || 0);
      return;
    }
    if (this.data.tab === 'friend') {
      this.setData({ status: '微信小程序无法读取微信好友关系。' });
      return;
    }
    this.setData({ status: '正在加载城市榜' });
    try {
      const { playerId, result } = await api.leaderboard();
      if (this.version !== version) return;
      const myColor = colors.getColor(profile.colorIndex || 0).hex;
      this.setData({
        rankBoard: colors.rankSections(colors.cityRankRows(result, playerId, myColor)),
        status: result.length ? '' : '暂无城市战绩'
      });
    } catch (err) {
      if (this.version === version) this.setData({ status: err.message });
    }
  },
  refreshTestRanks(colorIndex) {
    const { tab } = this.data;
    const ranks = mock.buildRanks(store.getCells(true), colorIndex, this.friendRankLimit);
    const entries = ranks[tab].map(item => Object.assign({}, item, { areaText: grid.formatArea(item.area).text }));
    this.setData({ rankBoard: colors.rankSections(entries), canLoadMoreFriends: tab === 'friend' && ranks.hasMoreFriends });
  },
  loadMoreFriends() {
    if (!this.data.testMode || this.data.tab !== 'friend' || !this.data.canLoadMoreFriends) return;
    this.friendRankLimit += mock.FRIEND_PAGE_SIZE;
    this.refreshTestRanks(store.getProfile(true).colorIndex || 0);
  },
  onUnload() { this.version++; }
});
