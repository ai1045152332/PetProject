const store = require('../../utils/store.js');
const mock = require('../../utils/mock.js');
const colors = require('../../utils/colors.js');
const api = require('../../utils/api.js');
const grid = require('../../utils/grid.js');

Page({
  data: {
    testMode: false, tab: 'city', cityName: '北京市',
    rankBoard: { podium: [], rows: [] }, canLoadMoreFriends: false, status: ''
  },
  onLoad(options = {}) {
    const testMode = options.mode === 'test';
    this.friendRankLimit = mock.FRIEND_PAGE_SIZE;
    this.setData({ testMode, tab: options.tab === 'friend' ? 'friend' : 'city' });
  },
  onShow() {
    this.refresh();
  },
  switchTab(e) {
    if (e.currentTarget.dataset.tab === this.data.tab) return;
    this.setData({ tab: e.currentTarget.dataset.tab });
    this.refresh();
  },
  openSeasonHistory() {
    wx.navigateTo({ url: '/pages/season-history/season-history' });
  },
  async refresh() {
    const version = this.version = (this.version || 0) + 1;
    const profile = store.getProfile(this.data.testMode);
    const city = this.city = grid.getCity();
    this.setData({
      cityName: city.name, rankBoard: colors.rankSections([]), canLoadMoreFriends: false, status: ''
    });
    if (this.data.testMode) {
      this.refreshTestRanks(profile.colorIndex || 0);
      return;
    }
    const { tab } = this.data;
    const friend = tab === 'friend';
    const title = friend ? '好友榜' : '城市榜';
    const emptyStatus = friend ? '本赛季暂无好友战绩' : '本赛季暂无城市战绩';
    const myColor = colors.getColor(profile.colorIndex || 0).hex;
    this.setData({ status: '正在加载' + title });
    try {
      const { playerId, result } = await (friend ? api.friendLeaderboard(city.code) : api.leaderboard(city.code));
      if (this.version !== version || api.getSessionPlayerId() !== playerId) return;
      const limit = friend ? colors.FRIEND_RANK_LIMIT : colors.CITY_RANK_LIMIT;
      this.setData({
        rankBoard: colors.rankSections(colors.cityRankRows(result, playerId, myColor, limit)),
        status: result.length ? '' : emptyStatus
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
