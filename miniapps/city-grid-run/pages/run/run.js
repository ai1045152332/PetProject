const app = getApp();
const grid = require('../../utils/grid.js');
const colors = require('../../utils/colors.js');
const loc = require('../../utils/loc.js');
const store = require('../../utils/store.js');
const mock = require('../../utils/mock.js');
const config = require('../../utils/config.js');
const api = require('../../utils/api.js');
const { fetchRunWeather, ElevationGain, elevationGain, estimatedCalories } = require('../../utils/run-metrics.js');
const cities = require('../../utils/cities.js');
const { emptySeasonView, seasonView } = require('../../utils/season.js');
const {
  RunTracking,
  MAX_GAP_MS,
  DWELL_MS,
  CELL_CLAIM_DISTANCE_METERS
} = require('../../utils/run-tracking.js');

const EMPTY_LIVE_METRICS = { liveWeather: null, movingTimeText: '00:00', livePace: '—', liveAscent: null, liveCalories: 0 };

const MAX_RUN_POINTS = 5000;
const MAX_RUN_SECONDS = 4 * 60 * 60;
const CELL_REPORT_INTERVAL_MS = 15000;
const MIN_MAP_SCALE = 14;
const LOCATE_MAP_SCALE = 16;
const TUTORIAL_SEEN_KEY = 'cityGridTutorialSeenV1';
const initialCityPicker = cities.pickerState('beijing');

