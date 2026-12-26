const api = require('../../utils/api.js');
const colors = require('../../utils/colors.js');
const grid = require('../../utils/grid.js');
const store = require('../../utils/store.js');
const { seasonView } = require('../../utils/season.js');

Page({
  data: { cityName: '', seasonPrevious: null, latest: 0, loading: false, status: '' },
  onLoad() {
    this.city = grid.getCity();
    this.setData({ cityName: this.city.name });
    this.load();
  },
  async load(number) {
    if (this.data.loading) return;
    this.requested = number;
    this.setData({ loading: true, status: '' });
    try {
      const { playerId, result } = await api.season(this.city.code, number);
      if (this.unloaded || playerId !== api.getSessionPlayerId()) return;
      const myColor = colors.getColor(store.getProfile(false).colorIndex || 0).hex;
      const { seasonPrevious } = seasonView(
        { ...result, previous: number ? result.selected : result.previous }, playerId, this.city, myColor
      );
      this.setData({
        seasonPrevious,
        latest: result.current.number - 1,
        status: seasonPrevious ? '' : number ? '该赛季暂无结算榜' : '暂无已结束的赛季'
      });
    } catch (err) {
      if (!this.unloaded) this.setData({ status: err.message || '历史赛季加载失败' });
    } finally {
      if (!this.unloaded) this.setData({ loading: false });
    }
  },
  changeSeason(e) {
    const number = this.data.seasonPrevious.number + Number(e.currentTarget.dataset.step);
    if (number >= 1 && number <= this.data.latest) this.load(number);
  },
  retry() {
    this.load(this.requested);
  },
  onUnload() {
    this.unloaded = true;
  }
});
