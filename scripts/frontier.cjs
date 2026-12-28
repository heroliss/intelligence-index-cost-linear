const { validateRows, slimDerivedBase } = require('./normalize.cjs');
const { FRONTIER_SUITES, frontierScore, attachPeerRanks } = require('../modules/benchmarks.mjs');

function buildFrontierModels(models) {
  const candidates = [];
  for (const model of models || []) {
    const frontierIndex = frontierScore(model?.frontierScores);
    if (frontierIndex === null || !Number.isFinite(model?.intelligenceIndex)) continue;
    candidates.push({
      ...slimDerivedBase(model),
      frontierIndex,
      intelligenceIndex: frontierIndex,
      aaIndex: Number(model.intelligenceIndex.toFixed(2)),
      coreCount: FRONTIER_SUITES.length,
      frontierScores: model.frontierScores
    });
  }
  if (candidates.length) validateRows(candidates, 1, 'frontier-model');
  return attachPeerRanks(candidates, 'frontierRank');
}

module.exports = { buildFrontierModels };
