const config = require('../../utils/config.js');

Page({
  data: {
    webUrl: ''
  },
  onLoad() {
    this.setData({ webUrl: config.API_BASE_URL + '/tutorial/city-grid-run.html' });
  }
});
