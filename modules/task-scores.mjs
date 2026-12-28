// The chart, exports and shortlist must use the same task definitions.
// Missing a required part makes the model ineligible for that task.
export const TASK_LENSES = Object.freeze([
  {id: 'codingPair', zh: '编码与终端', en: 'Coding and CLI',
    parts: [['frontierCode', 0.5], ['terminal4', 0.5]]},
  {id: 'researchMix', zh: '资料分析', en: 'Research',
    parts: [['gdpPdf', 0.4], ['hleDiamond', 0.3], ['science', 0.3]]}
].map(({id, zh, en, parts}) => Object.freeze({
  id, zh: '纵轴：' + zh, en: 'Y: ' + en, axisZh: zh + ' · 加权分', axisEn: en + ' · weighted score',
  parts,
  get: row => {
    const input = row.frontierScores;
    if (!parts.every(([key]) => Number.isFinite(input?.[key]))) return null;
    return Number(parts.reduce((sum, [key, weight]) => sum + weight * input[key], 0).toFixed(2));
  }
})));

export const rankByScore = (a, b) => b.intelligenceIndex - a.intelligenceIndex || a.cost - b.cost || a.id.localeCompare(b.id);
export const rankByCost = (a, b) => a.cost - b.cost || rankByScore(a, b);

export function nearestAffordable(rows, top, gap) {
  return rows.filter(row => row.intelligenceIndex + gap >= top.intelligenceIndex - 1e-9)
    .sort(rankByCost)[0];
}
