// 默认使用微信前台定位，测试模式显式传入模拟路线状态。
const grid = require('./grid.js');

const MOCK_START = { latitude: 39.9920, longitude: 116.3920 }; // 北京奥森一带
const M_PER_DEG_LAT = 111320;
const M_PER_DEG_LNG = 111320 * Math.cos(39.9920 * Math.PI / 180);

// 模拟跑动环线（米偏移 [东, 南]）
const ROUTE_OFFSETS = [
  [0, 0], [120, 40], [260, 60], [380, 20], [460, -90], [460, -230],
  [390, -340], [260, -390], [110, -380], [-30, -330], [-130, -230],
  [-150, -100], [-100, 20]
];
const ROUTE = ROUTE_OFFSETS.map(o => ({
  latitude: MOCK_START.latitude - o[1] / M_PER_DEG_LAT,
  longitude: MOCK_START.longitude + o[0] / M_PER_DEG_LNG
}));

function startTracking(onPoint, onError, mockRoute) {
  if (mockRoute) {
    const emitPoint = () => onPoint(mockRoute.position);
    emitPoint();
    const timer = setInterval(() => {
      const cur = mockRoute.position;
      const target = ROUTE[(mockRoute.index + 1) % ROUTE.length];
      const dy = (target.latitude - cur.latitude) * M_PER_DEG_LAT;
      const dx = (target.longitude - cur.longitude) * M_PER_DEG_LNG;
      const d = Math.sqrt(dx * dx + dy * dy);
      const stepM = 26; // 演示加速，约 10 倍速
      if (d <= stepM) {
        mockRoute.position = target;
        mockRoute.index = (mockRoute.index + 1) % ROUTE.length;
      } else {
        const t = stepM / d;
        mockRoute.position = {
          latitude: cur.latitude + (target.latitude - cur.latitude) * t,
          longitude: cur.longitude + (target.longitude - cur.longitude) * t
        };
      }
      emitPoint();
    }, 300);
    return () => clearInterval(timer);
  }

  let active = true;
  let listening = false;
  let last = null;
  const canListenForErrors = typeof wx.onLocationChangeError === 'function' &&
    typeof wx.offLocationChangeError === 'function';
  const handler = res => {
    if (!active || !Number.isFinite(res.latitude) || !Number.isFinite(res.longitude)) return;
    if (last && res.accuracy > 120) return; // 首个点不过滤，后续精度过滤阈值需真机实测
    if (res.speed > 12) return;
    if (last && grid.distanceMeters(res, last) < 5) return; // 去重抖动点
    last = res;
    onPoint(res);
  };
  const stop = () => {
    if (!active) return;
    active = false;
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
      wx.startLocationUpdate({
        type: 'gcj02',
        success: () => { if (!last) handler(res); },
        fail
      });
    },
    fail
  });
  return stop;
}

module.exports = { MOCK_START, startTracking };
