import {rankScores} from './benchmarks.mjs?v=20261228-02';

export const AUTO_BOARD_IDS = ['aa', 'livebench'];
export const HUMAN_BOARD_IDS = ['arenaChat', 'arenaWebdev', 'designArena'];
export const MIN_PEERS = 5;
export const GAP_THRESHOLD = 8;

const mean = values => values.reduce((sum,n) => sum+n,0) / values.length;
const round = n => Number(n.toFixed(1));
const exact = (rec, key) => rec.ranks?.[key]?.exact && Number.isInteger(rec.ranks[key].rank) && rec.ranks[key].rank > 0;

function selectPeers(index, baseById, auto, human) {
  const byFamily = new Map();
  for (const [modelId, rec] of index) {
    const base = baseById?.get(modelId);
    if (base?.deprecated || base?.isUnavailable) continue;
    const pairs = auto.filter(k => exact(rec, k)).length * human.filter(k => exact(rec, k)).length;
    if (!pairs) continue;
    const key = rec.familySlug || modelId;
    const old = byFamily.get(key);
    const aa = exact(rec, 'aa') ? rec.ranks.aa.rank : Infinity;
    // The most comparable effort represents a family. AA rank and a stable
    // ID break ties. Filters are applied later, so typing cannot change gaps.
    if (!old || pairs > old.pairs || (pairs === old.pairs && (aa < old.aa || (aa === old.aa && modelId < old.modelId)))) {
      byFamily.set(key, {id:modelId, modelId, rec, base, aa, pairs, results: new Map()});
    }
  }
  return [...byFamily.values()];
}

function entries(group, peer) {
  return group.flatMap(boardId => {
    const values = peer.results.get(boardId);
    if (!values?.length) return [];
    const info = peer.rec.ranks[boardId];
    return [{
      boardId, rank: info.rank, exact: true, score: info.score,
      pct: mean(values.map(v => v.percentile)),
      cohortN: Math.min(...values.map(v => v.count)),
      comparisons: values.map(({against, rank, count}) => ({against, rank, count}))
    }];
  });
}

// For each automated / preference pair, both percentiles use the SAME
// intersection of evaluated families. A large board or a lone observation
// cannot manufacture a higher percentile. No interval is inferred here.
export function computeOrgDivergence(orgBoards, orgRankIndex, baseById, filterFn = null) {
  const ids = new Set((Array.isArray(orgBoards) ? orgBoards : []).map(b => b.id));
  const auto = AUTO_BOARD_IDS.filter(k => ids.has(k));
  const human = HUMAN_BOARD_IDS.filter(k => ids.has(k));
  const peers = selectPeers(orgRankIndex instanceof Map ? orgRankIndex : [], baseById, auto, human);
  const cohorts = [];
  for (const a of auto) for (const h of human) {
    const both = peers.filter(p => exact(p.rec,a) && exact(p.rec,h));
    if (both.length < MIN_PEERS) continue;
    cohorts.push({auto:a, human:h, count:both.length});
    for (const [key, against] of [[a,h],[h,a]]) {
      const ranks = rankScores(both, p => -p.rec.ranks[key].rank);
      for (const peer of both) {
        if (!peer.results.has(key)) peer.results.set(key,[]);
        peer.results.get(key).push({...ranks.get(peer.modelId),against});
      }
    }
  }

  const rows = [];
  for (const peer of peers) {
    const {modelId, rec, base} = peer;
    if (!peer.results.size || (filterFn && !filterFn({modelId, rec, base}))) continue;
    const autoEntries = entries(auto, peer);
    const humanEntries = entries(human, peer);
    const all = [...autoEntries,...humanEntries].sort((a,b) => b.pct - a.pct);
    const avgGroup = keys => mean(keys.flatMap(key => (peer.results.get(key) || []).map(v => v.percentile)));
    const autoPct = avgGroup(auto), humanPct = avgGroup(human);
    const gap = round(humanPct - autoPct);
    let kind = 'balanced';
    if (gap >= GAP_THRESHOLD) kind = 'human';
    else if (gap <= -GAP_THRESHOLD) kind = 'auto';
    else if (autoPct >= 68 && humanPct >= 68 && all.length >= 3) kind = 'consensus';
    rows.push({
      modelId, familySlug: rec.familySlug || null, name: rec.name, shortName: rec.shortName || rec.name,
      creator: rec.creator, creatorColor: rec.creatorColor, cost: rec.cost ?? base?.cost ?? null,
      isOpenWeights: !!base?.isOpenWeights, autoPct: round(autoPct), humanPct: round(humanPct),
      overallPct: round((humanPct + autoPct) / 2), gap, absGap: Math.abs(gap),
      pctSpread: round(all[0].pct - all.at(-1).pct), coveredCount: all.length,
      autoEntries, humanEntries, bestOrg: all[0], worstOrg: all.at(-1), kind
    });
  }
  rows.sort((a,b) => b.absGap - a.absGap || b.overallPct - a.overallPct || a.modelId.localeCompare(b.modelId));
  const byKind = kind => rows.filter(r => r.kind === kind);
  const consensus = byKind('consensus').sort((a,b) => b.overallPct - a.overallPct || a.absGap - b.absGap);
  return {
    rows, cohorts, topHumanFavorite: byKind('human')[0] || null, topHardSpecialist: byKind('auto')[0] || null,
    topConsensus: consensus[0] || null,
    counts: {all: rows.length, human: byKind('human').length, auto: byKind('auto').length, consensus: consensus.length}
  };
}
