const { buildModelArenaIndex } = require('./identity.cjs');
const { attachPeerRanks, rankScores } = require('../modules/benchmarks.mjs');
const { preferenceScore, sampleAdjusted, weightedMean, DESIGN_WEIGHTS } = require('../modules/preferences.mjs');
const { loadArenaInputs, buildOrgArenaBoards, rebindBoard, CATEGORIES } = require('./arena-sources.cjs');
const { validateRows, slimDerivedBase, numOrNull } = require('./normalize.cjs');

function mean(...scores) {
  const values = scores.filter(Number.isFinite);
  return values.length ? numOrNull(values.reduce((a, b) => a + b, 0) / values.length, 2) : null;
}

// Preserve the full source denominator before binding a single price to any
// aliases. A sibling with a lower cost or another effort cannot inherit a score.
function observations(rows, source, models, matcher) {
  const records = (rows || []).filter(r => !r.category || r.category === 'overall').map((r, id) => ({
    id, rawName: r.model_name || r.modelName || r.modelId || r.name || r.displayName,
    score: r.rating ?? r.elo, count: r.vote_count ?? r.votes ?? r.battles,
    winRate: numOrNull(r.winRate, 1), avgCostUsd: numOrNull(r.avgCostUsd, 4)
  })).filter(r => r.rawName && Number.isFinite(r.score));
  const stats = rankScores(records, r => r.score);
  const board = rebindBoard({rows: records}, models, matcher);
  const byModel = new Map();
  for (const r of board?.rows || []) {
    if (!r.modelId) continue;
    const pct = stats.get(r.id).percentile;
    byModel.set(r.modelId, {
      ...r, source, elo: numOrNull(r.score, 1), votes: r.count, battles: r.count,
      adjusted: sampleAdjusted(pct, r.count)
    });
  }
  return byModel;
}

