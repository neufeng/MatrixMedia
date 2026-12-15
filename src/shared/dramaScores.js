// 未采集到的数据使用中性占位分，不能作为真实平台指标展示。
const scoreDefaults = Object.freeze({
  heat: 50,
  hits: 50,
  rating: 50,
  nostalgia: 50,
  conflict: 50,
  risk: 0,
});

function defaultScores() {
  return { ...scoreDefaults, defaultKeys: Object.keys(scoreDefaults) };
}

module.exports = { scoreDefaults, defaultScores };
