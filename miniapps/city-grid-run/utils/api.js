const config = require('./config.js');
const grid = require('./grid.js');
const store = require('./store.js');
const { CITY_RANK_LIMIT, FRIEND_RANK_LIMIT } = require('./colors.js');

let session;
let sessionPlayerId;
let loginPromise;

function request(path, method, data, token) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: config.API_BASE_URL + '/api/city-grid' + path,
      method,
      data,
      timeout: 12000,
      header: token ? { Authorization: 'Bearer ' + token } : {},
      success: ({ statusCode, data: body, header }) => {
        if (statusCode === 200 && body && body.code === 0) {
          resolve({ result: body.data, header });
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

// 进入真实模式时可自动登录，已有授权时 getSession 可以续期。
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
  }).then(code => request('/login', 'POST', { code })).then(({ result: value }) => {
    if (!value || !Number.isInteger(value.playerId) || !value.token || !Number.isFinite(value.expiresAtMs)) {
      throw new Error('服务器返回的登录凭证无效');
    }
    session = value;
    sessionPlayerId = value.playerId;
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
      const response = await request(path, method, data, user.token);
      return { playerId: user.playerId, ...response };
    } catch (err) {
      if (err.statusCode !== 401 || attempt > 0) throw err;
      if (session === user) session = null;
      user = await getSession();
    }
  }
}

function submitRun(run, prepare) { return authorized('/runs', 'POST', run, prepare); }
function reportCells(report) { return authorized('/runs/cells', 'POST', report); }

async function nearbyCells(position, radius) {
  const { latitude, longitude } = position;
  const response = await authorized('/cells', 'GET', { city: grid.getCity().code, radius, latitude, longitude });
  response.result = response.result.map(cell => Object.assign({}, cell, {
    avatarUrl: avatarURL(cell.avatarUrl)
  }));
  return response;
}

function avatarURL(path) {
  return typeof path === 'string' && path.startsWith('/api/city-grid/avatars/') ? config.API_BASE_URL + path : '';
}

function rankAvatars(entries) {
  return entries.map(entry => Object.assign({}, entry, { avatarUrl: avatarURL(entry.avatarUrl) }));
}

async function leaderboard(city = grid.getCity().code, scope = 'season') {
  const query = { city, limit: CITY_RANK_LIMIT };
  if (scope === 'territory') query.scope = scope;
  const { playerId, result, header } = await authorized('/leaderboard', 'GET', query);
  if (scope === 'territory') {
    // Earlier servers accept unknown query parameters and return the season board.
    const scopeHeader = Object.keys(header || {}).find(key => key.toLowerCase() === 'x-city-grid-rank-scope');
    if (!scopeHeader || header[scopeHeader] !== scope) throw new Error('地盘总榜暂未开放，点此重试');
  }
  return { playerId, result: rankAvatars(result) };
}

async function friendLeaderboard(city = grid.getCity().code) {
  const { playerId, result } = await authorized('/friends/leaderboard', 'GET', {
    city,
    limit: FRIEND_RANK_LIMIT
  });
  return { playerId, result: rankAvatars(result) };
}

async function season(city, number) {
  const { playerId, result } = await authorized('/season', 'GET', number ? { city, number } : { city });
  const previous = result.previous;
  return {
    playerId,
    result: {
      current: result.current,
      selected: result.selected && Object.assign({}, result.selected, { ranks: rankAvatars(result.selected.ranks || []) }),
      previous: previous && Object.assign({}, previous, { ranks: rankAvatars(previous.ranks || []) }),
      rewards: result.rewards || []
    }
  };
}

function getSessionPlayerId() {
  return sessionPlayerId;
}

function createInvite() {
  return authorized('/friends/invite', 'POST', {});
}

function acceptInvite(inviteToken) {
  return authorized('/friends/accept', 'POST', { inviteToken });
}

function territory(city = grid.getCity().code) { return authorized('/territory', 'GET', { city }); }

function myCells() { return authorized('/my-cells', 'GET', {}); }

function wallet(action, skin) {
  return authorized('/wallet', action ? 'POST' : 'GET', action ? { action, skin } : {});
}

function preferences() {
  return authorized('/preferences', 'GET', {});
}

function savePreferences(prefs) {
  return authorized('/preferences', 'POST', prefs);
}

function readAvatarBase64(filePath) {
  return new Promise((resolve, reject) => {
    if (typeof wx.getFileSystemManager !== 'function') {
      reject(new Error('请在微信中选择头像'));
      return;
    }
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: ({ data }) => data ? resolve(data) : reject(new Error('头像读取失败，请重新选择')),
      fail: () => reject(new Error('头像读取失败，请重新选择'))
    });
  });
}

async function saveProfile(nickname, avatarPath, playerId) {
  const payload = { nickname };
  if (avatarPath) payload.avatarBase64 = await readAvatarBase64(avatarPath);
  const { result } = await authorized('/profile', 'POST', payload, id => {
    if (id !== playerId) throw new Error('登录账号已变更，请重新授权');
  });
  return result;
}

module.exports = {
  hasAuth, login, getSessionPlayerId, submitRun, reportCells, nearbyCells, leaderboard, friendLeaderboard, season,
  createInvite, acceptInvite, territory, myCells, wallet, preferences, savePreferences, saveProfile, avatarURL
};
