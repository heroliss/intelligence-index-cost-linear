const { validRelease } = require('../chart-math.mjs');
const { getBuffer } = require('./http.cjs');
const { rebindBoard } = require('./arena-sources.cjs');

const LIVEBENCH_SITE_URL = 'https://livebench.ai/';
const LIVEBENCH_FALLBACK_RELEASE = '20261106';
const LIVEBENCH_SUITE_KEYS = {
  'Long Agentic': 'longAgentic',
  Reasoning: 'reasoning',
  Coding: 'coding',
  Browser: 'browser',
  'Data Analysis': 'dataAnalysis',
  Research: 'research',
  Design: 'design'
};
function parseSimpleCsv(text, {strict = false} = {}) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some(v => v.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (inQuotes) throw Error('Unclosed CSV field');
  if (cell.length || row.length) {
    row.push(cell);
    if (row.some(v => v.trim() !== '')) rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => h.trim());
  if (new Set(headers).size !== headers.length) throw Error('Duplicate CSV header');
  return rows.slice(1).map(cols => {
    if (strict && cols.length !== headers.length) throw Error('Uneven CSV row width');
    const obj = {};
    headers.forEach((h, idx) => {
      if (h === '__proto__' || h === 'constructor' || h === 'prototype') throw Error('Unsupported CSV header');
      obj[h] = (cols[idx] ?? '').trim();
    });
    return obj;
  });
}