Page({
  data: {
    latitude: grid.ORIGIN.lat,
    longitude: grid.ORIGIN.lng,
    scale: 16,
    minMapScale: MIN_MAP_SCALE,
    polygons: [],
    polylines: [],
    distance: 0,
    distanceKmText: formatDistanceKm(0),
    elapsedText: '00:00',
    ...EMPTY_LIVE_METRICS,
    myAreaText: '—',
    myCells: 0,
    nearbyRate: 0,
    cityName: '北京市',
    cityIndex: 0,
    cityPickerRange: initialCityPicker.range,
    cityPickerValue: initialCityPicker.value,
    currentInCity: false,
    outsideCity: false,
    testMode: false,
    positionKnown: false,
    tracking: false,
    paused: false,
    locationMode: '',
    runBtnText: '开始占地',
    statusText: '准备出发',
    showClaimProgress: false,
    claimTimePercent: 0,
    claimDistancePercent: 0,
    claimTimeRemaining: 20,
    claimDistanceRemaining: 30,
    myColor: '#3B82F6',
    myColorSoft: colors.withAlpha('#3B82F6', 0x1F),
    myColorBorder: colors.withAlpha('#3B82F6', 0x47),
    myColorName: '天空蓝',
    challengeAreaText: '',
    mapSubkey: '',
    showNativeMap: true,
    mapLoadFailed: false,
    tutorialSeen: false,
    previewSimulation: false,
    internalModeAllowed: false,
    mapMarkers: [],
    viewCells: [],
    viewLines: [],
    viewAvatars: [],
    tab: 'run',
    appVersion: config.APP_BUILD_VERSION,
    rankTab: 'city',
    rankBoard: { podium: [], rows: [] },
    canLoadMoreFriends: false,
    rankStatus: '',
    friendRankStatus: '',
    friendNotice: '',
    ...emptySeasonView(),
    mapStatus: '',
    canDiscardRun: false,
    needLogin: false,
    editingProfile: false,
    avatarPath: '',
    avatarUrl: '',
    nickname: '',
    showAvatarOnGrid: false,
    showColorPicker: false,
    colorPickerScrollIntoView: '',
    colorIndex: 0,
    colorChoices: colors.colorChoices(), baseColorCount: colors.BASE_COLOR_COUNT,
    wallet: null, walletBusy: false, walletError: '',
    latestResult: null,
    shareArea: null,
    occupiedCells: 0,
    canShareResult: false,
    territoryStatus: '',
    profileGatePending: false,
    draftNickname: '',
    authorizing: false,
    loginError: ''
  },
  onLoad(options) {
    let tutorialSeen = false;
    try {
      tutorialSeen = !!wx.getStorageSync(TUTORIAL_SEEN_KEY);
    } catch (error) {
      tutorialSeen = false;
    }
    const previewSimulation = isPreviewRuntime();
    this.previewRuntime = previewSimulation;
    this.setData({ tutorialSeen, appVersion: getAppVersion() });
    if (options && options.scene === 'challenge' && options.score) {
      const score = Number(options.score);
      if (Number.isInteger(score) && score > 0 && score < 1000000) {
        this.setData({ challengeAreaText: grid.formatArea(score * grid.CELL_AREA_M2).text });
      }
    }
    const invite = options && typeof options.invite === 'string' ? options.invite.toLowerCase() : '';
    if (/^[0-9a-f]{32}$/.test(invite)) store.savePendingInvite(invite);
    const key = config.TMAP_SUBKEY;
    this.setData({ mapSubkey: key && key.indexOf('Please apply') !== 0 ? key : '' });
    this.initRun(previewSimulation);
  },
  initRun(testMode, startSimulation = true) {
    this.modeVersion = (this.modeVersion || 0) + 1;
    this.resetRunClock();
    if (this.mapRetryTimer) {
      clearTimeout(this.mapRetryTimer);
      this.mapRetryTimer = null;
    }
    this.mapRetryCount = 0;
    const account = store.getProfile(false);
    const previewSimulation = !!this.previewRuntime && testMode;
    const realPlayerAllowed = isInternalModePlayer(this.playerId || account.playerId);
    const internalModeAllowed = realPlayerAllowed && !previewSimulation;
    if (testMode && !realPlayerAllowed && !previewSimulation) testMode = false;
    if (testMode) {
      grid.useCity({ code: 'beijing', name: '北京市' });
    } else {
      grid.useCity({ code: account.city || 'beijing', name: account.cityName || '北京市' });
    }
    this.cityContext = grid.getCity();
    this.seasonRequest = null;
    if (!this.lastRealPosition && Number.isFinite(account.lastLatitude) && Number.isFinite(account.lastLongitude)) {
      this.lastRealPosition = { latitude: account.lastLatitude, longitude: account.lastLongitude };
    }
    const selectedCity = grid.getCity();
    const cityPicker = cities.pickerState(selectedCity.code);
    const hasSavedPos = !testMode && !!this.lastRealPosition;
    const savedInCity = hasSavedPos && grid.inCity(this.lastRealPosition);
    const outsideCity = hasSavedPos && !savedInCity;
    this.cells = testMode ? store.getCells(true) : {};
    this.runPoints = [];
    this.liveElevation = new ElevationGain();
    this.serverCells = {};
    this.serverPlayers = {};
    this.serverRanks = [];
    this.friendRanks = [];
    this.friendRankLimit = mock.FRIEND_PAGE_SIZE;
    this.playerId = previewSimulation ? 1 : null;
    this.lastCellsRequest = null;
    this.cityRankRequest = null;
    this.friendLoading = false;
    this.inviteRedeeming = false;
    this.inviteToken = '';
    this.invitePreparing = false;
    this.shareArea = null;
    this.territoryRequest = null;
    this.pendingRun = testMode ? null : store.getPendingRun();
    this.running = false;
    this.wasRunning = false;
    this.resumeRunOnShow = false;
    this.locationSettingsOpen = false;
    this.stopCellReportTimer();
    this.activeRunId = null;
    this.reportedCellKeys = {};
    this.unreportedCells = {};
    this.cellReportInFlight = null;
    this.currentCellStartIdx = 0;
    this.keepCityCenter = false;
    this.distance = 0;
    this.newCells = 0;
    this.stolenCells = 0;
    this.runClaimedKeys = {};
    this.elapsed = 0;
    this.movingElapsed = 0;
    this.runTracking = new RunTracking();
    this.completedDwell = false;
    this.lastPoint = null;
    this.runPosition = testMode ? null : (savedInCity ? this.lastRealPosition : null);
    this.stopTracking = null;
    this.summary = null;
    this.mockRoute = testMode ? loc.createMockRoute(loc.MOCK_START) : null;
    this.center = testMode ? loc.MOCK_START : (savedInCity ? this.lastRealPosition : { latitude: selectedCity.lat, longitude: selectedCity.lng });
    this.scale = 16;
    const profile = store.getProfile(testMode);
    const needLogin = !testMode && !api.hasAuth();
    this.setData({
      testMode, positionKnown: !testMode && !!this.runPosition, tracking: false,
      previewSimulation, internalModeAllowed,
      cityName: selectedCity.name, cityIndex: cities.cityIndex(selectedCity.code),
      cityPickerRange: cityPicker.range, cityPickerValue: cityPicker.value,
      currentInCity: savedInCity, outsideCity,
      showNativeMap: supportsNativeMap(),
      mapLoadFailed: false,
      rankStatus: '', friendRankStatus: '', friendNotice: '',
      ...emptySeasonView(),
      seasonStatus: testMode ? '赛季榜仅统计正式占地' :
        needLogin ? '微信登录后可查看当前赛季' : '正在加载赛季',
      mapStatus: '', canDiscardRun: false,
      territoryStatus: '',
      needLogin, editingProfile: false, avatarPath: '', draftNickname: '', loginError: '', authorizing: false,
      avatarUrl: previewSimulation ? '' : (account.avatarUrl || ''),
      nickname: previewSimulation ? '预览玩家' : (account.nickname || ''),
      showAvatarOnGrid: profile.showAvatarOnGrid === true,
      wallet: null, walletBusy: false, walletError: '',
      showColorPicker: false, colorPickerScrollIntoView: '', colorChoices: colors.colorChoices(),
      mapMarkers: [], viewCells: [], viewLines: [], viewAvatars: [],
      distance: 0, distanceKmText: formatDistanceKm(0), elapsedText: '00:00', ...EMPTY_LIVE_METRICS,
      paused: false,
      locationMode: '',
      runBtnText: outsideCity ? '当前城市不可占地' : '开始占地',
      statusText: needLogin ? '正在登录微信' : (outsideCity ? '当前位置不在' + selectedCity.name + '，可查看榜单' : '准备出发')
    });
    this.refreshColor();
    if (previewSimulation) {
      this.setData(seasonView(mock.seasonData(), 1, this.cityContext, this.myColor));
    }
    this.refreshLatestResult();
    this.buildRender();
    if (api.hasAuth()) this.loadPreferences();
    if (testMode) {
      if (startSimulation) this.prepareTestRun();
      else this.applyTestOrigin(loc.MOCK_START, false);
    } else {
      if (needLogin) {
        this.loginWithWeChat();
        return;
      }
      this.loadSeason();
      if (this.openProfileSetupIfNeeded(account)) return;
      this.continueAfterProfileSetup();
    }
  },
  prepareTestRun() {
    const version = this.modeVersion;
    const start = origin => {
      if (version !== this.modeVersion) return;
      this.applyTestOrigin(origin, true);
    };
    if (typeof wx.getLocation !== 'function') {
      start(loc.MOCK_START);
      return;
    }
    this.setData({ statusText: '正在获取当前位置' });
    wx.getLocation({
      type: 'gcj02',
      isHighAccuracy: true,
      success: res => {
        if (version !== this.modeVersion) return;
        const valid = res && Number.isFinite(res.latitude) && Number.isFinite(res.longitude) && grid.inCity(res);
        start(valid ? { latitude: res.latitude, longitude: res.longitude } : loc.MOCK_START);
      },
      fail: () => start(loc.MOCK_START)
    });
  },
  applyTestOrigin(origin, shouldStart) {
    this.mockRoute = loc.createMockRoute(origin);
    this.center = { latitude: origin.latitude, longitude: origin.longitude };
    if (!this.runPosition) this.runPosition = { latitude: origin.latitude, longitude: origin.longitude };
    if (Object.keys(this.cells).length === 0) mock.seedNearby(this.cells, origin);
    this.setData({ positionKnown: true });
    this.buildRender();
    if (shouldStart) this.startRun();
  },
  toggleTestMode() {
    if (!this.data.internalModeAllowed || !isInternalModePlayer(this.playerId || store.getProfile(false).playerId)) return;
    if (this.summary || this.uploading || this.authorizing) return;
    if (!this.data.testMode && (this.distance > 0 || this.completedDwell) && !this.pendingRun) {
      toast('请先结束并结算本次占地');
      return;
    }
    this.stopRun();
    this.initRun(!this.data.testMode, false);
  },
  onCityColumnChange(e) {
    const column = Number(e && e.detail && e.detail.column);
    if (column !== 0) return;
    const provinceIndex = Number(e.detail.value);
    const province = cities.PROVINCES[provinceIndex];
    if (!province) return;
    const provinceCities = cities.citiesInProvince(province.code);
    this.setData({
      cityPickerRange: [
        cities.PROVINCES.map(item => item.name),
        provinceCities.map(city => city.name)
      ],
      cityPickerValue: [provinceIndex, 0]
    });
  },
  applyCitySelection(selected) {
    const cityPicker = cities.pickerState(selected.code);
    this.modeVersion = (this.modeVersion || 0) + 1;
    grid.useCity(selected);
    store.saveProfile({ city: selected.code, cityName: selected.name, citySelected: true }, false);
    this.cityContext = grid.getCity();
    this.seasonRequest = null;
    this.cityRankRequest = null;
    this.friendLoading = false;
    this.territoryRequest = null;
    this.cells = {};
    this.serverCells = {};
    this.serverPlayers = {};
    this.serverRanks = [];
    this.friendRanks = [];
    this.shareArea = null;
    this.lastCellsRequest = null;
    this.setShareArea(null);
    this.scale = 16;
    this.setData({
      cityName: selected.name,
      cityIndex: cities.cityIndex(selected.code),
      cityPickerRange: cityPicker.range,
      cityPickerValue: cityPicker.value,
      rankBoard: { podium: [], rows: [] },
      rankStatus: '',
      friendRankStatus: '',
      friendNotice: '',
      territoryStatus: '',
      wallet: null,
      walletBusy: false,
      walletError: '',
      ...emptySeasonView()
    });
  },
  chooseCity(e) {
    if (this.data.testMode) {
      toast('请先结束当前记录');
      return;
    }
    if (this.running || this.summary || this.uploading || this.authorizing || this.pendingRun) {
      toast('请先结束并结算本次占地');
      return;
    }
    const values = (e && e.detail && e.detail.value) || [];
    const province = cities.PROVINCES[Number(values[0])];
    const provinceCities = province ? cities.citiesInProvince(province.code) : [];
    const selected = provinceCities[Number(values[1])];
    if (!selected) return;
    this.applyCitySelection(selected);
    const hasPosition = !!this.lastRealPosition;
    const inside = hasPosition && grid.inCity(this.lastRealPosition);
    const outsideCity = hasPosition && !inside;
    this.keepCityCenter = !inside;
    this.center = inside ? this.lastRealPosition : { latitude: selected.lat, longitude: selected.lng };
    this.runPosition = inside ? this.lastRealPosition : null;
    this.setData({
      currentInCity: inside,
      outsideCity,
      positionKnown: inside,
      runBtnText: outsideCity ? '当前城市不可占地' : '开始占地',
      statusText: outsideCity ? '当前位置不在' + selected.name + '，可查看榜单' : '准备出发'
    });
    this.refreshLatestResult();
    this.buildRender();
    if (!this.data.needLogin) {
      this.locateCurrent(false);
      this.loadNearbyCells(true);
      if (this.data.tab === 'city') this.loadCityRanks();
      if (this.data.tab === 'friend') this.loadFriendRanks();
      this.loadTerritory();
      this.loadSeason();
    }
  },
  applyPendingMyCellsFocus() {
    const focus = app && app.globalData && app.globalData.myCellsFocus;
    if (!focus) return false;
    app.globalData.myCellsFocus = null;
    if (this.data.testMode || this.data.needLogin || this.running || this.data.paused ||
      this.pendingRun || this.summary || this.uploading) return false;
    const selected = cities.findCity(focus.city);
    const row = Number(focus.row);
    const col = Number(focus.col);
    if (!selected || !Number.isInteger(row) || !Number.isInteger(col)) return false;
    if (grid.getCity().code !== selected.code) this.applyCitySelection(selected);
    this.focusCell = { city: selected.code, row, col };
    this.keepCityCenter = true;
    this.center = grid.cellCenter(row, col);
    this.scale = Math.max(clampMapScale(this.scale), LOCATE_MAP_SCALE);
    this.lastCellsRequest = null;
    this.serverCells = {};
    this.serverPlayers = {};
    const hasPosition = !!this.lastRealPosition;
    const inside = hasPosition && grid.inCity(this.lastRealPosition);
    const outsideCity = hasPosition && !inside;
    this.runPosition = inside ? this.lastRealPosition : null;
    const updateMainStatus = !this.wasRunning && !this.pendingRun && !this.summary;
    this.setData({
      tab: 'run',
      cityName: selected.name,
      currentInCity: inside,
      outsideCity,
      positionKnown: inside,
      mapStatus: '',
      ...(updateMainStatus ? {
        runBtnText: inside ? '开始占地' : '当前城市不可占地',
        statusText: inside ? '准备出发' : '当前位置不在' + selected.name + '，可查看榜单'
      } : {})
    });
    this.refreshLatestResult();
    this.buildRender();
    toast('已定位到我的格子');
    return true;
  },
  locateMe() {
    this.focusCell = null;
    this.keepCityCenter = false;
    this.locateCurrent(true);
  },
  locateCurrent(notify) {
    const testMode = this.data.testMode;
    const version = this.modeVersion;
    const finish = (pos, fromGps) => {
      if (this.modeVersion !== version) return;
      if (testMode) {
        this.center = pos;
        this.scale = Math.max(clampMapScale(this.scale), LOCATE_MAP_SCALE);
        this.setData({ positionKnown: true });
        this.buildRender(notify ? () => this.recenterNativeMap(pos) : undefined);
        if (notify) toast('已定位到当前位置');
        return;
      }
      const profile = store.getProfile(false);
      const selectedBeforeLocate = grid.getCity();
      const canAutoSwitchCity = fromGps && !grid.inCity(pos) && (notify || !profile.citySelected) &&
        !this.running && !this.data.paused && !this.pendingRun && !this.summary && !this.uploading && !this.runPoints.length;
      let switchedCityName = '';
      if (canAutoSwitchCity) {
        const nearest = cities.nearestCity(pos);
        if (nearest && nearest.code !== selectedBeforeLocate.code) {
          this.applyCitySelection(nearest);
          switchedCityName = nearest.name;
        }
      }
      this.lastRealPosition = pos;
      store.saveProfile({ lastLatitude: pos.latitude, lastLongitude: pos.longitude }, false);
      const selected = grid.getCity();
      const inside = grid.inCity(pos);
      const outsideCity = !inside;
      if (!this.keepCityCenter && inside) this.center = pos;
      if (!inside && !this.focusCell) this.center = { latitude: selected.lat, longitude: selected.lng };
      if (!this.runPoints.length) this.runPosition = inside ? pos : null;
      if (notify && inside) this.scale = Math.max(clampMapScale(this.scale), LOCATE_MAP_SCALE);
      const mapCenter = this.center;
      const updateMainStatus = !this.running && !this.data.paused && !this.summary && !this.pendingRun;
      this.setData({
        positionKnown: inside,
        currentInCity: inside,
        outsideCity,
        ...(updateMainStatus ? {
          runBtnText: inside ? '开始占地' : '当前城市不可占地',
          statusText: inside ? '准备出发' : '当前位置不在' + selected.name + '，可查看榜单'
        } : {})
      });
      this.buildRender(notify && inside ? () => this.recenterNativeMap(mapCenter) : undefined);
      this.loadNearbyCells(notify);
      if (notify) {
        toast(inside ? (switchedCityName ? '已切换到' + switchedCityName : '已定位到当前位置') : '当前位置不在' + selected.name);
      }
    };
    if (testMode) {
      finish(this.runPosition || loc.MOCK_START, false);
      return;
    }
    if (typeof wx.getLocation !== 'function') {
      if (notify) toast('当前微信版本不支持定位');
      return;
    }
    wx.getLocation({
      type: 'gcj02',
      isHighAccuracy: true,
      success: res => {
        if (Number.isFinite(res.latitude) && Number.isFinite(res.longitude)) {
          finish({ latitude: res.latitude, longitude: res.longitude }, true);
        } else if (notify) toast('暂未获取到当前位置');
      },
      fail: () => {
        if (this.modeVersion !== version) return;
        if (this.runPosition) finish(this.runPosition, false);
        else if (notify) toast('定位失败，请检查定位权限');
      }
    });
  },
  onHide() {
    this.pageHidden = true;
    this.stopRunClockTimer();
    if (!this.running) return;
    if (this.data.testMode) {
      this.pauseRun();
    } else if (this.data.locationMode === 'foreground') {
      this.suspendForegroundRun();
    } else {
      this.reportClaimedCells();
    }
  },
  onShow() {
    this.pageHidden = false;
    if (this.openingResult && this.summary) {
      this.openingResult = false;
      this.wasRunning = false;
      this.initRun(this.data.testMode, false);
      return;
    }
    this.applyPendingMyCellsFocus();
    if (this.runClockStartedAt) this.startRunClock();
    this.resumeForegroundRun();
    if (this.wasRunning && !this.summary && !this.running && !this.data.paused) {
      this.setData({ tracking: false, paused: true, runBtnText: '继续占地', statusText: '运动已暂停' });
    }
    if (!this.data.testMode) {
      this.loadNearbyCells();
      if (!this.data.needLogin) {
        this.redeemPendingInvite();
        this.loadTerritory();
        if (this.data.tab === 'city') this.loadCityRanks();
        if (this.data.tab === 'friend') this.loadFriendRanks();
        this.loadSeason();
        if (this.data.tab === 'card') this.loadWallet();
      }
    }
  },
  onUnload() {
    this.modeVersion++;
    if (this.mapRetryTimer) {
      clearTimeout(this.mapRetryTimer);
      this.mapRetryTimer = null;
    }
    this.cityContext = null;
    this.cityRankRequest = null;
    this.seasonRequest = null;
    this.territoryRequest = null;
    this.stopRun();
  },
  refreshColor() {
    const profile = store.getProfile(this.data.testMode);
    const colorIndex = ((profile.colorIndex || 0) % colors.PALETTE.length + colors.PALETTE.length) % colors.PALETTE.length;
    const color = colors.getColor(colorIndex);
    this.myColor = color.hex;
    this.setData({
      myColor: color.hex,
      myColorSoft: colors.withAlpha(color.hex, 0x1F),
      myColorBorder: colors.withAlpha(color.hex, 0x47),
      myColorName: color.name,
      colorIndex
    });
    this.refreshRanks();
  },
  applyPreferences(prefs) {
    if (!prefs) return;
    const colorIndex = Number.isInteger(prefs.colorIndex) &&
      prefs.colorIndex >= 0 && prefs.colorIndex < colors.PALETTE.length ?
      prefs.colorIndex : this.data.colorIndex;
    const showAvatarOnGrid = typeof prefs.showAvatarOnGrid === 'boolean' ?
      prefs.showAvatarOnGrid : this.data.showAvatarOnGrid;
    store.saveProfile({ colorIndex, showAvatarOnGrid }, this.data.testMode);
    this.setData({ showAvatarOnGrid });
    this.refreshColor();
    this.buildRender();
  },
  async loadPreferences(silent = true) {
    if (!api.hasAuth()) return;
    const version = this.modeVersion;
    const requestSeq = this.preferenceRequestSeq || 0;
    try {
      const { result } = await api.preferences();
      if (version !== this.modeVersion || requestSeq !== (this.preferenceRequestSeq || 0)) return;
      this.applyPreferences(result);
    } catch (err) {
      if (!silent && version === this.modeVersion) toast('个人设置读取失败，请稍后重试');
    }
  },
  savePreferences(patch, previous) {
    if (!api.hasAuth()) return;
    const version = this.modeVersion;
    const requestSeq = (this.preferenceRequestSeq || 0) + 1;
    this.preferenceRequestSeq = requestSeq;
    const save = (this.preferenceSaveQueue || Promise.resolve()).catch(() => {}).then(() => api.savePreferences(patch));
    this.preferenceSaveQueue = save;
    save.then(({ result }) => {
      if (version !== this.modeVersion) return;
      if (requestSeq === this.preferenceRequestSeq) this.applyPreferences(result);
    }).catch(() => {
      if (version !== this.modeVersion || requestSeq !== this.preferenceRequestSeq) return;
      this.applyPreferences(previous);
      toast('个人设置保存失败，请检查网络后重试');
      this.loadPreferences(false);
    });
  },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab === this.data.tab) return;
    const next = { tab };
    if (tab === 'city' || tab === 'friend') next.rankTab = tab;
    this.setData(next);
    if (tab === 'friend' && !this.data.testMode && !this.data.needLogin && typeof wx.showShareMenu === 'function') {
      wx.showShareMenu({ menus: ['shareAppMessage'] });
    }
    this.buildRender();
    if (this.data.tab === 'card') {
      this.loadWallet();
      this.refreshLatestResult();
      this.loadTerritory();
    }
    this.refreshRanks();
    if (!this.data.testMode && this.data.tab === 'city') this.loadCityRanks();
    if (!this.data.testMode && this.data.tab === 'friend') this.loadFriendRanks();
    this.loadSeason();
  },
  refreshLatestResult() {
    const { testMode, needLogin } = this.data;
    const profile = store.getProfile(testMode);
    this.latestResult = !testMode && needLogin ? null :
      store.latestRun(testMode, this.playerId || profile.playerId, this.cityContext.code);
    const run = this.latestResult;
    this.setData({ latestResult: run ? {
      distance: run.distance >= 1000 ? (run.distance / 1000).toFixed(2) : run.distance,
      distanceUnit: run.distance >= 1000 ? 'km' : 'm',
      time: run.time,
      newArea: grid.formatArea((run.newCells || 0) * grid.CELL_AREA_M2)
    } : null });
    this.setShareArea(this.shareArea);
  },
  async loadTerritory() {
    if (this.data.testMode || this.data.needLogin || this.territoryRequest) return;
    const city = this.cityContext;
    const request = {};
    this.territoryRequest = request;
    if (this.shareArea == null) this.setData({ territoryStatus: '正在读取地盘' });
    try {
      const { playerId, result } = await api.territory(city.code);
      if (this.territoryRequest !== request || api.getSessionPlayerId() !== playerId) return;
      this.applyPlayer(playerId, { refreshTerritory: false });
      const { area } = result;
      this.setShareArea(area);
      this.setData({ territoryStatus: area > 0 || this.latestResult ? '' : '占领地盘后即可分享' });
      this.buildRender();
    } catch (error) {
      if (this.territoryRequest === request) this.setData({ territoryStatus: '地盘读取失败，点此重试' });
    } finally {
      if (this.territoryRequest === request) this.territoryRequest = null;
    }
  },
  setShareArea(area) {
    const enabled = area > 0 || !!this.latestResult;
    const territory = area == null && this.latestResult ? this.latestResult.area : area;
    if (this.displayedShareArea !== territory || this.data.canShareResult !== enabled) {
      this.displayedShareArea = territory;
      this.setData({
        shareArea: territory == null ? null : grid.formatArea(territory),
        occupiedCells: grid.areaToCells(territory),
        canShareResult: enabled
      });
    }
    this.shareArea = area;
    if (this.shareMenuEnabled === enabled) return;
    this.shareMenuEnabled = enabled;
    if (enabled && typeof wx.showShareMenu === 'function') wx.showShareMenu({ menus: ['shareAppMessage'] });
    if (!enabled && typeof wx.hideShareMenu === 'function') wx.hideShareMenu();
  },
  refreshRanks() {
    const { tab, testMode } = this.data;
    if (!testMode) {
      const ranks = tab === 'friend'
        ? colors.cityRankRows(this.friendRanks || [], this.playerId, this.myColor, colors.FRIEND_RANK_LIMIT)
        : colors.cityRankRows(this.serverRanks, this.playerId, this.myColor);
      this.setData({ rankBoard: colors.rankSections(ranks), canLoadMoreFriends: false });
      return;
    }
    const profile = store.getProfile(true);
    const ranks = mock.buildRanks(this.cells, profile.colorIndex || 0, this.friendRankLimit);
    const entries = (tab === 'friend' ? ranks.friend : ranks.city).map(item => Object.assign({}, item, {
      areaText: grid.formatArea(item.area).text
    }));
    this.setData({ rankBoard: colors.rankSections(entries), canLoadMoreFriends: tab === 'friend' && ranks.hasMoreFriends });
  },
  loadMoreFriends() {
    if (!this.data.testMode || this.data.tab !== 'friend' || !this.data.canLoadMoreFriends) return;
    this.friendRankLimit += mock.FRIEND_PAGE_SIZE;
    this.refreshRanks();
  },
  async loadCityRanks() {
    if (this.data.testMode || this.data.needLogin || this.cityRankRequest) return;
    const city = this.cityContext;
    const request = {};
    this.cityRankRequest = request;
    this.setData({ rankStatus: '正在加载城市榜' });
    try {
      const { playerId, result } = await api.leaderboard(city.code);
      if (this.cityRankRequest !== request || api.getSessionPlayerId() !== playerId) return;
      this.applyPlayer(playerId);
      this.serverRanks = result;
      this.refreshRanks();
      this.setData({ rankStatus: result.length ? '' : '本赛季暂无城市战绩' });
      this.buildRender();
    } catch (err) {
      if (this.cityRankRequest === request) this.setData({ rankStatus: err.message });
    } finally {
      if (this.cityRankRequest === request) this.cityRankRequest = null;
    }
  },
  async loadFriendRanks() {
    if (this.data.testMode || this.data.needLogin || this.friendLoading) return;
    this.prepareInvite();
    const city = this.cityContext;
    this.friendLoading = true;
    this.setData({ friendRankStatus: '正在加载好友榜' });
    try {
      const { playerId, result } = await api.friendLeaderboard(city.code);
      if (city !== this.cityContext || api.getSessionPlayerId() !== playerId) return;
      this.applyPlayer(playerId);
      this.friendRanks = result;
      this.refreshRanks();
      const hasFriend = result.some(entry => entry.playerId !== playerId);
      this.setData({ friendRankStatus: hasFriend ? '' : '暂无好友战绩' });
    } catch (err) {
      if (city === this.cityContext) this.setData({ friendRankStatus: err.message || '好友榜加载失败，点此重试' });
    } finally {
      if (city === this.cityContext) this.friendLoading = false;
    }
  },
  openSeasonHistory() {
    if (this.data.previewSimulation) {
      toast('预览环境暂未模拟历史赛季');
      return;
    }
    wx.navigateTo({ url: '/pages/season-history/season-history' });
  },
  async loadSeason() {
    const { testMode, needLogin } = this.data;
    if (testMode || needLogin || this.seasonRequest) return;
    const city = this.cityContext;
    const request = {};
    this.seasonRequest = request;
    if (!this.data.seasonCurrent) this.setData({ seasonStatus: '正在加载赛季' });
    try {
      const { playerId, result } = await api.season(city.code);
      if (this.seasonRequest !== request || api.getSessionPlayerId() !== playerId) return;
      this.applyPlayer(playerId, { refreshSeason: false });
      this.setData(seasonView(result, playerId, city, this.myColor));
    } catch (err) {
      if (this.seasonRequest !== request || this.data.seasonCurrent) return;
      this.setData({ seasonStatus: err.statusCode === 404 ? '赛季暂未开放' : '赛季数据加载失败，点此重试' });
    } finally {
      if (this.seasonRequest === request) this.seasonRequest = null;
    }
  },
  applyPlayer(playerId, { refreshSeason = true, refreshTerritory = true } = {}) {
    const internalModeAllowed = isInternalModePlayer(playerId);
    if (this.data.internalModeAllowed !== internalModeAllowed) this.setData({ internalModeAllowed });
    if (this.playerId === playerId) return;
    const previousPlayer = this.playerId || store.getProfile(false).playerId;
    const changed = previousPlayer != null && previousPlayer !== playerId;
    this.playerId = playerId;
    this.serverCells = {};
    this.serverPlayers = {};
    this.serverRanks = [];
    this.friendRanks = [];
    if (changed) {
      this.shareArea = null;
      this.refreshLatestResult();
      this.refreshRanks();
      this.setData({ ...emptySeasonView(), wallet: null, walletError: '' });
      if (this.data.tab === 'card') this.loadWallet();
      if (refreshSeason) {
        this.seasonRequest = null;
        this.loadSeason();
      }
      if (refreshTerritory) {
        this.territoryRequest = null;
        this.loadTerritory();
      }
    }
  },
  async loadNearbyCells(force = false) {
    const focusingMine = !!(this.focusCell && this.focusCell.city === grid.getCity().code);
    if (this.data.testMode || this.data.needLogin || (!grid.inCity(this.center) && !focusingMine)) return;
    const position = this.center;
    const range = grid.visibleRange(position, this.scale);
    const radius = Math.max(10, Math.min(24, range.radius + 2));
    const previous = this.lastCellsRequest;
    if (!force && previous && previous.radius === radius && (
      (Math.abs(previous.row - range.centerRow) <= 2 && Math.abs(previous.col - range.centerCol) <= 2 &&
        !previous.failed && Date.now() - previous.at < 30000) ||
      (previous.failed && Date.now() - previous.at < 15000)
    )) return;
    const query = { row: range.centerRow, col: range.centerCol, radius, at: Date.now() };
    this.lastCellsRequest = query;
    const version = this.modeVersion;
    try {
      const { playerId, result } = await api.nearbyCells(position, radius);
      if (version !== this.modeVersion || this.lastCellsRequest !== query || api.getSessionPlayerId() !== playerId) return;
      this.applyPlayer(playerId);
      const cells = {};
      const players = {};
      for (const cell of result) {
        const isMe = cell.playerId === playerId;
        const owner = isMe ? 'me' : String(cell.playerId);
        cells[grid.cellKey(cell.row, cell.col)] = owner;
        if (!isMe) {
          const hasChosenColor = Number.isInteger(cell.colorIndex) &&
            cell.colorIndex >= 0 && cell.colorIndex < colors.PALETTE.length;
          players[owner] = {
            id: owner,
            color: hasChosenColor ? colors.getColor(cell.colorIndex).hex : colors.runnerColor(cell.playerId),
            showAvatarOnGrid: cell.showAvatarOnGrid === true,
            avatarUrl: cell.avatarUrl || ''
          };
        }
      }
      this.serverCells = cells;
      this.serverPlayers = players;
      this.setData({ mapStatus: '' });
      this.buildRender();
    } catch (err) {
      if (version !== this.modeVersion || this.lastCellsRequest !== query) return;
      query.failed = true;
      this.setData({ mapStatus: err.message });
    }
  },
  buildRender(afterRender) {
    this.scale = clampMapScale(this.scale);
    const profile = store.getProfile(this.data.testMode);
    const cells = this.data.testMode ? this.cells : Object.assign({}, this.serverCells, this.cells);
    const position = this.runPosition || (this.data.testMode ? loc.MOCK_START : null);
    const serverPlayers = Object.values(this.serverPlayers || {});
    const rivals = this.data.testMode ? mock.RIVALS : serverPlayers.map(player => ({
      id: player.id, color: player.color
    }));
    const colorMap = colors.buildColorMap(profile.colorIndex || 0, rivals);
    const renderCells = Object.assign({}, cells);
    if (this.focusCell && this.focusCell.city === grid.getCity().code) {
      renderCells[grid.cellKey(this.focusCell.row, this.focusCell.col)] = 'focus';
      colorMap.focus = {
        fill: colors.withAlpha(this.myColor, 0x52),
        stroke: this.myColor
      };
    }
    if (position && (this.data.testMode || grid.inCity(position))) {
      const current = grid.cellOf(position.latitude, position.longitude);
      const currentKey = grid.cellKey(current.row, current.col);
      if (!renderCells[currentKey]) {
        renderCells[currentKey] = 'current';
        colorMap.current = {
          fill: colors.withAlpha(this.myColor, 0x14),
          stroke: this.myColor
        };
      }
    }
    const built = grid.buildPolygons(renderCells, this.center, this.scale, colorMap);
    const polylines = grid.buildGridLines(renderCells, built.range, this.scale, colorMap);
    const myArea = this.data.testMode ? store.countCells(cells, 'me') * grid.CELL_AREA_M2 : this.confirmedArea();
    const myAreaDisplay = myArea === null ? null : grid.formatArea(myArea);
    const avatarUrl = this.data.avatarUrl;
    const territoryCenters = [];
    if (this.data.showAvatarOnGrid && avatarUrl) {
      grid.buildTerritoryCenters(cells, 'me').forEach(center => {
        territoryCenters.push(Object.assign({ avatarUrl, border: this.myColor }, center));
      });
    }
    if (!this.data.testMode) {
      serverPlayers.forEach(player => {
        if (!player.showAvatarOnGrid || !player.avatarUrl) return;
        grid.buildTerritoryCenters(cells, player.id).forEach(center => {
          territoryCenters.push(Object.assign({ avatarUrl: player.avatarUrl, border: player.color }, center));
        });
      });
    }
    const avatarMarkerSize = scaledMarkerSize(38, this.scale, 10, 64);
    const locationMarkerSize = scaledMarkerSize(30, this.scale, 8, 52);
    const mapMarkers = territoryCenters.map((center, index) => ({
      id: index + 1,
      latitude: center.latitude,
      longitude: center.longitude,
      iconPath: center.avatarUrl,
      width: avatarMarkerSize,
      height: avatarMarkerSize,
      anchor: { x: 0.5, y: 0.5 },
      zIndex: 8
    }));
    if (this.data.showNativeMap && this.data.positionKnown && position) {
      mapMarkers.unshift({
        id: 0,
        latitude: position.latitude,
        longitude: position.longitude,
        iconPath: '/assets/location/location-' + this.data.colorIndex + '.png',
        width: locationMarkerSize,
        height: locationMarkerSize,
        anchor: { x: 0.5, y: 0.5 },
        zIndex: 20
      });
    }
    this.setData({
      latitude: this.center.latitude,
      longitude: this.center.longitude,
      scale: this.scale,
      polygons: built.polygons,
      polylines,
      mapMarkers,
      myAreaText: myAreaDisplay ? myAreaDisplay.text : '—',
      myCells: myArea === null ? 0 : grid.areaToCells(myArea),
      nearbyRate: position && (this.data.testMode || grid.inCity(position)) ? calcNearbyRate(cells, position) : null
    }, afterRender);
    if (this.data.testMode) {
      this.setShareArea(myArea);
      this.refreshRanks();
    }
    if (!this.data.showNativeMap) this.buildViewCells(built.hexCells, polylines, territoryCenters);
  },
  confirmedArea() {
    if (this.shareArea != null) return this.shareArea;
    return this.latestResult ? this.latestResult.area : null;
  },
  // 示意图沿用当前定位和地盘，横纵使用同一比例。
  buildViewCells(polygons, lines, territoryCenters) {
    const spanM = 1000 * Math.pow(2, 16 - this.scale); // 视野横向宽度（米）
    const vwPerMeter = 100 / spanM; // 100vw 对应 spanM 米
    const project = point => ({
      x: (point.longitude - this.center.longitude) * grid.M_PER_DEG_LNG * vwPerMeter,
      y: (this.center.latitude - point.latitude) * grid.M_PER_DEG_LAT * vwPerMeter
    });
    const viewCells = polygons.map((p, i) => {
      const points = p.points.map(project);
      const xs = points.map(point => point.x);
      const ys = points.map(point => point.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return {
        key: i,
        left: calcCenter((minX + maxX) / 2),
        top: calcCenter((minY + maxY) / 2),
        width: (maxX - minX).toFixed(6) + 'vw',
        height: (maxY - minY).toFixed(6) + 'vw',
        bg: hexToRgba(p.fillColor)
      };
    });
    const viewLines = [];
    (lines || []).forEach(line => {
      const projected = line.points.map(project);
      for (let index = 1; index < projected.length; index++) {
        const start = projected[index - 1];
        const end = projected[index];
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const angle = Math.atan2(dy, dx) * 180 / Math.PI;
        viewLines.push({
          key: viewLines.length,
          left: calcCenter((start.x + end.x) / 2),
          top: calcCenter((start.y + end.y) / 2),
          width: Math.hypot(dx, dy).toFixed(6) + 'vw',
          color: hexToRgba(line.color),
          lineWidth: line.width,
          dotted: line.dottedLine,
          transform: 'translate(-50%, -50%) rotate(' + angle.toFixed(3) + 'deg)'
        });
      }
    });
    const viewAvatars = (territoryCenters || []).map((center, index) => {
      const point = project(center);
      return {
        key: index,
        left: calcCenter(point.x),
        top: calcCenter(point.y),
        avatarUrl: center.avatarUrl,
        border: center.border
      };
    });
    this.setData({ viewCells, viewLines, viewAvatars });
  },
  toggleRun() {
    if (this.requireLogin()) return;
    if (this.uploading || this.openingResult) return;
    if (this.running) {
      this.pauseRun();
      return;
    }
    if (this.summary || this.pendingRun) {
      this.endRun();
      return;
    }
    this.startRun();
  },
  pauseRun(statusText = '运动已暂停') {
    if (!this.running) return;
    this.reportClaimedCells();
    this.wasRunning = true;
    this.stopRun();
    this.setData({ tracking: false, paused: true, runBtnText: '继续占地', statusText });
  },
  suspendForegroundRun(statusText = '后台定位未开启，离开期间的轨迹未记录') {
    this.pauseRun(statusText);
    this.resumeRunOnShow = true;
  },
  resumeForegroundRun() {
    if (!this.resumeRunOnShow || this.pageHidden || this.locationSettingsOpen) return;
    this.resumeRunOnShow = false;
    this.startRun(false);
  },
  openBackgroundLocationSettings() {
    if (this.locationSettingsOpen) return;
    const unavailable = () => toast('请在小程序右上角菜单的设置中开启后台定位');
    if (typeof wx.openSetting !== 'function') {
      unavailable();
      return;
    }
    const version = this.modeVersion;
    this.locationSettingsOpen = true;
    const finish = () => {
      if (this.modeVersion !== version) return;
      this.locationSettingsOpen = false;
      this.resumeForegroundRun();
    };
    try {
      wx.openSetting({
        success: () => {
          if (this.modeVersion !== version || !this.running || this.data.locationMode !== 'foreground') return;
          this.suspendForegroundRun();
        },
        fail: () => { if (this.modeVersion === version) unavailable(); },
        complete: finish
      });
    } catch (error) {
      unavailable();
      finish();
    }
  },
  discardCurrentRun() {
    if (this.uploading || this.authorizing) return;
    if (this.pendingRun) {
      this.discardPendingRun();
      return;
    }
    if (!this.running && !this.data.paused) return;
    wx.showModal({
      title: '丢弃本次记录？',
      content: '本次轨迹和未上传记录会被清除，已经同步到服务器的格子不会撤销。',
      confirmText: '丢弃',
      confirmColor: '#3D82F6',
      success: ({ confirm }) => {
        if (!confirm) return;
        this.wasRunning = false;
        this.stopRun();
        this.resetCellReporter();
        this.runPoints = [];
        this.liveElevation = new ElevationGain();
        this.distance = 0;
        this.elapsed = 0;
        this.movingElapsed = 0;
        this.newCells = 0;
        this.stolenCells = 0;
        this.completedDwell = false;
        this.runClaimedKeys = {};
        this.initRun(this.data.testMode, false);
      }
    });
  },
  requireLogin() {
    if (!this.data.needLogin) return false;
    if (!this.authorizing) toast('请先微信登录');
    return true;
  },
  async loginWithWeChat() {
    if (!this.data.needLogin || this.data.testMode || this.authorizing) return;
    const version = this.modeVersion;
    this.authorizing = true;
    this.setData({ authorizing: true, statusText: '正在登录微信' });
    try {
      const { playerId, nickname, avatarUrl } = await api.login();
      if (version !== this.modeVersion) return;
      const previous = store.getProfile(false);
      if (previous.playerId !== playerId) this.profilePromptShown = false;
      const keepLocal = previous.playerId === playerId;
      const serverAvatarUrl = api.avatarURL(avatarUrl);
      const profile = store.saveProfile({
        nickname: nickname || (keepLocal ? previous.nickname || '' : ''),
        avatarUrl: serverAvatarUrl || (keepLocal ? previous.avatarUrl || '' : ''),
        authorized: true,
        playerId
      }, false);
      this.setData({
        needLogin: false, nickname: profile.nickname || '', avatarUrl: profile.avatarUrl || '',
        internalModeAllowed: isInternalModePlayer(playerId),
        ...(this.pendingRun ? {
          statusText: '有一条待上传战绩', runBtnText: '重试上传', canDiscardRun: true
        } : this.data.outsideCity ? {
          statusText: '当前位置不在' + this.data.cityName + '，可查看榜单', runBtnText: '当前城市不可占地'
        } : { statusText: '准备出发' })
      });
      this.loadPreferences();
      this.loadSeason();
      this.refreshLatestResult();
      this.buildRender();
      if (this.openProfileSetupIfNeeded(profile)) return;
      this.continueAfterProfileSetup();
    } catch (err) {
      if (version === this.modeVersion) this.setData({
        statusText: '请先微信登录',
        loginError: (err && err.message) || '登录失败，请重试'
      });
    } finally {
      this.authorizing = false;
      if (version === this.modeVersion) this.setData({ authorizing: false });
    }
  },
  async redeemPendingInvite() {
    const token = store.getPendingInvite();
    if (!token || this.data.testMode || this.data.needLogin || this.inviteRedeeming) return;
    const version = this.modeVersion;
    this.inviteRedeeming = true;
    try {
      await api.acceptInvite(token);
      if (version !== this.modeVersion) return;
      store.clearPendingInvite(token);
      this.setData({ friendNotice: '已通过分享链接添加好友' });
      this.loadFriendRanks();
    } catch (err) {
      if (version !== this.modeVersion) return;
      if (err && err.statusCode === 400) store.clearPendingInvite(token);
      this.setData({ friendNotice: (err && err.message) || '添加好友失败，请稍后重试' });
    } finally {
      this.inviteRedeeming = false;
    }
  },
  async prepareInvite() {
    if (this.data.testMode || this.data.needLogin) return '';
    if (this.inviteToken) return this.inviteToken;
    if (this.invitePreparing) return this.inviteRequest;
    const version = this.modeVersion;
    this.invitePreparing = true;
    this.inviteRequest = api.createInvite().then(({ result }) => {
      if (version !== this.modeVersion) return '';
      if (!result || typeof result.token !== 'string') throw new Error('邀请链接生成失败，请稍后重试');
      this.inviteToken = result.token;
      return result.token;
    }).catch(err => {
      if (version === this.modeVersion) {
        this.setData({ friendNotice: (err && err.message) || '邀请链接生成失败，请稍后重试' });
      }
      return '';
    }).finally(() => {
      this.invitePreparing = false;
      this.inviteRequest = null;
    });
    return this.inviteRequest;
  },
  inviteShareCard() {
    const fallback = { title: '来抢地盘Pro和我一起占地', path: '/pages/run/run' };
    if (this.inviteToken) {
      return Object.assign({}, fallback, { path: '/pages/run/run?invite=' + this.inviteToken });
    }
    return Object.assign({}, fallback, {
      promise: this.prepareInvite().then(token => token ? Object.assign({}, fallback, {
        path: '/pages/run/run?invite=' + token
      }) : fallback)
    });
  },
  openAuthSheet() {
    if (this.data.needLogin || this.data.testMode || this.authorizing || this.running) return;
    this.setData({ editingProfile: true, profileGatePending: false, avatarPath: '', draftNickname: this.data.nickname, loginError: '' });
  },
  openProfileSetupIfNeeded(profile) {
    if (this.data.testMode || this.data.needLogin || this.profilePromptShown) return false;
    if (profile && profile.nickname && profile.avatarUrl) return false;
    this.profilePromptShown = true;
    this.profileGatePending = true;
    this.setData({
      editingProfile: true, profileGatePending: true,
      avatarPath: '', draftNickname: (profile && profile.nickname) || '', loginError: ''
    });
    return true;
  },
  continueAfterProfileSetup() {
    if (this.data.testMode || this.data.needLogin) return;
    this.profileGatePending = false;
    if (this.pendingRun) this.setData({ runBtnText: '重试上传', statusText: '有一条待上传战绩', canDiscardRun: true });
    this.locateCurrent(false);
    this.loadTerritory();
    if (this.data.tab === 'city') this.loadCityRanks();
    if (this.data.tab === 'friend') this.loadFriendRanks();
    this.loadSeason();
    this.redeemPendingInvite();
  },
  closeProfile() {
    if (this.authorizing) return;
    const continueAfterGate = this.profileGatePending;
    this.profileGatePending = false;
    this.setData({ editingProfile: false, profileGatePending: false, avatarPath: '', draftNickname: '', loginError: '' });
    if (continueAfterGate) this.continueAfterProfileSetup();
  },
  onChooseAvatar(e) {
    const url = e && e.detail && e.detail.avatarUrl;
    if (url) this.setData({ avatarPath: url, loginError: '' });
  },
  async saveRunnerProfile(e) {
    if (this.authorizing || this.data.testMode || this.data.needLogin || !this.data.editingProfile) return;
    const nickname = (e.detail.value.nickname || '').trim();
    const avatarPath = this.data.avatarPath;
    if (!nickname) {
      this.setData({ draftNickname: nickname, loginError: '请填写昵称' });
      return;
    }
    if (!avatarPath && !this.data.avatarUrl) {
      this.setData({ draftNickname: nickname, loginError: '请选择微信头像' });
      return;
    }
    const version = this.modeVersion;
    this.authorizing = true;
    this.setData({ authorizing: true, draftNickname: nickname, loginError: '' });
    try {
      const { playerId } = store.getProfile(false);
      const saved = await api.saveProfile(nickname, avatarPath, playerId);
      if (version !== this.modeVersion) return;
      const profile = store.saveProfile({
        nickname: saved.nickname,
        avatarUrl: api.avatarURL(saved.avatarUrl)
      }, false);
      this.setData({
        editingProfile: false, profileGatePending: false, avatarPath: '', draftNickname: '',
        nickname: profile.nickname, avatarUrl: profile.avatarUrl
      });
      const continueAfterGate = this.profileGatePending;
      this.profileGatePending = false;
      toast('资料已保存');
      this.buildRender();
      if (continueAfterGate) this.continueAfterProfileSetup();
    } catch (err) {
      if (version === this.modeVersion) this.setData({ loginError: (err && err.message) || '保存失败，请重试' });
    } finally {
      this.authorizing = false;
      if (version === this.modeVersion) this.setData({ authorizing: false });
    }
  },
  stopRun() {
    this.pauseRunClock();
    if (this.running && !this.data.testMode && typeof wx.setKeepScreenOn === 'function') {
      wx.setKeepScreenOn({ keepScreenOn: false });
    }
    this.running = false;
    this.resetClaimProgress();
    this.resumeRunOnShow = false;
    this.stopCellReportTimer();
    if (this.stopTracking) this.stopTracking();
    this.stopTracking = null;
    clearTimeout(this.locationGapTimer);
    this.lastPoint = null;
    this.runTracking.reset();
  },
  resetRunClock() {
    this.stopRunClockTimer();
    this.runClockElapsedMs = 0;
    this.runClockStartedAt = 0;
  },
  stopRunClockTimer() {
    if (!this.runClockTimer) return;
    clearInterval(this.runClockTimer);
    this.runClockTimer = null;
  },
  startRunClock() {
    if (this.data.testMode) return;
    if (!this.runClockStartedAt) this.runClockStartedAt = Date.now();
    this.stopRunClockTimer();
    this.runClockTimer = setInterval(() => this.refreshRunClock(), 1000);
    this.refreshRunClock();
  },
  pauseRunClock() {
    if (this.runClockStartedAt) {
      this.runClockElapsedMs = (this.runClockElapsedMs || 0) + Math.max(0, Date.now() - this.runClockStartedAt);
      this.runClockStartedAt = 0;
    }
    this.stopRunClockTimer();
  },
  currentRunElapsedText() {
    const activeMS = this.runClockStartedAt ? Math.max(0, Date.now() - this.runClockStartedAt) : 0;
    return formatElapsedTime(Math.floor(((this.runClockElapsedMs || 0) + activeMS) / 1000));
  },
  refreshRunClock() {
    if (!this.running || this.data.testMode || !this.runClockStartedAt) return;
    this.setData({ elapsedText: this.currentRunElapsedText() });
    this.refreshLiveClaimProgress();
  },
  refreshLiveClaimProgress() {
    if (!this.data.showClaimProgress || !this.runTracking.cellSince) return;
    const remainingMS = Math.max(0, DWELL_MS - (Date.now() - this.runTracking.cellSince));
    const remainingSeconds = Math.ceil(remainingMS / 1000);
    if (remainingSeconds === this.data.claimTimeRemaining) return;
    this.setData({
      statusText: '当前格还需 ' + remainingSeconds + ' 秒或 ' + this.data.claimDistanceRemaining + ' 米',
      claimTimeRemaining: remainingSeconds,
      claimTimePercent: Math.max(0, Math.min(100, Math.round((1 - remainingMS / DWELL_MS) * 100)))
    });
  },
  startRun(requestBackgroundPermission = true) {
    if (this.requireLogin()) return;
    if (!this.data.testMode && this.data.outsideCity) {
      toast('当前位置不在所选城市，仅可查看榜单');
      return;
    }
    if (this.running || this.summary || this.pendingRun || this.pageHidden || this.locationSettingsOpen) return;
    this.running = true;
    this.wasRunning = true;
    if (!this.data.testMode) {
      if (typeof wx.setKeepScreenOn === 'function') wx.setKeepScreenOn({ keepScreenOn: true });
      this.startCellReporter();
    }
    this.setData({
      paused: false,
      tracking: true,
      locationMode: this.data.testMode ? '' : 'starting',
      runBtnText: '暂停',
      statusText: this.data.testMode ? '正在记录位置' : '等待微信定位'
    });
    // 已有当前位置时先占下脚下这格，不等首个定位回调
    if (this.data.testMode && this.runPosition && this.claimHere(this.runPosition)) {
      this.newCells++;
      this.buildRender();
    }
    const stopTracking = loc.startTracking((pt, simulatedSeconds) => this.onPoint(pt, simulatedSeconds), err => {
      console.error('location error', err);
      if (this.pageHidden) {
        this.suspendForegroundRun('定位启动中断，离开期间的轨迹未记录');
        return;
      }
      this.stopRun();
      this.wasRunning = false;
      this.setData({ tracking: false, paused: true, runBtnText: '继续占地', statusText: '定位失败，请检查微信和手机的定位权限' });
      toast('无法定位，请检查定位权限后重试');
    }, {
      mockRoute: this.mockRoute,
      requestBackgroundPermission,
      isVisible: () => !this.pageHidden,
      onMode: (locationMode, error) => {
        if (!this.running) return;
        this.setData({ locationMode });
        if (error) console.warn('background location unavailable', error.errCode || error.errno || error.errMsg);
        if (locationMode === 'foreground' && this.pageHidden) this.suspendForegroundRun();
      },
      onStarted: () => {
        if (!this.running) return;
        this.startRunClock();
      },
      onLocationError: error => {
        this.showLocationInterrupted('定位暂时中断，等待重新定位');
        console.warn('continuous location error', error && (error.errCode || error.errno));
      }
    });
    if (this.running) this.stopTracking = stopTracking;
    else stopTracking();
  },
  claimHere(pt, dwellStartIdx, queueReport = true) {
    const cell = grid.cellOf(pt.latitude, pt.longitude);
    const key = grid.cellKey(cell.row, cell.col);
    if (!this.data.testMode && this.serverCells[key] === 'me') return false;
    const previousOwner = this.data.testMode ? this.cells[key] : this.serverCells[key];
    if (!store.claimCell(this.cells, cell.row, cell.col, 'me')) return false;
    if (previousOwner && previousOwner !== 'me') this.stolenCells = (this.stolenCells || 0) + 1;
    if (!this.runClaimedKeys) this.runClaimedKeys = {};
    this.runClaimedKeys[key] = true;
    if (!this.data.testMode && queueReport) this.queueCellReport(cell, dwellStartIdx);
    return true;
  },
  onPoint(pt, simulatedSeconds) {
    if (!this.running) return;
    const now = Date.now();
    const testMode = this.data.testMode;
    let statusText = '正在记录位置';
    if (testMode) {
      if (this.claimHere(pt)) this.newCells++;
      if (this.lastPoint) {
        this.elapsed += simulatedSeconds;
        this.movingElapsed += simulatedSeconds;
        this.distance += grid.distanceMeters(this.lastPoint, pt);
      }
    } else {
      if (!grid.inCity(pt)) {
        this.stopRun();
        this.wasRunning = false;
        this.setData({ tracking: false, paused: false, runBtnText: '开始占地', statusText: '当前位置不在所选城市服务范围' });
        toast('当前位置不在所选城市服务范围');
        return;
      }
      const last = this.runPoints[this.runPoints.length - 1];
      if (last && now <= last.timestampMs) return;
      const point = {
        latitude: pt.latitude,
        longitude: pt.longitude,
        timestampMs: now,
        segmentStart: !this.lastPoint,
        accuracy: Number.isFinite(pt.accuracy) ? pt.accuracy : 0
      };
      const prevCell = this.runTracking.cell;
      const prevCellSince = this.runTracking.cellSince;
      if (Number.isFinite(pt.altitude) && pt.verticalAccuracy > 0 && pt.verticalAccuracy <= 10) {
        point.altitude = pt.altitude;
      }
      const sample = this.runTracking.add(point);
      const seconds = (sample.durationMs || 0) / 1000;
      if (this.elapsed + seconds > MAX_RUN_SECONDS) {
        this.endRun();
        return;
      }
      if (sample.initialClaim) point.segmentStart = true;
      this.runPoints.push(point);
      this.liveElevation.add(sample.blocked ? {} : point);
      if (this.runPoints.length === 1 && !this.pageHidden) {
        const elevation = this.liveElevation;
        fetchRunWeather(point).then(weather => {
          if (weather && this.liveElevation === elevation) this.setData({ liveWeather: weather });
        });
      }
      if (this.runTracking.cell && (this.runTracking.cell !== prevCell || this.runTracking.cellSince !== prevCellSince)) {
        this.currentCellStartIdx = this.runPoints.length - 1;
      }
      this.elapsed += seconds;
      this.distance += sample.distance || 0;
      this.movingElapsed += (sample.movingMs || 0) / 1000;
      if (sample.blocked) {
        statusText = sample.blocked;
        this.resetClaimProgress();
      } else {
        const pointCell = grid.cellOf(pt.latitude, pt.longitude);
        const pointKey = grid.cellKey(pointCell.row, pointCell.col);
        const alreadyClaimed = !!(this.runClaimedKeys && this.runClaimedKeys[pointKey]);
        if (alreadyClaimed) {
          if (sample.claimed && !testMode) this.queueCellReport(pointCell, this.currentCellStartIdx);
          statusText = '当前格子已点亮';
          this.resetClaimProgress();
        } else if (sample.claimed) {
          this.completedDwell = true;
          if (this.claimHere(pt, this.currentCellStartIdx, !sample.initialClaim)) this.newCells++;
          statusText = sample.initialClaim ? '第一个格子已点亮' :
            (testMode ? '当前格子已点亮' : '当前格已达标，结算时核算赛季积分');
          this.resetClaimProgress();
        } else {
          statusText = '当前格还需 ' + Math.ceil(sample.remainingMs / 1000) + ' 秒或 ' + sample.remainingMeters + ' 米';
          this.updateClaimProgress(sample);
        }
      }
      clearTimeout(this.locationGapTimer);
      this.locationGapTimer = setTimeout(() => {
        if (this.running) this.showLocationInterrupted('定位已中断，等待重新定位');
      }, MAX_GAP_MS + 1);
    }
    this.lastPoint = pt;
    this.runPosition = { latitude: pt.latitude, longitude: pt.longitude };
    if (!testMode) this.lastRealPosition = this.runPosition;
    this.center = this.runPosition;
    this.setData({
      positionKnown: true,
      statusText,
      distance: Math.round(this.distance),
      distanceKmText: formatDistanceKm(this.distance),
      movingTimeText: formatElapsedTime(this.movingElapsed),
      livePace: this.distance >= 10 && this.movingElapsed > 0
        ? formatElapsedTime(this.movingElapsed * 1000 / this.distance) : '—',
      liveAscent: this.liveElevation.meters,
      liveCalories: estimatedCalories(this.distance),
      elapsedText: testMode ? formatElapsedTime(this.elapsed) : this.currentRunElapsedText()
    });
    this.buildRender();
    if (!testMode) {
      this.loadNearbyCells();
      if (this.runPoints.length >= MAX_RUN_POINTS || this.elapsed >= MAX_RUN_SECONDS) this.endRun();
    }
  },
  showLocationInterrupted(statusText) {
    this.resetClaimProgress();
    this.setData({ statusText });
  },
  updateClaimProgress(sample) {
    const remainingMS = Math.max(0, sample.remainingMs || 0);
    const timeRemaining = Math.ceil(remainingMS / 1000);
    const distanceRemaining = Math.max(0, sample.remainingMeters || 0);
    this.setData({
      showClaimProgress: true,
      claimTimePercent: Math.max(0, Math.min(100, Math.round((1 - remainingMS / DWELL_MS) * 100))),
      claimDistancePercent: Math.max(0, Math.min(100, Math.round((1 - distanceRemaining / CELL_CLAIM_DISTANCE_METERS) * 100))),
      claimTimeRemaining: timeRemaining,
      claimDistanceRemaining: distanceRemaining
    });
  },
  resetClaimProgress() {
    if (!this.data.showClaimProgress) return;
    this.setData({
      showClaimProgress: false,
      claimTimePercent: 0,
      claimDistancePercent: 0,
      claimTimeRemaining: 20,
      claimDistanceRemaining: 30
    });
  },
  startCellReporter() {
    if (this.data.testMode) return;
    if (!this.activeRunId) {
      this.activeRunId = newRunId();
      this.reportedCellKeys = {};
      this.unreportedCells = {};
    }
    this.stopCellReportTimer();
    this.cellReportTimer = setInterval(() => this.reportClaimedCells(), CELL_REPORT_INTERVAL_MS);
  },
  stopCellReportTimer() {
    if (!this.cellReportTimer) return;
    clearInterval(this.cellReportTimer);
    this.cellReportTimer = null;
  },
  queueCellReport(cell, dwellStartIdx) {
    if (this.data.testMode || !this.activeRunId) return;
    const key = grid.cellKey(cell.row, cell.col);
    if (this.reportedCellKeys[key] || this.unreportedCells[key]) return;
    const startIdx = Number.isInteger(dwellStartIdx) && dwellStartIdx >= 0 ? dwellStartIdx : 0;
    this.unreportedCells[key] = { row: cell.row, col: cell.col, startIdx };
  },
  reportClaimedCells() {
    if (this.data.testMode || this.data.needLogin || !this.activeRunId) return Promise.resolve(true);
    if (this.cellReportInFlight) return this.cellReportInFlight;
    const keys = Object.keys(this.unreportedCells || {});
    if (!keys.length) return Promise.resolve(true);
    let minStartIdx = this.runPoints.length;
    keys.forEach(key => {
      const entry = this.unreportedCells[key];
      if (entry && entry.startIdx < minStartIdx) minStartIdx = entry.startIdx;
    });
    const points = this.runPoints.slice(Math.max(0, minStartIdx));
    if (points.length < 2) return Promise.resolve(true);
    const runId = this.activeRunId;
    const version = this.modeVersion;
    const request = api.reportCells({ runId, city: grid.getCity().code, points }).then(({ playerId, result }) => {
      if (this.activeRunId !== runId || version !== this.modeVersion) return true;
      this.applyPlayer(playerId);
      const reported = (result && Array.isArray(result.reportedCells) && result.reportedCells.length)
        ? result.reportedCells
        : [];
      reported.forEach(cell => {
        const key = grid.cellKey(cell.row, cell.col);
        delete this.unreportedCells[key];
        this.reportedCellKeys[key] = true;
        this.serverCells[key] = 'me';
      });
      if (result && typeof result.area === 'number') this.setShareArea(result.area);
      if (this.running && this.runTracking.cell && this.serverCells[this.runTracking.cell] === 'me') {
        this.setData({ statusText: '当前格子已占领' });
      }
      this.buildRender();
      return true;
    }).catch(() => false);
    this.cellReportInFlight = request.finally(() => {
      if (this.activeRunId === runId) this.cellReportInFlight = null;
    });
    return this.cellReportInFlight;
  },
  async flushClaimedCells() {
    if (this.cellReportInFlight) await this.cellReportInFlight;
    while (!this.data.testMode && !this.data.needLogin && this.activeRunId) {
      const before = Object.keys(this.unreportedCells || {}).length;
      if (!before) break;
      const reported = await this.reportClaimedCells();
      const after = Object.keys(this.unreportedCells || {}).length;
      if (!reported || after >= before) break;
    }
  },
  resetCellReporter() {
    this.stopCellReportTimer();
    this.activeRunId = null;
    this.reportedCellKeys = {};
    this.unreportedCells = {};
    this.cellReportInFlight = null;
  },
  onRegionChange(e) {
    if (e.type === 'end' && e.causedBy !== 'update' && e.detail && e.detail.centerLocation) {
      this.focusCell = null;
      this.center = e.detail.centerLocation;
      this.scale = clampMapScale(e.detail.scale || this.scale);
      this.buildRender();
      this.loadNearbyCells();
    }
  },
  recenterNativeMap(position) {
    if (!this.data.showNativeMap || !position || typeof wx.createMapContext !== 'function') return;
    const mapContext = wx.createMapContext('city-map', this);
    if (mapContext && typeof mapContext.moveToLocation === 'function') {
      mapContext.moveToLocation({ latitude: position.latitude, longitude: position.longitude });
    }
  },
  onMapError() {
    if (!this.data.showNativeMap) return;
    if (!this.mapRetryCount) {
      this.mapRetryCount = 1;
      const version = this.modeVersion;
      this.setData({ showNativeMap: false, mapLoadFailed: false });
      if (this.mapRetryTimer) clearTimeout(this.mapRetryTimer);
      this.mapRetryTimer = setTimeout(() => {
        if (version !== this.modeVersion) return;
        this.mapRetryTimer = null;
        this.setData({ showNativeMap: true });
        this.buildRender();
      }, 350);
      return;
    }
    if (!this.focusCell) this.center = this.runPosition || this.center;
    this.setData({
      showNativeMap: false,
      mapLoadFailed: true,
      mapStatus: '地图底图加载失败，当前显示网格视图'
    });
    this.buildRender();
    if (!this.data.testMode) toast('底图加载失败，已切换到网格视图');
  },
  retryNativeMap() {
    if (!supportsNativeMap()) return;
    this.mapRetryCount = 0;
    this.setData({ showNativeMap: true, mapLoadFailed: false, mapStatus: '' });
    this.buildRender();
  },
  changeColor() {
    const previous = store.getProfile(this.data.testMode);
    const next = ((this.data.colorIndex || 0) + 1) % colors.BASE_COLOR_COUNT;
    this.applyPreferences({ colorIndex: next });
    this.savePreferences({ colorIndex: next }, previous);
  },
  stopPropagation() {},
  openColorPicker() {
    const index = Number.isInteger(this.data.colorIndex) ? this.data.colorIndex : 0;
    this.setData({
      showColorPicker: true,
      colorPickerScrollIntoView: 'color-option-' + index
    });
  },
  closeColorPicker() {
    this.setData({ showColorPicker: false });
  },
  async loadWallet(action, skin) {
    if (this.data.testMode || this.data.needLogin || this.data.walletBusy) return;
    const version = this.modeVersion;
    this.setData({ walletBusy: true, walletError: '' });
    try {
      const { playerId, result } = await api.wallet(action, skin);
      if (version !== this.modeVersion || playerId !== api.getSessionPlayerId()) return;
      const skins = colors.colorChoices().slice(colors.BASE_COLOR_COUNT).map(item => ({
        ...item, owned: result.owned.includes(item.index)
      }));
      this.setData({ wallet: { ...result, skins } });
      return result;
    } catch (err) {
      if (version !== this.modeVersion) return;
      this.setData({ walletError: err.message || '积分读取失败' });
      if (action) toast(err.message || '操作失败，请重试');
    } finally {
      if (version === this.modeVersion) this.setData({ walletBusy: false });
    }
  },
  refreshWallet() {
    this.loadWallet();
  },
  checkIn() {
    this.loadWallet('checkin');
  },
  redeemSkin(e) {
    const version = this.modeVersion;
    const playerId = api.getSessionPlayerId();
    const index = Number(e.currentTarget.dataset.index);
    const wallet = this.data.wallet;
    const skin = wallet && wallet.skins.find(item => item.index === index);
    if (!skin || this.data.walletBusy) return;
    if (skin.owned) {
      this.selectColor(e);
      return;
    }
    wx.showModal({
      title: '兑换占领皮肤',
      content: '使用 ' + wallet.skinPrice + ' 积分兑换「' + skin.name + '」？',
      success: async ({ confirm }) => {
        if (!confirm || version !== this.modeVersion || playerId !== api.getSessionPlayerId()) return;
        const result = await this.loadWallet('redeem', index);
        if (result) toast('兑换成功，可以使用该皮肤');
      }
    });
  },
  selectColor(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= colors.PALETTE.length) return;
    if (index >= colors.BASE_COLOR_COUNT && !this.data.testMode &&
        !(this.data.wallet && this.data.wallet.owned.includes(index))) {
      toast('请在积分皮肤中兑换');
      return;
    }
    const previous = store.getProfile(this.data.testMode);
    this.setData({ colorIndex: index, showColorPicker: false });
    this.applyPreferences({ colorIndex: index });
    this.savePreferences({ colorIndex: index }, previous);
  },
  toggleAvatarOnGrid(e) {
    const checked = e && e.detail && typeof e.detail.value === 'boolean' ? e.detail.value : !this.data.showAvatarOnGrid;
    const previous = store.getProfile(this.data.testMode);
    this.applyPreferences({ showAvatarOnGrid: checked });
    this.savePreferences({ showAvatarOnGrid: checked }, previous);
    if (checked && !this.data.avatarUrl) toast('个人资料还没有头像，保存头像后即可显示');
  },
  rivalGrab() {
    if (!this.data.testMode || this.summary) return;
    const res = mock.grabNearby(this.cells, this.center, 2);
    this.buildRender();
    toast(res.who.name + '抢了 ' + res.changed + ' 格');
  },
  endRun() {
    if (this.openingResult || this.uploading) return;
    if (this.summary) {
      this.openResult();
      return;
    }
    this.wasRunning = false;
    this.stopRun();
    this.setData({ paused: false });
    if (this.data.testMode) {
      this.saveTestRun();
      this.openResult();
      return;
    }
    if (!this.pendingRun && this.distance < 1 && !this.completedDwell) {
      this.runPoints = [];
      this.liveElevation = new ElevationGain();
      this.elapsed = 0;
      this.movingElapsed = 0;
      this.resetCellReporter();
      this.setData({
        tracking: false, paused: false, runBtnText: '开始占地',
        distanceKmText: formatDistanceKm(0), elapsedText: '00:00', ...EMPTY_LIVE_METRICS,
        statusText: '同一格停留满 20 秒或移动满 30 米即可点亮'
      });
      return;
    }
    this.uploadRun();
  },
  async uploadRun() {
    if (!this.pendingRun) {
      this.pendingRun = {
        run: {
          runId: this.activeRunId || newRunId(),
          city: grid.getCity().code,
          points: this.runPoints.slice()
        }
      };
    }
    const pending = this.pendingRun;
    const version = this.modeVersion;
    this.uploading = true;
    this.setData({ tracking: false, paused: false, runBtnText: '正在上传', statusText: '正在同步占地战绩', canDiscardRun: false });
    try {
      store.savePendingRun(pending);
      if (this.activeRunId === pending.run.runId) await this.flushClaimedCells();
      const points = pending.run.points.map(({ altitude, ...point }) => point);
      const { playerId, result } = await api.submitRun({ ...pending.run, points }, id => {
        if (pending.playerId && pending.playerId !== id) throw new Error('请切回提交该战绩时使用的微信账号');
        if (version !== this.modeVersion) throw new Error('占地页面已关闭');
        if (!pending.playerId) {
          pending.playerId = id;
          store.savePendingRun(pending);
        }
      });
      const lastPoint = pending.run.points[pending.run.points.length - 1];
      const weather = lastPoint && Date.now() - lastPoint.timestampMs < 10 * 60 * 1000
        ? await fetchRunWeather(lastPoint) : null;
      const summary = Object.assign({}, result, {
        weather, ascentMeters: elevationGain(pending.run.points),
        playerId, testMode: false, cityName: this.data.cityName, color: this.myColor,
        time: formatTime(new Date(result.settledAtMs)),
        stolenCells: Math.min(this.stolenCells || 0, result.newCells || 0),
        snapshotCells: this.buildRunTerritorySnapshot()
      });
      store.saveSyncedRun(summary);
      store.clearPendingRun(pending.run.runId);
      this.resetCellReporter();
      if (version !== this.modeVersion) return;
      this.pendingRun = null;
      this.summary = summary;
      this.setData({ statusText: '已结算', runBtnText: '查看结果' });
      app.globalData.lastRun = summary;
      this.refreshLatestResult();
      this.openResult();
    } catch (err) {
      if (version !== this.modeVersion) return;
      this.setData({ statusText: err.message || '战绩待上传', runBtnText: '重试上传', canDiscardRun: true });
    } finally {
      this.uploading = false;
    }
  },
  discardPendingRun() {
    if (!this.pendingRun || this.uploading || this.data.testMode) return;
    const pending = this.pendingRun;
    wx.showModal({
      title: '清除待上传战绩',
      content: '清除后将无法再次上传这条本地战绩。',
      success: ({ confirm }) => {
        if (!confirm || this.pendingRun !== pending || this.uploading) return;
        try {
          store.clearPendingRun(pending.run.runId);
          this.initRun(false);
        } catch (err) {
          toast('清除失败，请重试');
        }
      }
    });
  },
  openResult() {
    this.openingResult = true;
    wx.navigateTo({
      url: '/pages/result/result' + (this.data.testMode ? '?mode=test' : ''),
      fail: () => {
        this.openingResult = false;
        toast('结算已保存，请重试打开结果');
      }
    });
  },
  viewLatestResult() {
    if (!this.latestResult) return;
    const mode = this.data.testMode ? '&mode=test' : '&city=' + encodeURIComponent(this.cityContext.code);
    wx.navigateTo({ url: '/pages/result/result?source=history' + mode });
  },
  openShareDetail() {
    if (this.data.latestResult) {
      this.viewLatestResult();
      return;
    }
    toast('完成一次占地后可查看详细战绩');
  },
  openMyCells() {
    wx.navigateTo({ url: '/pages/my-cells/my-cells' });
  },
  showFeatureComingSoon() {
    toast('功能开发中');
  },
  openPrivacyGuide() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },
  openTutorial() {
    try {
      wx.setStorageSync(TUTORIAL_SEEN_KEY, 1);
    } catch (error) {
      // 本地缓存不可用时仍允许打开教程。
    }
    this.setData({ tutorialSeen: true });
    wx.navigateTo({ url: '/pages/tutorial/tutorial' });
  },
  simulatePreviewInvite() {
    if (!this.data.previewSimulation) return;
    this.friendRankLimit = Math.min(mock.FRIEND_PAGE_SIZE + 2, this.friendRankLimit + 1);
    this.refreshRanks();
    toast('已模拟邀请一位好友');
  },
  saveTestRun() {
    store.saveCells(this.cells, true);
    const totalCells = store.countCells(this.cells, 'me');
    const nearbyRate = calcNearbyRate(this.cells, this.runPosition || loc.MOCK_START);
    const summary = {
      testMode: true,
      distance: Math.round(this.distance),
      durationMs: Math.round(this.elapsed * 1000),
      movingDurationMs: Math.round(this.movingElapsed * 1000),
      newCells: this.newCells,
      stolenCells: Math.min(this.stolenCells || 0, this.newCells || 0),
      totalCells,
      area: totalCells * grid.CELL_AREA_M2,
      nearbyRate,
      cityName: this.data.cityName,
      color: this.myColor,
      time: formatTime(new Date()),
      settledAtMs: Date.now(),
      snapshotCells: this.buildRunTerritorySnapshot()
    };
    this.summary = summary;
    this.setData({ tracking: false, paused: false, statusText: '已结算', runBtnText: '查看结果' });
    const profile = store.getProfile(true);
    store.saveProfile({
      bestCells: Math.max(profile.bestCells || 0, totalCells),
      totalDistance: (profile.totalDistance || 0) + summary.distance
    }, true);
    store.pushRun(summary, true);
    app.globalData.lastRun = summary;
    this.refreshLatestResult();
  },
  buildRunTerritorySnapshot() {
    const cityCode = grid.getCity().code;
    const merged = this.data.testMode ? this.cells : Object.assign({}, this.serverCells, this.cells);
    const claimedMap = this.runClaimedKeys || {};
    const newly = [];
    const owned = [];
    Object.keys(merged || {}).forEach(key => {
      if (merged[key] !== 'me') return;
      const parsed = grid.parseKey(key);
      if (parsed.city !== cityCode || !Number.isFinite(parsed.row) || !Number.isFinite(parsed.col)) return;
      if (claimedMap[key]) newly.push([parsed.row, parsed.col]);
      else owned.push([parsed.row, parsed.col]);
    });
    const focus = newly.length ? newly : owned;
    if (!focus.length) return { newly: [], owned: [] };
    let centerRow = 0;
    let centerCol = 0;
    focus.forEach(([row, col]) => { centerRow += row; centerCol += col; });
    centerRow /= focus.length;
    centerCol /= focus.length;
    const byDistance = (a, b) =>
      Math.hypot(a[0] - centerRow, a[1] - centerCol) - Math.hypot(b[0] - centerRow, b[1] - centerCol);
    newly.sort(byDistance);
    owned.sort(byDistance);
    return { newly: newly.slice(0, 64), owned: owned.slice(0, 96) };
  },
  onShareAppMessage(res) {
    const isInvite = res && res.from === 'button' && res.target && res.target.dataset && res.target.dataset.type === 'invite';
    if (isInvite && !this.data.testMode && !this.data.needLogin) return this.inviteShareCard();
    if (!this.data.needLogin) return app.shareTerritory(this.shareArea, this.data.testMode, this.latestResult);
    return { title: '抢地盘Pro', path: '/pages/run/run' };
  }
});

