const { FRONTIER_VERSION, FRONTIER_SUITES, frontierScore } = require('../modules/benchmarks.mjs');
const { preferenceScore, PREFERENCE_VERSION } = require('../modules/preferences.mjs');
const { validateRows } = require('./normalize.cjs');

function check(ok, context) {
  if (!ok) throw new Error('Snapshot rejected: ' + context);
}

// Check the input coverage before joining. A change of AA release may shrink
// the intersection with third parties even when every source is complete.
function verifySnapshot(snapshot, previous) {
  const d = require('../modules/snapshot.mjs').validateSnapshot(snapshot);
  check(d?.schemaVersion === 4 && Number.isFinite(Date.parse(d.updatedAt)), 'version or timestamp');
  check(d.modelIndexVersion && d.codingAgentIndexVersion, 'missing benchmark version');
  check(d.frontierVersion === FRONTIER_VERSION, 'unexpected hard-suite definition');
  check(d.preferenceVersion === PREFERENCE_VERSION, 'unexpected preference definition');
  for (const [key, count, minimum] of [
    ['models', 'modelCount', 50], ['codingAgents', 'codingAgentCount', 5],
    ['frontierModels', 'frontierModelCount', 1], ['humanArenaModels', 'humanArenaCount', 1],
    ['decisionModels', 'decisionCount', 10], ['mediaModels', 'mediaModelCount', 10], ['cyberModels', 'cyberModelCount', 3]
  ]) {
    check(Array.isArray(d[key]) && d[key].length === d[count], key + ' count mismatch');
    validateRows(d[key].slice(), minimum, key);
  }
  for (const kind of ['image', 'video', 'tts']) {
    check(d.mediaModels.filter(m => m.mediaKind === kind).length >= 5, 'missing media track ' + kind);
  }
  for (const [key, version] of [['models', 'modelIndexVersion'], ['codingAgents', 'codingAgentIndexVersion']]) {
    if (previous?.[version] === d[version]) {
      check(d[key].length >= previous[key].length * 0.7, key + ' collapsed within ' + d[version]);
    }
  }
  const base = new Map(d.models.map(m => [m.id, m]));
  const coverage = {};
  for (const {key} of FRONTIER_SUITES) {
    coverage[key] = d.models.filter(m => Number.isFinite(m.frontierScores?.[key])).length;
    check(coverage[key] >= base.size * 0.8, 'low ' + key + ' coverage (' + coverage[key] + '/' + base.size + ')');
  }
  check(d.frontierModels.length >= base.size * 0.75, 'low complete-suite coverage');
  for (const suite of [d.frontierModels, d.humanArenaModels]) {
    for (const row of suite) {
      const source = base.get(row.id);
      check(source && row.cost === source.cost && row.aaIndex === Number(source.intelligenceIndex.toFixed(2)),
        'orphaned or stale derived score for ' + row.id);
      if (suite === d.frontierModels) {
        check(row.frontierIndex === frontierScore(source.frontierScores) && row.frontierIndex === row.intelligenceIndex,
          'hard score mismatch for ' + row.id);
      } else {
        const preference = preferenceScore(row.humanScores);
        check(row.humanIndex === row.intelligenceIndex && row.humanIndex === preference.value &&
          row.arenaRaw?.coverage === preference.coverage, 'preference score mismatch for ' + row.id);
      }
    }
  }
  for (const key of ['livebench', 'arenaChat', 'arenaWebdev', 'designArena', 'arenaDoc', 'arenaAgent']) {
    const board = d.orgLeaderboards?.[key];
    check(board && board.rows.length >= 5 && board.totalCount === board.rows.length, key + ' missing or truncated');
    const ids = new Set();
    let previousRank = 0;
    for (const r of board.rows) {
      check(Number.isFinite(r.score) && Number.isInteger(r.rank) && r.rank > 0 && r.rank >= previousRank, 'invalid rank in ' + key);
      previousRank = r.rank;
      if (!r.modelId) {
        check(r.cost == null, 'unmatched price in ' + key);
        continue;
      }
      check(!ids.has(r.modelId) && base.has(r.modelId) && base.get(r.modelId).cost === r.cost, key + ' inconsistent price or duplicate match');
      ids.add(r.modelId);
    }
    check(ids.size === board.matchedCount, key + ' matched count');
  }
  for (const row of d.unpricedModels || []) check(!base.has(row.id) && !('cost' in row), 'unpriced row entered cost pool');
  return coverage;
}

module.exports = { verifySnapshot };