function buildHumanArenaModels(models, external = {}) {
  if (!Array.isArray(models) || !models.length) return [];
  const index = buildModelArenaIndex(models);
  const tables = Object.fromEntries([
    ['chat', external.chatRows], ['webdev', external.webdevRows], ['doc', external.docRows],
    ...CATEGORIES.map(cat => [cat, external.designByCat?.[cat]])
  ].map(([key, rows]) => [key, observations(rows, key, models, index)]));
  // AA expert panels are diagnostic dimensions only. Each is ranked within the
  // priced AA cohort, never against an invented absolute Elo baseline.
  const expert = Object.fromEntries(['gdpval','briefcase','aa3d','code2video']
    .map(key => [key, rankScores(models, m => m.expertElo?.[key])]));
  const out = [];
  for (const model of models) {
    const obs = key => tables[key].get(model.id);
    const chat = obs('chat'), webdev = obs('webdev'), doc = obs('doc');
    const design = Object.fromEntries(CATEGORIES.map(k => [k, obs(k)]));
    const designSub = Object.fromEntries(CATEGORIES.map(k => [k, obs(k)?.adjusted ?? null]));
    const visual = weightedMean(designSub, DESIGN_WEIGHTS);
    const {gdpval: gdpvalElo = null, briefcase: briefcaseElo = null, aa3d: aa3dElo = null,
      code2video: code2videoElo = null} = model.expertElo || {};
    const slopVal = model.personality?.slop ?? null;
    const expertPct = k => expert[k].get(model.id)?.percentile;
    const humanScores = {
      chatVibe: chat?.adjusted ?? null,
      rawChatVibe: chat?.adjusted ?? null,
      docCraft: doc?.adjusted ?? null,
      webdev: webdev?.adjusted ?? null,
      designWeb: designSub.website,
      designUi: mean(designSub.uicomponent, designSub.dataviz),
      creativeCraft: mean(designSub.gamedev, designSub.svg),
      deliverable: mean(expertPct('gdpval'), expertPct('briefcase')),
      pureVisual: visual.value,
      spatialMotion: mean(expertPct('aa3d'), expertPct('code2video')),
      antiSlop: slopVal !== null && slopVal >= 0 && slopVal <= 100 ? numOrNull(100 - slopVal, 2) : null
    };
    const {value: humanIndex, coverage} = preferenceScore(humanScores);
    if (humanIndex === null) continue;
    const sources = [];
    if (chat || webdev || doc) sources.push('lmarena');
    if (visual.coverage) sources.push('design-arena');
    const aaIndex = numOrNull(model.intelligenceIndex, 2);
    const arenaRaw = {
      chatElo: chat?.elo ?? null, chatVotes: chat?.votes ?? null,
      docElo: doc?.elo ?? null, docVotes: doc?.votes ?? null,
      webdevElo: webdev?.elo ?? null, webdevVotes: webdev?.votes ?? null,
      designWebElo: design.website?.elo ?? null,
      designWebWinRate: design.website?.winRate ?? null,
      designWebBattles: design.website?.battles ?? null,
      designAvgCostUsd: design.website?.avgCostUsd ?? design.uicomponent?.avgCostUsd ?? null,
      designUiElo: design.uicomponent?.elo ?? null,
      designUiWinRate: design.uicomponent?.winRate ?? null,
      designUiBattles: design.uicomponent?.battles ?? null,
      designDatavizElo: design.dataviz?.elo ?? null,
      designGameElo: design.gamedev?.elo ?? null, designSvgElo: design.svg?.elo ?? null,
      gdpvalElo, briefcaseElo, aa3dElo, code2videoElo, slop: slopVal,
      dimensionCount: [humanScores.chatVibe, humanScores.webdev, visual.value].filter(Number.isFinite).length,
      coverage, designCoverage: visual.coverage,
      familyMatches: Object.keys(tables).filter(k => obs(k)?.matchKind === 'family'),
      sources
    };
    out.push({
      ...slimDerivedBase(model), humanIndex, intelligenceIndex: humanIndex, aaIndex, humanScores, designSub, arenaRaw
    });
  }
  if (out.length) validateRows(out, 1, 'human-arena-model');
  return attachPeerRanks(out, 'humanRank');
}

function fallbackHumanArenas(models, previous, cached = []) {
  const byId = new Map(models.map(m => [m.id, m]));
  const retained = [];
  for (const h of previous?.humanArenaModels || []) {
    const current = byId.get(h.id);
    if (!current || !Number.isFinite(h.humanIndex)) continue;
    const { timeSec: _time, indexDelta: _delta, ...old } = h;
    retained.push({ ...old, ...slimDerivedBase(current), aaIndex: numOrNull(current.intelligenceIndex, 2) });
  }
  if (retained.length) validateRows(retained, 1, 'human-arena-model');
  const arenaBoards = {};
  for (const [key, board] of Object.entries(previous?.orgLeaderboards || {})) {
    if (key !== 'livebench' && board?.rows?.length) arenaBoards[key] = rebindBoard(board, models);
  }
  return {
    humanArenaModels: attachPeerRanks(retained, 'humanRank'),
    lmArenaPublishDate: previous?.lmArenaPublishDate || null,
    arenaBoards, cached
  };
}

async function fetchHumanArenas(models, previous, get) {
  const inputs = await loadArenaInputs(previous, get);
  if (inputs.cached.length === 9 && !previous?.orgLeaderboards?.designArena?.facets) {
    return fallbackHumanArenas(models, previous, inputs.cached);
  }
  const arenaBoards = buildOrgArenaBoards(models, inputs);
  const humanArenaModels = buildHumanArenaModels(models, inputs);
  return { humanArenaModels, lmArenaPublishDate: inputs.lmArenaPublishDate, arenaBoards, cached: inputs.cached };
}

module.exports = { buildHumanArenaModels, fetchHumanArenas, buildOrgArenaBoards, fallbackHumanArenas };
