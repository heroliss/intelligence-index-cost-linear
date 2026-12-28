// One definition for the updater, the methodology panel and the charts.
// A score represents a benchmark percentage, not a probability of user success.
export const FRONTIER_VERSION = '2.0';
export const FRONTIER_SUITES = Object.freeze([
  {key: 'gdpPdf', name: 'GDP.pdf 1.1', zh: '文档交付', en: 'Documents', weight: 0.25},
  {key: 'frontierCode', name: 'FrontierCode-AA 2.0', zh: '软件工程', en: 'Software', weight: 0.125},
  {key: 'terminal4', name: 'Terminal-Bench 4.1', zh: '终端操作', en: 'Terminal', weight: 0.125},
  {key: 'physics', name: 'FrontierPhysics', zh: '前沿物理', en: 'Physics', weight: 0.125},
  {key: 'science', name: 'Terminal-Bench-Science', zh: '科学计算', en: 'Scientific computing', weight: 0.125},
  {key: 'hleDiamond', name: 'HLE-Diamond', zh: '跨学科推理', en: 'Reasoning', weight: 0.25}
].map(Object.freeze));

export function frontierScore(scores) {
  let total = 0;
  for (const {key, weight} of FRONTIER_SUITES) {
    const score = scores?.[key];
    if (!Number.isFinite(score) || score < 0 || score > 100) return null;
    total += score * weight;
  }
  return Number(total.toFixed(2));
}

// Equal scores share a rank (1, 1, 3). Display order within a tie is independent
// of rank. Percentiles use the midpoint of the tied positions.
export function rankScores(rows, valueOf = row => row.intelligenceIndex) {
  const ordered = rows.map(row => ({row, value: valueOf(row)}))
    .filter(x => Number.isFinite(x.value)).sort((a, b) => b.value - a.value);
  const ranks = new Map();
  for (let i = 0; i < ordered.length;) {
    let end = i + 1;
    while (end < ordered.length && ordered[end].value === ordered[i].value) end++;
    const mid = (i + end - 1) / 2;
    const percentile = ordered.length === 1 ? 50 : 100 * (1 - mid / (ordered.length - 1));
    for (let j = i; j < end; j++) {
      ranks.set(ordered[j].row.id, {rank: i + 1, percentile, count: ordered.length});
    }
    i = end;
  }
  return ranks;
}

export function attachPeerRanks(rows, key) {
  const aa = rankScores(rows, row => row.aaIndex);
  const other = rankScores(rows);
  for (const row of rows) {
    row.aaRank = aa.get(row.id).rank;
    row[key] = other.get(row.id).rank;
    row.rankDelta = row.aaRank - row[key];
  }
  return rows;
}
