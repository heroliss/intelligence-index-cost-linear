const { validRelease } = require('../chart-math.mjs');
const { getBuffer } = require('./http.cjs');
const { buildModelArenaIndex } = require('./identity.cjs');
const { numOrNull } = require('./normalize.cjs');

const DATASET = 'https://datasets-server.huggingface.co/rows?dataset=lmarena-ai%2Fleaderboard-dataset';
const DESIGN_API = 'https://intelligence.ai/api/leaderboard?arenaType=models&category=';
const CATEGORIES = ['website', 'uicomponent', 'dataviz', 'gamedev', 'svg'];
const SOURCES = [
  ['arenaChat', 'chatRows', 'text_style_control', 'text'],
  ['arenaWebdev', 'webdevRows', 'webdev', 'webdev'],
  ['arenaDoc', 'docRows', 'document_style_control', 'document'],
  ['arenaAgent', 'agentRows', 'agent_capability', 'agent']
];

function normalizeObservation(row) {
  const rating = row?.index_score ?? row?.rating;
  const model_name = row?.model_name?.trim();
  const rank = row?.rank;
  const vote_count = row?.session_count ?? row?.vote_count;
  if (!model_name || !Number.isFinite(rating) || rating <= 0 || !Number.isInteger(rank) || rank < 1
    || !Number.isInteger(vote_count) || vote_count <= 0) throw new Error('Invalid observation or sample size');
  const lower = row.index_score_ci_lower ?? row.rating_lower;
  const upper = row.index_score_ci_upper ?? row.rating_upper;
  return {
    model_name, organization: row.organization, rank, rating: numOrNull(rating, 2), vote_count,
    ...(Number.isFinite(lower) && Number.isFinite(upper) && lower <= rating && rating <= upper
      ? { interval: [numOrNull(lower, 2), numOrNull(upper, 2)] } : {})
  };
}

// The "latest" split concatenates the overall ranking and subject-specific
// leaderboards. Read through the first category boundary, never a fixed Top 60.
async function readOverall(config, get) {
  const rows = [];
  let date;
  for (let offset = 0; offset < 2000; offset += 100) {
    const url = DATASET + '&config=' + encodeURIComponent(config) + '&split=latest&offset=' + offset + '&length=100';
    const data = JSON.parse((await get(url)).toString('utf8'));
    if (!Array.isArray(data?.rows) || data.partial || !data.rows.length) throw new Error('Incomplete page ' + offset);
    for (const item of data.rows) {
      const r = item?.row;
      if (!r || !r.category || item.truncated_cells?.length) throw new Error('Missing category or truncated observation');
      if (r.category !== 'overall') {
        if (!rows.length) throw new Error('Overall ranking missing');
        return { rows, date };
      }
      const day = r.leaderboard_publish_date;
      if (!validRelease(day) || day > new Date().toISOString().slice(0,10) || (date && date !== day)) {
        throw new Error('Mixed or missing publication dates');
      }
      date = day;
      const observation = normalizeObservation(r);
      if (observation.rank !== rows.length + 1 && observation.rank !== rows.at(-1)?.rank) {
        throw new Error('Out-of-order or incomplete leaderboard');
      }
      rows.push(observation);
    }
    if (data.num_rows_total === rows.length || (data.num_rows_total == null && data.rows.length < 100)) return { rows, date };
    if (data.rows.length < 100) throw new Error('Short page');
  }
  throw new Error('Overall leaderboard exceeded page limit');
}

function ensureCoverage(rows, oldCount, minimum) {
  if (rows.length < Math.max(minimum, Math.floor((oldCount || 0) * 0.65))) {
    throw new Error('Suspicious source count ' + rows.length + ' (previous ' + (oldCount || 0) + ')');
  }
}

function oldObservations(board) {
  return (board?.rows || []).map(r => ({
    model_name: r.rawName || r.name, organization: r.creator, rank: r.rank, rating: r.score,
    vote_count: r.sessions ?? r.votes, interval: r.interval
  })).filter(r => r.model_name && Number.isFinite(r.rating));
}

function oldDesign(board, cat) {
  if (cat === 'website') return (board?.rows || []).map(r => ({
    modelId: r.rawName || r.name, elo: r.score, battles: r.battles, winRate: r.winRate, avgCostUsd: r.avgCostUsd
  })).filter(r => r.modelId && Number.isFinite(r.elo));
  return (board?.facets?.[cat] || []).map(([modelId, elo, battles, winRate, avgCostUsd]) =>
    ({ modelId, elo, battles, winRate, avgCostUsd }));
}

async function readDesign(cat, get) {
  const body = JSON.parse((await get(DESIGN_API + cat)).toString('utf8'));
  if (body.success === false || (body.category && body.category !== cat) || !Array.isArray(body.data)) {
    throw new Error('Invalid design leaderboard');
  }
  const ids = new Set();
  return body.data.map(item => {
    if (typeof item?.modelId !== 'string' || !item.modelId || ids.has(item.modelId) ||
        !Number.isFinite(item.elo) || item.elo <= 0 || !Number.isInteger(item.battles) || item.battles <= 0) {
      throw new Error('Invalid design observation');
    }
    ids.add(item.modelId);
    return {
      modelId: item.modelId, elo: numOrNull(item.elo, 1), battles: item.battles,
      winRate: numOrNull(item.winRate, 1), avgCostUsd: numOrNull(item.avgCostUsd, 4)
    };
  });
}

