const config = require('../../utils/config.js');

Page({
  data: {
    webUrl: ''
  },
  onLoad() {
    this.setData({ webUrl: config.API_BASE_URL + '/privacy/city-grid-run.html' });
  }
});
