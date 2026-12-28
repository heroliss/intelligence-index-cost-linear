const { getBuffer } = require('./http.cjs');
const { buildModelArenaIndex } = require('./identity.cjs');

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
function parseSimpleCsv(text) {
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
  if (cell.length || row.length) {
    row.push(cell);
    if (row.some(v => v.trim() !== '')) rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => h.trim());
  return rows.slice(1).map(cols => {
    const obj = {};
    headers.forEach((h, idx) => {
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

function parseLiveBenchData({ tableCsv, categoriesJson, costCsv, releaseId, models }) {
  const tableRows = parseSimpleCsv(tableCsv);
  if (!tableRows.length) return { board: null, byModelId: new Map() };
  const costRows = parseSimpleCsv(costCsv || '');
  const costByModel = new Map(costRows.map(r => [r.model, r]));

  const rawWeights = categoriesJson && typeof categoriesJson._overall_weights === 'object' ? categoriesJson._overall_weights : {};
  const categories = {};
  for (const [label, cols] of Object.entries(categoriesJson || {})) {
    if (label === '_overall_weights' || !Array.isArray(cols) || !cols.length) continue;
    categories[label] = cols;
  }
  const catNames = Object.keys(categories);
  const allCols = Object.values(categories).flat();
  const { resolve } = buildModelArenaIndex(models || []);

  const parsed = [];
  for (const r of tableRows) {
    const rawModel = r.model;
    if (!rawModel) continue;
    const suites = {};
    let weightedSum = 0, weightTotal = 0;
    for (const label of catNames) {
      const cols = categories[label];
      const vals = cols.map(c => Number(r[c])).filter(v => Number.isFinite(v));
      if (!vals.length) continue;
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      const shortKey = LIVEBENCH_SUITE_KEYS[label] || label.toLowerCase().replace(/[^a-z0-9]+/g, '');
      suites[shortKey] = Number(avg.toFixed(1));
      const w = Number.isFinite(Number(rawWeights[label])) && Number(rawWeights[label]) > 0 ? Number(rawWeights[label]) : 1;
      weightedSum += avg * w;
      weightTotal += w;
    }
    if (weightTotal <= 0) continue;
    const overall = Number((weightedSum / weightTotal).toFixed(2));
    const cRow = costByModel.get(rawModel);
    let lbCost = null;
    if (cRow) {
      let costSum = 0, qSum = 0;
      for (const col of allCols) {
        const cVal = Number(cRow[col]);
        const nqVal = Number(cRow[`nq_${col}`]);
        if (Number.isFinite(cVal) && Number.isFinite(nqVal) && nqVal > 0) {
          costSum += cVal;
          qSum += nqVal;
        }
      }
      if (qSum > 0) lbCost = Number((costSum / qSum).toFixed(4));
    }
    const matched = resolve(rawModel);
    parsed.push({
      rawModel,
      name: matched ? (matched.shortName || matched.name) : rawModel,
      creator: matched?.creator?.name || null,
      modelId: matched?.id || null,
      aaCost: matched?.cost ?? null,
      overall,
      lbCost,
      suites
    });
  }
  parsed.sort((a, b) => b.overall - a.overall || (a.lbCost ?? Infinity) - (b.lbCost ?? Infinity) || a.rawModel.localeCompare(b.rawModel));
  const byModelId = new Map();
  const rows = parsed.map((item, idx) => {
    const rank = idx + 1;
    const row = {
      rank,
      rawName: item.rawModel,
      name: item.name,
      ...(item.creator ? { creator: item.creator } : {}),
      ...(item.modelId ? { modelId: item.modelId } : {}),
      score: item.overall,
      ...(item.lbCost !== null ? { lbCost: item.lbCost } : {}),
      ...(item.aaCost !== null ? { cost: item.aaCost } : {}),
      suites: item.suites
    };
    if (item.modelId && !byModelId.has(item.modelId)) {
      byModelId.set(item.modelId, {
        overall: item.overall,
        rank,
        ...(item.lbCost !== null ? { lbCost: item.lbCost } : {}),
        ...item.suites
      });
    }
    return row;
  });

  return {
    board: {
      releaseId: releaseId || LIVEBENCH_FALLBACK_RELEASE,
      date: formatLiveBenchDate(releaseId || LIVEBENCH_FALLBACK_RELEASE),
      sourceUrl: LIVEBENCH_SITE_URL,
      totalCount: rows.length,
      matchedCount: rows.filter(r => r.modelId).length,
      rows
    },
    byModelId
  };
}

async function fetchLiveBench(models, previous, get = getBuffer) {
  try {
    let releaseId = LIVEBENCH_FALLBACK_RELEASE;
    try {
      const html = (await get(LIVEBENCH_SITE_URL)).toString('utf8');
      const jsPath = html.match(/src=["'](\.?\/static\/js\/main\.[^"']+\.js)["']/)?.[1];
      if (jsPath) {
        const jsUrl = new URL(jsPath, LIVEBENCH_SITE_URL).toString();
        const bundle = (await get(jsUrl)).toString('utf8');
        const v2Arr = bundle.match(/\[((?:"202\d{5}",?)+)\]/)?.[1];
        if (v2Arr) {
          const ids = [...v2Arr.matchAll(/"(202\d{5})"/g)].map(m => m[1]).sort();
          if (ids.length) releaseId = ids[ids.length - 1];
        }
      }
    } catch { /* Fall back to known v2 release id. */ }

    const base = `https://livebench.ai/data/${releaseId}`;
    const [tableBuf, catBuf, costRes] = await Promise.all([
      get(`${base}/table.csv`),
      get(`${base}/categories.json`),
      get(`${base}/cost.csv`).catch(() => null)
    ]);
    const parsed = parseLiveBenchData({
      tableCsv: tableBuf.toString('utf8'),
      categoriesJson: JSON.parse(catBuf.toString('utf8')),
      costCsv: costRes ? costRes.toString('utf8') : '',
      releaseId,
      models
    });
    if (!costRes && parsed.board && previous?.orgLeaderboards?.livebench?.releaseId === parsed.board.releaseId) {
      const prevCostByRaw = new Map(
        (previous.orgLeaderboards.livebench.rows || [])
          .filter(r => r?.rawName && typeof r.lbCost === 'number')
          .map(r => [r.rawName, r.lbCost])
      );
      if (prevCostByRaw.size) {
        for (const row of parsed.board.rows) {
          const prevLbCost = prevCostByRaw.get(row.rawName);
          if (row.lbCost == null && prevLbCost != null) {
            row.lbCost = prevLbCost;
            if (row.modelId && parsed.byModelId.has(row.modelId)) {
              parsed.byModelId.get(row.modelId).lbCost = prevLbCost;
            }
          }
        }
      }
    }
    const prevLbLen = previous?.orgLeaderboards?.livebench?.rows?.length || 0;
    const minLbRows = prevLbLen >= 15 ? 15 : 10;
    if (parsed.board && parsed.board.rows.length >= minLbRows) return parsed;
  } catch (error) {
    console.warn(`LiveBench 2.0 refresh degraded gracefully: ${error.message}`);
  }
  const prevBoard = previous?.orgLeaderboards?.livebench || null;
  const byModelId = new Map();
  if (prevBoard && Array.isArray(prevBoard.rows)) {
    const { resolve } = buildModelArenaIndex(models || []);
    for (const r of prevBoard.rows) {
      const matched = resolve(r.rawName || r.name);
      const id = matched?.id || r.modelId;
      if (id && !byModelId.has(id)) {
        byModelId.set(id, {
          overall: r.score,
          rank: r.rank,
          ...(r.lbCost != null ? { lbCost: r.lbCost } : {}),
          ...(r.suites || {})
        });
      }
    }
  }
  return { board: prevBoard, byModelId };
}

module.exports = { parseSimpleCsv, parseLiveBenchData, fetchLiveBench };
