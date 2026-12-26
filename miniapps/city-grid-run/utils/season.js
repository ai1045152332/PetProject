const colors = require('./colors.js');

const MEDAL_LABELS = { gold: '金牌', silver: '银牌', bronze: '铜牌' };
const RANK_MEDALS = ['gold', 'silver', 'bronze'];

function dateTime(ms) {
  const date = new Date(ms + 8 * 60 * 60 * 1000);
  const hour = String(date.getUTCHours()).padStart(2, '0');
  const minute = String(date.getUTCMinutes()).padStart(2, '0');
  return date.getUTCFullYear() + '/' + (date.getUTCMonth() + 1) + '/' + date.getUTCDate() + ' ' + hour + ':' + minute;
}

function seasonSummary(season) {
  return { number: season.number, starts: dateTime(season.startsAtMs), ends: dateTime(season.endsAtMs) };
}

function seasonView(data, playerId, city, myColor) {
  const { current, previous, rewards } = data;
  const previousRanks = previous && colors.cityRankRows(previous.ranks, playerId, myColor).map(entry => {
    const medal = RANK_MEDALS[entry.rank - 1] || '';
    return Object.assign({}, entry, { medal, medalLabel: MEDAL_LABELS[medal] || '' });
  });
  return {
    seasonCurrent: seasonSummary(current),
    seasonPrevious: previous ? Object.assign(seasonSummary(previous), { ranks: previousRanks }) : null,
    seasonRewards: rewards.map(reward => Object.assign({}, reward, {
      id: reward.seasonNumber + ':' + reward.city,
      cityLabel: reward.cityName || (reward.city === city.code ? city.name :
        (reward.city === 'beijing' ? '北京市' : '地区 ' + reward.city)),
      medalLabel: MEDAL_LABELS[reward.medal]
    })),
    seasonStatus: ''
  };
}

function emptySeasonView() {
  return { seasonCurrent: null, seasonPrevious: null, seasonRewards: [], seasonStatus: '' };
}

module.exports = { seasonView, emptySeasonView };
