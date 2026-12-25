const config = require('./config.js');
const grid = require('./grid.js');
const store = require('./store.js');
const { CITY_RANK_LIMIT } = require('./colors.js');

let session;
let loginPromise;

function request(path, method, data, token) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: config.API_BASE_URL + '/api/city-grid' + path,
      method,
      data,
      timeout: 12000,
      header: token ? { Authorization: 'Bearer ' + token } : {},
      success: ({ statusCode, data: body }) => {
        if (statusCode === 200 && body && body.code === 0) {
          resolve(body.data);
          return;
        }
        const message = statusCode === 404 ? '占地接口尚未部署' : (body && body.msg) || '占地服务暂不可用';
        reject(Object.assign(new Error(message), { statusCode }));
      },
      fail: () => reject(new Error('无法连接服务器，请检查网络和小程序域名配置'))
    });
  });
}

function hasAuth() {
  return !!store.getProfile(false).authorized;
}

// 首次登录由用户点击触发，已有授权时 getSession 可以续期。
function login() {
  if (loginPromise) return loginPromise;
  loginPromise = new Promise((resolve, reject) => {
    if (typeof wx.login !== 'function') {
      reject(new Error('当前环境不支持微信登录，请在微信中打开'));
      return;
    }
    wx.login({
      success: ({ code }) => code ? resolve(code) : reject(new Error('微信登录未返回凭证')),
      fail: () => reject(new Error('微信登录失败，请重试'))
    });
  }).then(code => request('/login', 'POST', { code })).then(value => {
    if (!value || !Number.isInteger(value.playerId) || !value.token || !Number.isFinite(value.expiresAtMs)) {
      throw new Error('服务器返回的登录凭证无效');
    }
    session = value;
    return value;
  }).finally(() => { loginPromise = null; });
  return loginPromise;
}

function getSession() {
  if (session && session.expiresAtMs > Date.now() + 30000) return Promise.resolve(session);
  if (!hasAuth()) return Promise.reject(new Error('请先完成微信授权登录'));
  // 已授权用户的登录态续期，不再弹授权界面
  return login();
}

async function authorized(path, method, data, prepare) {
  let user = await getSession();
  for (let attempt = 0; ; attempt++) {
    if (prepare) prepare(user.playerId);
    try {
      const result = await request(path, method, data, user.token);
      return { playerId: user.playerId, result };
    } catch (err) {
      if (err.statusCode !== 401 || attempt > 0) throw err;
      if (session === user) session = null;
      user = await getSession();
    }
  }
}

function submitRun(run, prepare) { return authorized('/runs', 'POST', run, prepare); }

async function nearbyCells(position, radius) {
  const { latitude, longitude } = position;
  const response = await authorized('/cells', 'GET', { city: grid.CITY, radius, latitude, longitude });
  response.result = response.result.map(cell => Object.assign({}, cell, {
    avatarUrl: avatarURL(cell.avatarUrl)
  }));
  return response;
}

function avatarURL(path) {
  return typeof path === 'string' && path.startsWith('/api/city-grid/avatars/') ? config.API_BASE_URL + path : '';
}

async function leaderboard() {
  const { playerId, result } = await authorized('/leaderboard', 'GET', { city: grid.CITY, limit: CITY_RANK_LIMIT });
  return { playerId, result: result.map(entry => Object.assign({}, entry, { avatarUrl: avatarURL(entry.avatarUrl) })) };
}

function territory() { return authorized('/territory', 'GET', { city: grid.CITY }); }

function preferences() {
  return authorized('/preferences', 'GET', {});
}

function savePreferences(prefs) {
  return authorized('/preferences', 'POST', prefs);
}

async function saveProfile(nickname, avatarPath, playerId) {
  if (!avatarPath) {
    const { result } = await authorized('/profile', 'POST', { nickname }, id => {
      if (id !== playerId) throw new Error('登录账号已变更，请重新授权');
    });
    return result;
  }
  const user = await getSession();
  if (user.playerId !== playerId) throw new Error('登录账号已变更，请重新授权');
  return new Promise((resolve, reject) => {
    if (typeof wx.uploadFile !== 'function') {
      reject(new Error('请在微信中上传头像'));
      return;
    }
    wx.uploadFile({
      url: config.API_BASE_URL + '/api/city-grid/profile',
      filePath: avatarPath,
      name: 'avatar',
      formData: { nickname },
      header: { Authorization: 'Bearer ' + user.token },
      timeout: 12000,
      success: ({ statusCode, data }) => {
        let body;
        try { body = JSON.parse(data); } catch (err) {}
        if (statusCode === 200 && body && body.code === 0) resolve(body.data);
        else reject(new Error((body && body.msg) || '头像保存失败，请重试'));
      },
      fail: () => reject(new Error('头像上传失败，请检查网络和微信上传域名配置'))
    });
  });
}

module.exports = { hasAuth, login, submitRun, nearbyCells, leaderboard, territory, preferences, savePreferences, saveProfile, avatarURL };
