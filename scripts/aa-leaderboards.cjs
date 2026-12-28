const {creator, numOrNull, validateRows} = require('./normalize.cjs');
const {
  DECISION_COMPONENTS, DECISION_VERSION, DECISION_INDEX_URL, decisionScore
} = require('../modules/decision-index.mjs');

const TOKEN_PRICE_URL = 'https://artificialanalysis.ai/leaderboards/models';
const positive = n => Number.isFinite(n) && n > 0;

function longestTable(records, key) {
  let best = [];
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value[key]) && value[key].length > best.length) best = value[key];
    for (const node of Object.values(value)) walk(node);
  };
  for (const record of records.values()) walk(record);
  return best;
}

function extractTokenRates(records) {
  const rates = new Map();
  for (const row of longestTable(records, 'initialModels')) {
    if (!row?.id || !positive(row.price1mInputTokens) || !positive(row.price1mOutputTokens)) continue;
    if (rates.has(row.id)) throw new Error('Duplicate token price record');
    rates.set(row.id, {
      input: row.price1mInputTokens, output: row.price1mOutputTokens,
      ...(Number.isSafeInteger(row.contextWindowTokens) && row.contextWindowTokens > 0 ? {context: row.contextWindowTokens} : {}),
      ...(Number.isFinite(row.cacheHitPrice) && row.cacheHitPrice >= 0 ? {read:row.cacheHitPrice} : {}),
      ...(Number.isFinite(row.cacheWritePrice) && row.cacheWritePrice >= 0 ? {write:row.cacheWritePrice} : {})
    });
  }
  return rates;
}

async function attachTokenRates(models, previous, getRecords) {
  // The price table does not include every effort or old checkpoint. No
  // family fallback: different provider variants can use different rates.
  const last = new Map((previous?.models || []).filter(m => m.tokenRates).map(m => [m.id,m.tokenRates]));
  let table, cached = false;
  try {
    table = extractTokenRates(await getRecords(TOKEN_PRICE_URL));
    if (table.size < Math.max(10, (previous?.tokenPriceCount || 0) / 2)) throw new Error('incomplete token price table');
    const linked = models.filter(m => table.has(m.id)).length;
    const priorMatches = models.filter(m => last.has(m.id)).length;
    if (!linked || linked < priorMatches * 0.7) throw new Error('insufficient exact token price matches');
  } catch (error) {
    console.warn('Token rates not refreshed: ' + error.message);
    table = last;
    cached = true;
  }
  for (const model of models) {
    const rate = table.get(model.id);
    if (rate) model.tokenRates = rate;
  }
  return {cached, count: models.filter(m => m.tokenRates).length};
}

function taskData(data) {
  const {costPerTaskUsd, timePerTaskMs} = data || {};
  return {
    cost: positive(costPerTaskUsd) ? numOrNull(costPerTaskUsd * 1000, 8) : null,
    timeSec: positive(timePerTaskMs) ? numOrNull(timePerTaskMs / 1000, 5) : null
  };
}

function buildDecisions(contestants, version) {
  if (version !== DECISION_VERSION) throw new Error('Unverified Decision Index v' + version);
  const rows = [], excluded = [];
  for (const r of contestants) {
    if (!r?.name || !r.contestantSlug || !Number.isFinite(r.indexScore)) continue;
    const decisions = Object.fromEntries(DECISION_COMPONENTS.map(({id, dataset, field}) => [
      id, {...taskData(r.byDataset?.[dataset]), score: numOrNull(r.scores?.[field], 6)}
    ]));
    const score = decisionScore(decisions);
    if (score == null || Math.abs(score - r.indexScore) > 0.00001) {
      throw new Error('Decision Index component mismatch for ' + r.name);
    }
    const meta = taskData(r);
    if (!meta.cost) {
      excluded.push({name:r.name, score:numOrNull(score, 4)});
      continue;
    }
    const isOpenWeights = ['permissive','commercial-license','copyleft','non-commercial'].includes(r.openSourceCategorization);
    rows.push({
      id:'decision:' + r.contestantSlug, slug:r.contestantSlug, name:r.name, shortName:r.name,
      creator:creator({name:r.creatorName, color:r.creatorColor}), provider:r.hostName,
      decisionKind:r.kind, decisionIndex:numOrNull(r.indexScore, 4), intelligenceIndex:numOrNull(r.indexScore, 4),
      ...meta, decisions, brier:numOrNull(r.brier, 5),
      isOpenWeights, ...(isOpenWeights ? {openLicense:r.openSourceCategorization} : {})
    });
  }
  validateRows(rows, 1, 'decision');
  return {rows, excluded, version};
}

async function fetchDecisions(previous, get, readFlightRecords) {
  try {
    const page = (await get(DECISION_INDEX_URL)).toString('utf8');
    const version = page.match(/Artificial Analysis Decision Index v([0-9.]+)/)?.[1];
    const data = buildDecisions(longestTable(readFlightRecords(page), 'contestants'), version);
    if (data.rows.length < Math.max(10, (previous?.decisionCount || 0) * 0.7)) throw new Error('incomplete decision table');
    for (const {id} of DECISION_COMPONENTS) {
      const count = data.rows.filter(r => r.decisions[id].cost > 0).length;
      if (count < data.rows.length * 0.6) throw new Error('incomplete task costs: ' + id);
    }
    return data;
  } catch (error) {
    if (!previous?.decisionModels?.length || previous.decisionVersion !== DECISION_VERSION) throw error;
    console.warn('Retaining validated Decision Index: ' + error.message);
    return {rows:previous.decisionModels, excluded:previous.decisionUnpriced, cached:true, version:previous.decisionVersion};
  }
}

module.exports = {TOKEN_PRICE_URL, DECISION_INDEX_URL, extractTokenRates, attachTokenRates, buildDecisions, fetchDecisions};
