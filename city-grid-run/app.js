const store = require('./utils/store.js');
const colors = require('./utils/colors.js');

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
  }
});