// Scope fallback to the failing upstream table. Rebuild all joins and costs
// against the current priced cohort, also on a fully offline refresh.
async function loadArenaInputs(previous, get = getBuffer) {
  const boards = previous?.orgLeaderboards || {};
  const inputs = { dates: {}, designByCat: {}, cached: [] };
  function warn(key, error) {
    inputs.cached.push(key);
    console.warn(key + ' unavailable, using last valid source rows: ' + error.message);
  }
  const designs = Promise.allSettled(CATEGORIES.map(cat => readDesign(cat, get)));
  // Serial requests avoid bursting the shared dataset service.
  for (const [key, slot, config] of SOURCES) {
    const old = boards[key];
    try {
      const { rows, date } = await readOverall(config, get);
      ensureCoverage(rows, old?.rows?.length, 5);
      if (old?.date && date < old.date) throw new Error('Publication date regressed');
      inputs[slot] = rows;
      inputs.dates[key] = date;
    } catch (error) {
      warn(key, error);
      inputs[slot] = oldObservations(old);
      inputs.dates[key] = old?.date || (key === 'arenaChat' ? previous?.lmArenaPublishDate : null);
    }
  }
  const resolved = await designs;
  CATEGORIES.forEach((cat, i) => {
    const old = oldDesign(boards.designArena, cat);
    try {
      if (resolved[i].status !== 'fulfilled') throw resolved[i].reason;
      ensureCoverage(resolved[i].value, old.length, 5);
      inputs.designByCat[cat] = resolved[i].value;
    } catch (error) {
      warn('design.' + cat, error);
      inputs.designByCat[cat] = old;
    }
  });
  inputs.lmArenaPublishDate = inputs.dates.arenaChat;
  return inputs;
}

// The upstream name and score survive even when an AA price is unavailable.
// A duplicate alias is never allowed to claim the same price twice.
function rebindBoard(board, models, matcher = buildModelArenaIndex(models)) {
  if (!board?.rows?.length) return null;
  const byId = new Map(models.map(m => [m.id, m]));
  const winners = new Map();
  const bindings = board.rows.map((row, i) => {
    const link = row.rawName ? matcher.match(row.rawName) : null;
    const model = link?.model ?? (!row.rawName ? byId.get(row.modelId) : null);
    if (!model) return null;
    const kind = link?.kind || 'direct';
    const priority = (kind === 'direct' ? 2 : 0) + (/\b(?:nvfp4|fp8|fp4|int4|int8|bf16|awq|preview)\b/i.test(row.rawName) ? 0 : 1);
    if ((winners.get(model.id)?.priority ?? -1) < priority) winners.set(model.id, { priority, i });
    return { model, kind };
  });
  const rows = board.rows.map((row, i) => {
    const { modelId: _id, matchKind: _kind, cost: _cost, name, ...rest } = row;
    const ref = bindings[i];
    if (!ref || winners.get(ref.model.id).i !== i) return { ...rest, name: row.rawName || name };
    const { model, kind } = ref;
    return {
      ...rest, name: model.shortName || model.name, creator: model.creator?.name || row.creator,
      modelId: model.id, matchKind: kind, cost: model.cost
    };
  });
  return { ...board, totalCount: rows.length, matchedCount: winners.size, rows };
}

function buildOrgArenaBoards(models, inputs = {}) {
  const index = buildModelArenaIndex(models);
  const out = {};
  for (const [key, slot, config, page] of SOURCES) {
    const ordered = [...(inputs[slot] || [])].filter(r => (!r.category || r.category === 'overall') &&
      (r.model_name || r.name) && Number.isFinite(r.rating)).sort((a, b) => (a.rank - b.rank) || b.rating - a.rating);
    if (!ordered.length) continue;
    const rows = ordered.map((r, i) => ({
      rank: r.rank || i + 1, rawName: r.model_name || r.name,
      ...(r.organization ? {creator: r.organization} : {}),
      score: numOrNull(r.rating, 2),
      ...(Number.isFinite(r.vote_count) ? { [key === 'arenaAgent' ? 'sessions' : 'votes']: r.vote_count } : {}),
      ...(r.interval ? { interval: r.interval } : {})
    }));
    out[key] = rebindBoard({
      date: inputs.dates?.[key] ?? inputs.lmArenaPublishDate ?? null,
      sourceUrl: 'https://arena.ai/leaderboard/' + page, config, rows
    }, models, index);
  }
  const design = inputs.designByCat || {};
  if (design.website?.length) {
    const extras = CATEGORIES.slice(1);
    const facets = Object.fromEntries(extras.map(cat => [cat, (design[cat] || [])
      .map(r => [r.modelId, r.elo, r.battles, r.winRate, r.avgCostUsd])
      .sort((a, b) => a[0].localeCompare(b[0]))]));
    const lookups = extras.map(cat => [cat, new Map(facets[cat].map(([id, score]) => [id, score]))]);
    const sorted = [...design.website].sort((a, b) => b.elo - a.elo);
    let rank = 0;
    const rows = sorted.map((r, i) => {
      if (r.elo !== sorted[i - 1]?.elo) rank = i + 1;
      const suites = { website: Math.round(r.elo) };
      for (const [cat, map] of lookups) if (map.has(r.modelId)) suites[cat] = Math.round(map.get(r.modelId));
      return { rank, rawName: r.modelId, score: r.elo, winRate: r.winRate, battles: r.battles, avgCostUsd: r.avgCostUsd, suites };
    });
    out.designArena = rebindBoard({ sourceUrl: 'https://intelligence.ai/leaderboard/code/website', rows, facets }, models, index);
  }
  return out;
}

module.exports = { readOverall, loadArenaInputs, buildOrgArenaBoards, rebindBoard, CATEGORIES, SOURCES };
