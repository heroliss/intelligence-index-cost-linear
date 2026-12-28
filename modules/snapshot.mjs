import {validRelease} from '../chart-math.mjs?v=20261228-02';
import {validateCodingScores} from './coding-index.mjs?v=20261228-02';
import {DECISION_VERSION, decisionScore} from './decision-index.mjs?v=20261228-02';
import {MEDIA_VERSION, MEDIA_TASKS, mediaTasks, mediaPercentile} from './media.mjs?v=20261228-02';
import {FRONTIER_VERSION, frontierScore} from './benchmarks.mjs?v=20261228-02';
import {PREFERENCE_VERSION, preferenceScore} from './preferences.mjs?v=20261228-02';

const CACHE_NAME = 'intelligence-index-cost-linear-v4';
const SETS = {
  models: 'modelCount', frontierModels: 'frontierModelCount', humanArenaModels: 'humanArenaCount',
  decisionModels:'decisionCount', codingAgents: 'codingAgentCount', cyberModels: 'cyberModelCount', mediaModels: 'mediaModelCount'
};

export function validateSnapshot(data) {
  const require = (ok, field) => { if (!ok) throw new Error('Invalid benchmark data · ' + field); };
  require(data?.schemaVersion === 4 && data.decisionVersion === DECISION_VERSION && data.frontierVersion === FRONTIER_VERSION
    && data.preferenceVersion === PREFERENCE_VERSION && data.mediaVersion === MEDIA_VERSION, 'version');
  const validStamp = value => typeof value === 'string' && validRelease(value.slice(0,10)) &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));
  const positive = value => Number.isFinite(value) && value > 0;
  const scoreValid = value => Number.isFinite(value) && value >= 0 && value <= 100;
  require(validStamp(data.updatedAt) && /^\d+(?:\.\d+)+$/.test(data.modelIndexVersion) &&
    Array.isArray(data.sourceHealth?.cached) && data.sourceHealth.cached.every(key =>
      typeof key === 'string' && !!key && (data.sourceHealth.retainedAt?.[key] == null ||
      (validStamp(data.sourceHealth.retainedAt[key]) && Date.parse(data.sourceHealth.retainedAt[key]) <= Date.parse(data.updatedAt)))),
    'metadata');
  require(Array.isArray(data.unpricedModels) && Array.isArray(data.decisionUnpriced) &&
    Number.isInteger(data.codingAgentExcludedCount) && data.codingAgentExcludedCount >= 0, 'unpriced rows');
  const withoutPrice = new Set();
  for (const row of data.unpricedModels) {
    require(typeof row?.id === 'string' && row.id && !withoutPrice.has(row.id) && typeof row.name === 'string'
      && row.name.trim() && scoreValid(row.intelligenceIndex) && row.cost == null, 'unpriced model');
    withoutPrice.add(row.id);
  }
  require(data.decisionUnpriced.every(row => typeof row?.name === 'string' && row.name.trim()
    && scoreValid(row.score) && row.cost == null), 'unpriced decision');
  const mediaCounts = new Map();
  const base = new Map();
  for (const [key, count] of Object.entries(SETS)) {
    const rows = data[key];
    require(Array.isArray(rows) && rows.length > 0 && rows.length === data[count], key);
    const ids = new Set();
    for (const row of rows) {
      require(typeof row?.id === 'string' && row.id && !ids.has(row.id)
        && typeof row.name === 'string' && row.name && typeof row.creator?.name === 'string'
        && Number.isFinite(row.cost) && row.cost > 0
        && Number.isFinite(row.intelligenceIndex) && row.intelligenceIndex >= 0 && row.intelligenceIndex <= 100, key);
      ids.add(row.id);
      require(row.timeSec == null || positive(row.timeSec), key + ' time');
      require(row.releaseDate == null || validRelease(row.releaseDate), key + ' release');
      if (key === 'codingAgents') {
        require(row.codingAgentIndex === row.intelligenceIndex, 'coding index');
        const costs = ['p05','p25','p50','p75','p95'].map(k=>row.costPercentiles?.[k]).filter(v => v != null);
        require(costs.every((v, i) => positive(v) && (!i || v >= costs[i - 1])), 'coding cost distribution');
      }
      if (key === 'models') {
        require(!withoutPrice.has(row.id), 'duplicate priced model');
        base.set(row.id, row);
        const rate = row.tokenRates;
        if (rate) require(Number.isFinite(rate.input) && rate.input > 0 && Number.isFinite(rate.output) && rate.output > 0, 'token rates');
      }
      if (key === 'decisionModels') {
        const score = decisionScore(row.decisions);
        require(score != null && Math.abs(score - row.intelligenceIndex) < .000051, 'decision components');
        for (const part of Object.values(row.decisions)) {
          require(part.timeSec == null || positive(part.timeSec), 'decision time');
          require(part.cost == null || (Number.isFinite(part.cost) && part.cost > 0), 'decision cost');
        }
      }
      if (key === 'mediaModels') {
        const tasks = mediaTasks(row.mediaKind).filter(t => row.mediaScores?.[t.id] != null);
        require(tasks.length && row.mediaTask === tasks[0].id &&
          row.intelligenceIndex === row.mediaScores[row.mediaTask] &&
          row.cost === row.mediaCosts?.[row.mediaTask], 'media default');
        for (const {id} of tasks) {
          const stats = row.mediaStats?.[id];
          require(mediaPercentile(stats) === row.mediaScores[id] &&
            Number.isFinite(row.mediaRaw?.[id + 'Elo']) && Number.isFinite(row.mediaCosts?.[id])
            && row.mediaCosts[id] > 0, 'media ' + id);
          require(!mediaCounts.has(id) || mediaCounts.get(id) === stats.count, 'media cohort ' + id);
          mediaCounts.set(id, stats.count);
        }
      }
      if (key === 'frontierModels' || key === 'humanArenaModels') {
        const origin = base.get(row.id);
        require(origin?.cost === row.cost && row.aaIndex === Number(origin.intelligenceIndex.toFixed(2)), key + ' match');
        const verified = key === 'frontierModels' ? frontierScore(origin.frontierScores) : preferenceScore(row.humanScores).value;
        require(verified === row.intelligenceIndex, key + ' score');
      }
    }
  }
  validateCodingScores(data.codingAgents, data.codingAgentIndexVersion);
  require(data.models.filter(m => m.tokenRates).length === data.tokenPriceCount, 'token price count');
  require(MEDIA_TASKS.every(t => mediaCounts.has(t.id)), 'media tasks');
  for (const key of ['livebench', 'arenaChat', 'arenaWebdev', 'designArena', 'arenaDoc', 'arenaAgent']) {
    const table = data.orgLeaderboards?.[key];
    require(Array.isArray(table?.rows) && table.rows.length > 0 && table.totalCount === table.rows.length, key);
    if (table.date != null) require(validRelease(table.date), key + ' date');
    if (key === 'livebench') require(table.date?.replaceAll('-', '') === table.releaseId && table.releaseId, 'LiveBench release');
    const seen = new Set();
    let previousRank = 0;
    for (const row of table.rows) {
      require(Number.isFinite(row?.score) && Number.isInteger(row.rank) && row.rank > 0 &&
        row.rank >= previousRank && typeof row.rawName === 'string' && row.rawName.trim(), key + ' score');
      previousRank = row.rank;
      if (key === 'livebench') {
        require(scoreValid(row.score) && (row.lbCost == null || positive(row.lbCost)), 'LiveBench score and cost');
      } else {
        const count = row.votes ?? row.battles ?? row.sessions;
        require(Number.isInteger(count) && count > 0, key + ' sample');
      }
      if (row.modelId) {
        require(['family','direct'].includes(row.matchKind), key + ' identity');
        require(!seen.has(row.modelId) && base.has(row.modelId) && base.get(row.modelId).cost === row.cost, key + ' price');
        seen.add(row.modelId);
      } else require(row.cost == null, key + ' unmatched price');
    }
    require(seen.size === table.matchedCount, key + ' match count');
  }
  return data;
}

// Cache only validated, unhydrated input. Browser storage is optional and scoped
// to this site. A failed refresh never poisons the last successful response.
export async function getSnapshot(url, {signal, request = fetch, storage} = {}) {
  const open = async () => (storage === undefined ? globalThis.caches : storage)?.open(CACHE_NAME);
  try {
    const response = await request(url, {cache: 'no-cache', signal});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const payload = await response.text();
    const data = validateSnapshot(JSON.parse(payload));
    signal?.throwIfAborted();
    const save = async () => {
      try {
        const cache = await open();
        if (cache && !signal?.aborted) await cache.put(url, new Response(payload, {headers: {'Content-Type': 'application/json'}}));
      } catch { /* Storage may be full or unavailable in private browsing. */ }
    };
    return {data, offline: false, save};
  } catch (error) {
    try {
      const saved = await (await open())?.match(url);
      if (saved) return {data: validateSnapshot(await saved.json()), offline: true, save() {}};
    } catch { /* Preserve the original network or validation failure. */ }
    throw error;
  }
}
