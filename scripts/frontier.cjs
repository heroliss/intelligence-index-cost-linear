const { validateRows, slimDerivedBase } = require('./normalize.cjs');

const FRONTIER_CORE_KEYS = ['gdpPdf', 'frontierCode', 'terminal4', 'critptAgent', 'automation', 'hleDiamond'];
function buildFrontierModels(models) {
  if (!Array.isArray(models)) return [];
  const candidates = [];
  for (const m of models) {
    const fs = m?.frontierScores;
    if (!fs || typeof fs !== 'object') continue;
    const vals = FRONTIER_CORE_KEYS.map(k => fs[k]).filter(v => typeof v === 'number' && Number.isFinite(v));
    if (vals.length < 4) continue;
    const frontierIndex = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
    const aaIndex = Number(m.intelligenceIndex.toFixed(2));
    candidates.push({
      ...slimDerivedBase(m),
      frontierIndex,
      intelligenceIndex: frontierIndex,
      aaIndex,
      indexDelta: Number((frontierIndex - aaIndex).toFixed(2)),
      coreCount: vals.length,
      frontierScores: fs
    });
  }
  const byAa = [...candidates].sort((a, b) => b.aaIndex - a.aaIndex || a.cost - b.cost || a.id.localeCompare(b.id));
  const byFrontier = [...candidates].sort((a, b) => b.frontierIndex - a.frontierIndex || a.cost - b.cost || a.id.localeCompare(b.id));
  const aaRankMap = new Map(byAa.map((m, idx) => [m.id, idx + 1]));
  const frontierRankMap = new Map(byFrontier.map((m, idx) => [m.id, idx + 1]));
  for (const row of candidates) {
    row.aaRank = aaRankMap.get(row.id);
    row.frontierRank = frontierRankMap.get(row.id);
    row.rankDelta = row.aaRank - row.frontierRank;
  }
  if (candidates.length) validateRows(candidates, 1, 'frontier-model');
  return candidates;
}

module.exports = { buildFrontierModels };
