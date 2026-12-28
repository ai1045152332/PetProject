const config = require('./config.js');

function fetchRunWeather(point) {
  return new Promise(resolve => {
    wx.request({
      url: config.API_BASE_URL + '/api/weather',
      data: { lat: point.latitude, lon: point.longitude },
      timeout: 3000,
      success: ({ statusCode, data }) => resolve(statusCode === 200 && data && data.code === 0 ? data.data : null),
      fail: () => resolve(null)
    });
  });
}

class ElevationGain {
  constructor() {
    this.ascent = 0;
    this.hasPair = false;
  }

  add(point) {
    if (point.segmentStart || !Number.isFinite(point.altitude)) this.anchor = undefined;
    if (!Number.isFinite(point.altitude)) return;
    if (this.anchor === undefined) {
      this.anchor = point.altitude;
      return;
    }
    this.hasPair = true;
    const change = point.altitude - this.anchor;
    // Ignore small altitude oscillations around the current anchor.
    if (Math.abs(change) < 3) return;
    this.ascent += Math.max(0, change);
    this.anchor = point.altitude;
  }

  get meters() {
    return this.hasPair ? Math.round(this.ascent) : null;
  }
}

function elevationGain(points) {
  const gain = new ElevationGain();
  for (const point of points) gain.add(point);
  return gain.meters;
}

function estimatedCalories(distance) {
  return Math.round(distance * 60 / 1000);
}

module.exports = { fetchRunWeather, ElevationGain, elevationGain, estimatedCalories };
