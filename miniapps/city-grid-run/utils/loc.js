// 优先尝试微信后台定位，不可用或失败时自动降级为前台定位；测试模式使用模拟路线。
const grid = require('./grid.js');
const MOCK_START = { latitude: 39.9920, longitude: 116.3920 }; // 北京奥森一带
const M_PER_DEG_LAT = 111320;
const M_PER_DEG_LNG = 111320 * Math.cos(39.9920 * Math.PI / 180);
const MOCK_PACE_SECONDS_PER_KM = 330;
const MOCK_TICK_MS = 300;
const MOCK_TIME_SCALE = 10;
const MOCK_STEP_METERS = MOCK_TICK_MS * MOCK_TIME_SCALE / MOCK_PACE_SECONDS_PER_KM;
const SAMPLE_INTERVAL_MS = 3000;
const FALLBACK_INTERVAL_MS = 5000;

// 模拟移动环线（米偏移 [东, 南]）
const ROUTE_OFFSETS = [
  [0, 0], [120, 40], [260, 60], [380, 20], [460, -90], [460, -230],
  [390, -340], [260, -390], [110, -380], [-30, -330], [-130, -230],
  [-150, -100], [-100, 20]
];
function buildRoute(origin) {
  return ROUTE_OFFSETS.map(o => ({
    latitude: origin.latitude - o[1] / M_PER_DEG_LAT,
    longitude: origin.longitude + o[0] / M_PER_DEG_LNG
  }));
}

const ROUTE = buildRoute(MOCK_START);

function createMockRoute(origin) {
  const start = origin || MOCK_START;
  return {
    index: 0,
    position: { latitude: start.latitude, longitude: start.longitude },
    route: buildRoute(start)
  };
}

function startTracking(onPoint, onError, mockRoute, onMode) {
  if (mockRoute) {
    const route = mockRoute.route || ROUTE;
    onPoint(mockRoute.position, 0);
    const timer = setInterval(() => {
      const cur = mockRoute.position;
      const target = route[(mockRoute.index + 1) % route.length];
      const distance = grid.distanceMeters(cur, target);
      if (distance <= MOCK_STEP_METERS) {
        mockRoute.position = target;
        mockRoute.index = (mockRoute.index + 1) % route.length;
      } else {
        const t = MOCK_STEP_METERS / distance;
        mockRoute.position = {
          latitude: cur.latitude + (target.latitude - cur.latitude) * t,
          longitude: cur.longitude + (target.longitude - cur.longitude) * t
        };
      }
      const traveled = grid.distanceMeters(cur, mockRoute.position);
      onPoint(mockRoute.position, traveled * MOCK_PACE_SECONDS_PER_KM / 1000);
    }, MOCK_TICK_MS);
    return () => clearInterval(timer);
  }

  let active = true;
  let listening = false;
  let lastSampleAt = null;
  let fallbackTimer;
  let locating = false;
  const canListenForErrors = typeof wx.onLocationChangeError === 'function' &&
    typeof wx.offLocationChangeError === 'function';
  // 静止时前台定位监听可能不回调，补采实时定位确认停留。
  const sampleIfQuiet = () => {
    if (!active || locating || Date.now() - lastSampleAt < FALLBACK_INTERVAL_MS) return;
    locating = true;
    const requestedAfter = lastSampleAt;
    wx.getLocation({
      type: 'gcj02',
      isHighAccuracy: true,
      success: res => { if (lastSampleAt === requestedAfter) handler(res); },
      complete: () => { locating = false; }
    });
  };
  const handler = res => {
    if (!active || !Number.isFinite(res.latitude) || !Number.isFinite(res.longitude)) return;
    const now = Date.now();
    if (lastSampleAt !== null && now - lastSampleAt < SAMPLE_INTERVAL_MS) return;
    // 同格静止点也用于确认停留，定位质量和里程由轨迹规则分别处理。
    lastSampleAt = now;
    onPoint(res);
  };
  const stop = () => {
    if (!active) return;
    active = false;
    clearInterval(fallbackTimer);
    if (listening) {
      wx.offLocationChange(handler);
      if (canListenForErrors) wx.offLocationChangeError(fail);
      wx.stopLocationUpdate();
    }
  };
  const fail = err => {
    if (!active) return;
    stop();
    onError(err);
  };
  if (typeof wx.getLocation !== 'function' || typeof wx.startLocationUpdate !== 'function' ||
      typeof wx.onLocationChange !== 'function' || typeof wx.offLocationChange !== 'function' ||
      typeof wx.stopLocationUpdate !== 'function') {
    fail({ errMsg: '当前微信版本不支持前台定位' });
    return stop;
  }
  wx.getLocation({
    type: 'gcj02',
    isHighAccuracy: true,
    success: res => {
      if (!active) return;
      listening = true;
      wx.onLocationChange(handler);
      if (canListenForErrors) wx.onLocationChangeError(fail);
      const started = background => {
        if (!active) return;
        if (typeof onMode === 'function') onMode(background);
        if (lastSampleAt === null) handler(res);
        if (active) fallbackTimer = setInterval(sampleIfQuiet, 1000);
      };
      const startForeground = () => {
        if (!active) return;
        wx.startLocationUpdate({
          type: 'gcj02',
          success: () => started(false),
          fail
        });
      };
      if (typeof wx.startLocationUpdateBackground === 'function') {
        try {
          wx.startLocationUpdateBackground({
            type: 'gcj02',
            success: () => started(true),
            fail: startForeground
          });
        } catch (err) {
          startForeground();
        }
      } else {
        startForeground();
      }
    },
    fail
  });
  return stop;
}

module.exports = { MOCK_START, createMockRoute, startTracking };