function formatLiveBenchDate(releaseId) {
  if (typeof releaseId !== 'string') return null;
  const m = releaseId.match(/^(\d{4})(\d{2})(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : releaseId;
}

function numberCell(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function bindLiveBench(board, models) {
  const linked = rebindBoard(board, models || []);
  const byModelId = new Map();
  for (const r of linked?.rows || []) {
    if (r.modelId) byModelId.set(r.modelId, {
      overall: r.score, rank: r.rank, count:linked.rows.length, rawName:r.rawName, matchKind: r.matchKind,
      ...(r.lbCost != null ? { lbCost: r.lbCost } : {}), ...r.suites
    });
  }
  return { board: linked, byModelId };
}

function parseLiveBenchData({ tableCsv, categoriesJson, costCsv, releaseId, models }) {
  const tableRows = parseSimpleCsv(tableCsv);
  const costRows = parseSimpleCsv(costCsv || '');
  const costByModel = new Map(costRows.map(r => [r.model, r]));
  const weights = categoriesJson?._overall_weights || {};
  const groups = Object.entries(categoriesJson || {}).filter(([label, cols]) =>
    !label.startsWith('_') && Array.isArray(cols) && cols.length);
  const allCols = [...new Set(groups.flatMap(([, cols]) => cols))];
  if (!tableRows.length || !groups.length) return bindLiveBench(null, models);
  if (Object.keys(LIVEBENCH_SUITE_KEYS).some(key => !groups.some(([label]) => label === key))) {
    throw new Error('Missing LiveBench category');
  }
  const rows = [];
  const seen = new Set();
  for (const r of tableRows) {
    if (!r.model || seen.has(r.model)) throw new Error('Invalid or duplicate LiveBench model');
    seen.add(r.model);
    let sum = 0, denominator = 0;
    const suites = {};
    for (const [label, cols] of groups) {
      const values = cols.map(c => numberCell(r[c]));
      if (values.some(x => x === null || x < 0 || x > 100)) {
        throw new Error('Missing or invalid LiveBench score for ' + label);
      }
      const avg = values.reduce((a, b) => a + b, 0) / values.length;
      const weight = weights[label] ?? 1;
      if (!Number.isFinite(weight) || weight < 0) throw new Error('Invalid LiveBench weight');
      const key = LIVEBENCH_SUITE_KEYS[label] || label.toLowerCase().replace(/[^a-z0-9]+/g, '');
      suites[key] = Number(avg.toFixed(1));
      sum += avg * weight;
      denominator += weight;
    }
    if (!(denominator > 0)) throw new Error('Empty LiveBench weights');
    const cost = costByModel.get(r.model);
    let total = 0, questions = 0;
    for (const col of allCols) {
      const dollars = numberCell(cost?.[col]);
      const count = numberCell(cost?.['nq_' + col]);
      if (dollars === null || dollars < 0 || !Number.isInteger(count) || count <= 0) {
        questions = 0;
        break;
      }
      total += dollars;
      questions += count;
    }
    const lbCost = questions > 0 ? Number((total / questions).toFixed(4)) : null;
    rows.push({
      rawName: r.model, score: Number((sum / denominator).toFixed(2)),
      ...(lbCost > 0 ? { lbCost } : {}), suites
    });
  }
  rows.sort((a, b) => b.score - a.score || a.rawName.localeCompare(b.rawName));
  rows.forEach((r, i) => { r.rank = rows[i - 1]?.score === r.score ? rows[i - 1].rank : i + 1; });
  return bindLiveBench({
    releaseId, date: formatLiveBenchDate(releaseId), sourceUrl: LIVEBENCH_SITE_URL, rows
  }, models);
}

async function discoverRelease(get, today = new Date().toISOString().slice(0,10)) {
  const html = (await get(LIVEBENCH_SITE_URL)).toString('utf8');
  const path = html.match(/src=["'](\.?\/static\/js\/main\.[a-zA-Z0-9_-]+\.js(?:\?[^"']*)?)["']/)?.[1];
  if (!path) throw new Error('Release script not found');
  const js = (await get(new URL(path, LIVEBENCH_SITE_URL).href)).toString('utf8');
  // Read release lists only. A timestamp elsewhere in the bundle or a future
  // release must not displace an available dataset.
  const lists = [...js.matchAll(/\[\s*((?:["']20\d{6}["']\s*,?\s*)+)\]/g)];
  const ids = lists.flatMap(m => [...m[1].matchAll(/["'](20\d{6})["']/g)].map(x => x[1]))
    .filter(id => {
      const day = formatLiveBenchDate(id);
      return id >= LIVEBENCH_FALLBACK_RELEASE && validRelease(day) && day <= today;
    });
  if (!ids.length) throw new Error('No published LiveBench release found');
  return ids.sort().at(-1);
}

async function fetchLiveBench(models, previous, get = getBuffer) {
  const prior = previous?.orgLeaderboards?.livebench;
  const cached = [];
  try {
    let releaseId = prior?.releaseId || LIVEBENCH_FALLBACK_RELEASE;
    if (!/^\d{8}$/.test(releaseId) || !validRelease(formatLiveBenchDate(releaseId))) throw new Error('Invalid previous release');
    try {
      const latest = await discoverRelease(get);
      if (latest < releaseId) throw new Error('Older release ignored');
      releaseId = latest;
    } catch (error) {
      cached.push('livebench.release');
      console.warn('LiveBench release discovery: ' + error.message);
    }
    const base = 'https://livebench.ai/data/' + releaseId;
    const [tableBuf, catBuf, costRes] = await Promise.all([
      get(base + '/table.csv'), get(base + '/categories.json'), get(base + '/cost.csv').catch(() => null)
    ]);
    const parsed = parseLiveBenchData({
      tableCsv: tableBuf.toString('utf8'), categoriesJson: JSON.parse(catBuf.toString('utf8')),
      costCsv: costRes?.toString('utf8') || '', releaseId, models
    });
    const minRows = Math.max(10, Math.floor((prior?.rows?.length || 0) * (prior?.releaseId === releaseId ? 0.7 : 0.4)));
    if (!parsed.board || parsed.board.rows.length < minRows) throw new Error('Incomplete LiveBench release');
    const oldCosts = new Map((prior?.releaseId === releaseId ? prior.rows : []).map(r => [r.rawName, r.lbCost]));
    let restored = false;
    for (const row of parsed.board.rows) {
      if (row.lbCost == null && oldCosts.get(row.rawName) > 0) {
        row.lbCost = oldCosts.get(row.rawName);
        if (row.modelId) parsed.byModelId.get(row.modelId).lbCost = row.lbCost;
        restored = true;
      }
    }
    if (restored || !costRes || !parsed.board.rows.some(r => r.lbCost > 0)) cached.push('livebench.cost');
    return { ...parsed, cached };
  } catch (error) {
    console.warn('LiveBench refresh: ' + error.message);
    return { ...bindLiveBench(prior, models), cached: ['livebench'] };
  }
}

module.exports = { parseSimpleCsv, parseLiveBenchData, fetchLiveBench, bindLiveBench, discoverRelease };