function getAppVersion() {
  try {
    const { miniProgram } = wx.getAccountInfoSync();
    if (miniProgram && miniProgram.envVersion === 'release' && typeof miniProgram.version === 'string') {
      return miniProgram.version.trim() || config.APP_BUILD_VERSION;
    }
  } catch (error) {
    // 部分预览环境不支持此接口。
  }
  return config.APP_BUILD_VERSION;
}

// 微信真机/开发者工具提供原生 <map>；WorkBuddy 网页预览容器不提供，改用网格视图兜底
function supportsNativeMap() {
  return typeof wx.createSelectorQuery === 'function';
}
function isPreviewRuntime() {
  return typeof wx !== 'undefined' && (
    typeof wx.createSelectorQuery !== 'function' ||
    typeof wx.login !== 'function'
  );
}
function isInternalModePlayer(playerId) {
  const id = Number(playerId);
  return Number.isInteger(id) && id >= 1 && id <= 4;
}
function calcCenter(offsetVw) {
  return 'calc(50% ' + (offsetVw >= 0 ? '+ ' : '- ') + Math.abs(offsetVw).toFixed(6) + 'vw)';
}
function hexToRgba(hex) {
  const v = parseInt(hex.slice(1, 7), 16);
  const a = hex.length >= 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1;
  return 'rgba(' + ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255) + ',' + a + ')';
}
function toast(title) {
  if (typeof wx.showToast === 'function') wx.showToast({ title, icon: 'none' });
}
function newRunId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}
function scaledMarkerSize(baseSize, scale, minSize, maxSize) {
  const ratio = Math.pow(2, (Number(scale) || 16) - 16);
  return Math.max(minSize, Math.min(maxSize, Math.round(baseSize * ratio)));
}
function clampMapScale(scale) {
  const value = Number(scale);
  if (!Number.isFinite(value)) return 16;
  return Math.max(MIN_MAP_SCALE, Math.min(20, value));
}
function formatDistanceKm(distanceMeters) {
  return (Math.max(0, Number(distanceMeters) || 0) / 1000).toFixed(3);
}
function formatElapsedTime(elapsedSeconds) {
  const total = Math.max(0, Math.floor(Number(elapsedSeconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = value => String(value).padStart(2, '0');
  return hours > 0 ? hours + ':' + two(minutes) + ':' + two(seconds) : two(minutes) + ':' + two(seconds);
}
function calcNearbyRate(cells, center) {
  const c = grid.cellOf(center.latitude, center.longitude);
  const radius = 10;
  let mine = 0;
  let total = 0;
  for (let r = c.row - radius; r <= c.row + radius; r++) {
    for (let col = c.col - radius; col <= c.col + radius; col++) {
      if ((r - c.row) ** 2 + (col - c.col) ** 2 > radius ** 2) continue;
      total++;
      if (cells[grid.cellKey(r, col)] === 'me') mine++;
    }
  }
  return Math.round(mine * 1000 / total) / 10;
}
function formatTime(d) {
  const p = n => (n < 10 ? '0' : '') + n;
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
