const store = require('./utils/store.js');
const colors = require('./utils/colors.js');
const grid = require('./utils/grid.js');

App({
  globalData: {
    city: 'beijing',
    cityName: '北京市',
    lastRun: null
  },
  onLaunch() {
    const profile = store.getProfile();
    if (!profile.colorIndex && profile.colorIndex !== 0) {
      store.saveProfile({ colorIndex: 0, city: 'beijing', cityName: '北京市' });
    }
  },
  getMyColor() {
    return colors.getColor(store.getProfile().colorIndex || 0);
  },
  shareCard(run) {
    if (!run) return;
    return this.shareTerritory(run.area, run.testMode, run);
  },
  shareTerritory(area, testMode, run) {
    const territory = area == null && run ? run.area : area;
    if (!(territory > 0) && !run) return;
    const home = '/pages/run/run';
    const cells = grid.areaToCells(territory);
    const path = !testMode && cells > 0 && cells < 1000000
      ? home + '?scene=challenge&score=' + cells
      : home;
    return { title: '我占领了 ' + cells + ' 个格子 · 格子地盘', path };
  }
});
