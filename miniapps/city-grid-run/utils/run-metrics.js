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

function elevationGain(points) {
  let anchor;
  let ascent = 0;
  let hasPair = false;
  for (const point of points) {
    if (point.segmentStart || !Number.isFinite(point.altitude)) anchor = undefined;
    if (!Number.isFinite(point.altitude)) continue;
    if (anchor === undefined) {
      anchor = point.altitude;
      continue;
    }
    hasPair = true;
    const change = point.altitude - anchor;
    // Discard small altitude oscillations around the current anchor.
    if (Math.abs(change) < 3) continue;
    ascent += Math.max(0, change);
    anchor = point.altitude;
  }
  return hasPair ? Math.round(ascent) : null;
}

module.exports = { fetchRunWeather, elevationGain };
