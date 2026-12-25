const store = require('../../utils/store.js');
const colors = require('../../utils/colors.js');
const grid = require('../../utils/grid.js');

Page({
  data: {
    cityName: '北京市',
    myColor: '#3B82F6',
    myColorName: '天空蓝',
    myAreaDisplay: grid.formatArea(0),
    bestAreaText: '0 m²',
    totalDistance: 0,
    locState: '模拟定位',
    challengeAreaText: ''
  },
  onLoad(options = {}) {
    // 首屏直达地图页；本页仅作旧分享链接的兼容跳转
    const q = [];
    if (options.scene === 'challenge' && options.score) {
      q.push('scene=challenge', 'score=' + encodeURIComponent(options.score));
    }
    wx.redirectTo({ url: '/pages/run/run' + (q.length ? '?' + q.join('&') : '') });
  },
  onShow() { this.refresh(); },
  refresh() {
    const profile = store.getProfile();
    const color = colors.getColor(profile.colorIndex || 0);
    const cells = store.getCells();
    const myCells = store.countCells(cells, 'me');
    this.setData({
      cityName: profile.cityName || '北京市',
      myColor: color.hex,
      myColorName: color.name,
      myAreaDisplay: grid.formatArea(myCells * grid.CELL_AREA_M2),
      bestAreaText: grid.formatArea((profile.bestCells || 0) * grid.CELL_AREA_M2).text,
      totalDistance: profile.totalDistance || 0
    });
  },
  goRun() { wx.navigateTo({ url: '/pages/run/run' }); },
  goCityRank() { wx.navigateTo({ url: '/pages/rank/rank?tab=city' }); },
  goFriendRank() { wx.navigateTo({ url: '/pages/rank/rank?tab=friend' }); }
});
