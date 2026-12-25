const store = require('../../utils/store.js');
const colors = require('../../utils/colors.js');

Page({
  data: {
    cityName: '北京市',
    myColor: '#3B82F6',
    myColorName: '天空蓝',
    theme: colors.themeOf('#3B82F6'),
    myArea: 0,
    bestArea: 0,
    totalDistance: 0,
    locState: '模拟定位',
    challengeArea: 0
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
      theme: colors.themeOf(color.hex),
      myArea: myCells * 10000,
      bestArea: (profile.bestCells || 0) * 10000,
      totalDistance: profile.totalDistance || 0
    });
  },
  goRun() { wx.navigateTo({ url: '/pages/run/run' }); },
  goCityRank() { wx.navigateTo({ url: '/pages/rank/rank?tab=city' }); },
  goFriendRank() { wx.navigateTo({ url: '/pages/rank/rank?tab=friend' }); },
  changeColor() {
    const profile = store.getProfile();
    const next = ((profile.colorIndex || 0) + 1) % colors.PALETTE.length;
    store.saveProfile({ colorIndex: next });
    this.refresh();
    if (typeof wx.showToast === 'function') wx.showToast({ title: '已换为' + colors.getColor(next).name, icon: 'none' });
  },
  onShareAppMessage() {
    const myCells = store.countCells(store.getCells(), 'me');
    return {
      title: '我在北京市跑出了 ' + (myCells * 10000).toLocaleString('zh-CN') + ' m² 地盘，来挑战我',
      path: '/pages/run/run?scene=challenge&city=beijing&score=' + myCells
    };
  }
});
