const config = require('./config.js');
const grid = require('./grid.js');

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
        const message = statusCode === 404 ? '城格跑接口尚未部署' : (body && body.msg) || '城格跑服务暂不可用';
        reject(Object.assign(new Error(message), { statusCode }));
      },
      fail: () => reject(new Error('无法连接服务器，请检查网络和小程序域名配置'))
    });
  });
}

function getSession() {
  if (session && session.expiresAtMs > Date.now() + 30000) return Promise.resolve(session);
  if (loginPromise) return loginPromise;
  loginPromise = new Promise((resolve, reject) => {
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

function nearbyCells(position, radius) {
  const { latitude, longitude } = position;
  return authorized('/cells', 'GET', { city: grid.CITY, radius, latitude, longitude });
}

function leaderboard() { return authorized('/leaderboard', 'GET', { city: grid.CITY }); }

module.exports = { submitRun, nearbyCells, leaderboard };
