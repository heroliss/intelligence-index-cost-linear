const {COST_QUANTILES, validateCodingScores} = require('../modules/coding-index.mjs');
const {attachTokenRates, fetchDecisions, TOKEN_PRICE_URL, DECISION_INDEX_URL} = require('./aa-leaderboards.cjs');
const { buildMediaModels, cleanMediaShortName, mediaDetails, degradedTasks } = require('./media.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const { verifySnapshot } = require('./integrity.cjs');
const { getBuffer } = require('./http.cjs');
const { creator, numOrNull, pctOrNull, eloToWinPct, validateRows } = require('./normalize.cjs');
const { canonArenaSlug, stripDateStamp, buildModelArenaIndex } = require('./identity.cjs');
const { buildFrontierModels } = require('./frontier.cjs');
const { parseSimpleCsv, parseLiveBenchData, fetchLiveBench, bindLiveBench } = require('./livebench.cjs');
const { buildHumanArenaModels, fetchHumanArenas, buildOrgArenaBoards } = require('./arenas.cjs');
const { simplifyChangelog, buildSnapshotDiff } = require('./changes.cjs');

const root = path.resolve(__dirname, '..');
const DEFAULT_SOURCE = 'https://artificialanalysis.ai/';
const CODING_SOURCE = 'https://artificialanalysis.ai/agents/coding-agents';

function extractBalancedJson(source, startIndex) {
  let depth = 0, inString = false, escaped = false;
  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return source.slice(startIndex, i + 1);
    }
  }
  return null;
}

function readFlightRecords(pageHtml) {
  // Decode JSON strings, never execute scripts. Multiple pushes can share one script tag.
  const chunks = [];
  const marker = 'self.__next_f.push(';
  let cursor = 0;
  for (;;) {
    const found = pageHtml.indexOf(marker, cursor);
    if (found === -1) break;
    let arrayStart = found + marker.length;
    while (arrayStart < pageHtml.length && /\s/.test(pageHtml[arrayStart])) arrayStart++;
    cursor = arrayStart + 1;
    if (pageHtml[arrayStart] !== '[') continue;
    const rawArray = extractBalancedJson(pageHtml, arrayStart);
    if (!rawArray) continue;
    cursor = arrayStart + rawArray.length;
    let chunk;
    try { chunk = JSON.parse(rawArray); } catch { continue; }
    if (chunk[0] === 1 && typeof chunk[1] === 'string') chunks.push(chunk[1]);
  }
  const records = new Map();
  for (const line of chunks.join('').split('\n')) {
    const match = line.match(/^([0-9a-f]+):([[{].*)$/);
    if (!match) continue;
    try { records.set(match[1], JSON.parse(match[2])); } catch { /* Non-JSON Flight records are not data. */ }
  }
  return records;
}

function walk(value, visitor) {
  if (!value || typeof value !== 'object') return;
  visitor(value);
  for (const child of Object.values(value)) walk(child, visitor);
}

function readManifests(pageHtml) {
  const unique = new Map();
  for (const record of readFlightRecords(pageHtml).values()) walk(record, value => {
    if (typeof value.manifest?.path === 'string' && /^[0-9a-f]{64}$/i.test(value.manifest.key)) {
      unique.set(value.manifest.path, value.manifest);
    }
  });
  // Compatibility with pages containing escaped data outside standard Flight chunks.
  for (const match of pageHtml.matchAll(/manifest\\":\{\\"path\\":\\"([^"\\]+)\\",\\"key\\":\\"([0-9a-f]{64})\\"/gi)) {
    unique.set(match[1], { path: match[1], key: match[2] });
  }
  if (!unique.size) throw new Error('Could not find Artificial Analysis data manifest in the page');
  return [...unique.values()];
}

function decryptPayload(encrypted, keyHex) {
  if (!/^[0-9a-f]{64}$/i.test(keyHex) || encrypted.length <= 16) throw new Error('Invalid manifest payload');
  const key = Buffer.from(keyHex, 'hex');
  const iv = crypto.createHash('sha256').update(key).digest().subarray(0, 12);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(encrypted.subarray(-16));
  return zlib.gunzipSync(Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]), { maxOutputLength: 64 * 1024 * 1024 });
}

function modelMetadata(model) {
  if (!model?.id || typeof model.name !== "string") return null;
  const entry = {
    id: model.id, slug: model.slug, name: model.name, shortName: model.shortName || model.name,
    creator: creator(model.creator),
    isReasoning: !!model.isReasoning, isOpenWeights: !!model.isOpenWeights,
    deprecated: !!model.deprecated
  };

  if (typeof model.releaseDate === 'string' && model.releaseDate) entry.releaseDate = model.releaseDate;
  if (entry.isOpenWeights && typeof model.openSourceCategorization === 'string' && model.openSourceCategorization) {
    entry.openLicense = model.openSourceCategorization;
  }
  if (typeof model.parameters === 'number' && Number.isFinite(model.parameters) && model.parameters > 0) {
    entry.parametersB = Number(model.parameters.toFixed(1));
  }
  const modalities = [];
  if (model.inputModalityImage) modalities.push('image');
  if (model.inputModalitySpeech) modalities.push('speech');
  if (model.inputModalityVideo) modalities.push('video');
  if (modalities.length) entry.modalities = modalities;

  if (model.release?.slug) {
    entry.family = { slug: model.release.slug, name: model.release.name || model.shortName || model.name };
  }
  if (model.effort?.slug) {
    entry.effort = {
      slug: model.effort.slug,
      label: model.effort.label || model.effort.slug,
      level: Number.isFinite(model.effort.level) ? model.effort.level : 0
    };
  }
  return entry;
}

function simplifyModel(model, capMap = null, hostMap = null) {
  if (!model || typeof model !== 'object') return null;
  const costObj = model.intelligenceIndexCostPerTask?.cost ?? model.intelligenceIndexCostPerTask;
  const cost = costObj?.total;
  const score = model.intelligenceIndex;
  // Preserve the original positive-cost admission rule: zeroed source totals
  // are not sufficient evidence that a hosted model is free to run.
  if (!model.id || typeof model.name !== 'string' || !Number.isFinite(cost) || cost <= 0 || !Number.isFinite(score) || score < 0 || score > 100) return null;

  const entry = {...modelMetadata(model), intelligenceIndex: score, cost};
  if (Number.isFinite(model.intelligenceIndexTimePerTask) && model.intelligenceIndexTimePerTask > 0) {
    entry.timeSec = Number(model.intelligenceIndexTimePerTask.toFixed(2));
  }
  if (costObj && Number.isFinite(costObj.input) && Number.isFinite(costObj.output)) {
    entry.costBreakdown = {
      input: numOrNull(costObj.input, 5),
      ...(Number.isFinite(costObj.nonCacheInput) ? { nonCacheInput: numOrNull(costObj.nonCacheInput, 5) } : {}),
      ...(Number.isFinite(costObj.cacheRead) ? { cacheRead: numOrNull(costObj.cacheRead, 5) } : {}),
      ...(Number.isFinite(costObj.cacheWrite) ? { cacheWrite: numOrNull(costObj.cacheWrite, 5) } : {}),
      reasoning: numOrNull(costObj.reasoning ?? 0, 5),
      answer: numOrNull(costObj.answer ?? costObj.output, 5)
    };
  }
  const tok = model.intelligenceIndexOutputTokensPerTask;
  if (tok && Number.isFinite(tok.output) && tok.output >= 0) {
    entry.outTokens = {
      reasoning: Math.round(tok.reasoning || 0),
      answer: Math.round(tok.answer || 0),
      total: Math.round(tok.output)
    };
  }
  const subscores = {
    frontierCode: pctOrNull(model.frontiercode20 ?? model.frontierCode20),
    terminalBench: pctOrNull(model.terminalBench41),
    hleDiamond: pctOrNull(model.hleDiamond),
    critptAgentic: pctOrNull(model.critptAgenticHard),
    science: pctOrNull(model.terminalBenchScience),
    physics: pctOrNull(model.frontierphysics ?? model.frontierPhysics),
    omniscience: pctOrNull(model.omniscienceAccuracy),
    hallucination: pctOrNull(model.omniscienceHallucinationRate),
    mlcr: pctOrNull(model.mlcrOverall),
    mmmuPro: pctOrNull(model.mmmuPro),
    ifbench: pctOrNull(model.ifbench)
  };
  if (Object.values(subscores).some(v => v !== null)) entry.subscores = subscores;

  const frontierScores = {
    gdpPdf: pctOrNull(model.gdpPdfAllPass),
    frontierCode: pctOrNull(model.frontiercode20 ?? model.frontierCode20),
    terminal4: pctOrNull(model.terminalBench41),
    critptAgent: pctOrNull(model.critptAgenticHard),
    automation: pctOrNull(model.automationbenchPartialScore ?? model.automationBenchPartialScore),
    hleDiamond: pctOrNull(model.hleDiamond),
    science: pctOrNull(model.terminalBenchScience),
    physics: pctOrNull(model.frontierphysics ?? model.frontierPhysics),
    mlcr: pctOrNull(model.mlcrOverall),
    itBenchSre: pctOrNull(model.itBenchSre),
    critptClosed: pctOrNull(model.critpt),
    harveyLaw: pctOrNull(model.harveyLab),
    analystAgent: pctOrNull(model.analystAgent),
    healthPro: pctOrNull(model.healthbenchProfessional)
  };
  if (Object.values(frontierScores).some(v => v !== null)) entry.frontierScores = frontierScores;

  const expertElo = {
    gdpval: numOrNull(model.gdpval ?? model.gdpvalElo, 1),
    briefcase: typeof model.briefcaseElo === 'number' && Number.isFinite(model.briefcaseElo) && model.briefcaseElo > 0
      ? numOrNull(model.briefcaseElo, 1)
      : null,
    aa3d: typeof model.aa3dElo === 'number' && Number.isFinite(model.aa3dElo) && model.aa3dElo > 0
      ? numOrNull(model.aa3dElo, 1)
      : null,
    code2video: typeof model.code2videoElo === 'number' && Number.isFinite(model.code2videoElo) && model.code2videoElo > 0
      ? numOrNull(model.code2videoElo, 1)
      : null
  };
  if (Object.values(expertElo).some(v => v !== null)) entry.expertElo = expertElo;

  const pb = (model.personalitybench ?? model.personalityBench)?.indexScores;
  if (pb && typeof pb === 'object') {
    const personality = {
      slop: numOrNull(pb.slop, 1),
      warmth: numOrNull(pb.warmth, 1),
      imagination: numOrNull(pb.imagination, 1),
      expressiveness: numOrNull(pb.expressiveness, 1)
    };
    if (Object.values(personality).some(v => v !== null)) entry.personality = personality;
  }

  const caps = capMap?.get(model.id) ?? model.capabilities;
  if (caps && typeof caps === 'object') {
    const domainScores = {
      finance: numOrNull(caps.financeAndAccounting, 2),
      strategy: numOrNull(caps.strategyAndOps, 2),
      legal: numOrNull(caps.legal, 2),
      healthcare: numOrNull(caps.healthcareAndMedical, 2),
      engineering: numOrNull(caps.engineering, 2),
      economics: numOrNull(caps.economics, 2)
    };
    if (Object.values(domainScores).some(v => v !== null)) entry.domainScores = domainScores;
  }

  const rawHosts = hostMap?.get(model.slug);
  if (Array.isArray(rawHosts) && rawHosts.length >= 2) {
    const dedup = new Map();
    const baseShort = (entry.shortName || '').toLowerCase();
    for (const h of rawHosts) {
      const hCost = (h?.intelligenceIndexCostPerTask?.cost ?? h?.intelligenceIndexCostPerTask)?.total;
      if (!Number.isFinite(hCost) || hCost <= 0 || !h?.host?.name) continue;
      let label = h.host.name;
      const prefix = String(h.shortName || h.name || '').split(',')[0].trim();
      if (prefix && baseShort && prefix.toLowerCase().startsWith(baseShort) && prefix.length > baseShort.length) {
        const qual = prefix.slice(baseShort.length).trim().replace(/^\(|\)$/g, '').trim();
        if (qual && qual.length <= 16) label = `${label} (${qual})`;
      }
      const timeSec = Number.isFinite(h.intelligenceIndexTimePerTask) && h.intelligenceIndexTimePerTask > 0
        ? Number(h.intelligenceIndexTimePerTask.toFixed(1))
        : null;
      const existing = dedup.get(label);
      if (!existing || hCost < existing.cost) {
        dedup.set(label, { host: label, cost: Number(hCost.toFixed(5)), timeSec });
      }
    }
    if (dedup.size >= 2) {
      entry.providers = [...dedup.values()].sort((a, b) => a.cost - b.cost).slice(0, 8);
    }
  }
  return entry;
}

function resolveFlightReference(value, records) {
  const visited = new Set();
  while (typeof value === 'string' && /^\$[0-9a-f]+:/.test(value)) {
    if (visited.has(value)) throw new Error('Circular coding-agent data reference');
    visited.add(value);
    const [id, ...keys] = value.slice(1).split(':');
    value = records.get(id);
    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error('Invalid data reference');
      value = Array.isArray(value) && key === 'props' ? value[3] : value?.[key];
    }
  }
  return value;
}

function readCodingRows(pageHtml) {
  const records = readFlightRecords(pageHtml);
  let rows;
  for (const record of records.values()) walk(record, value => {
    if (Array.isArray(value.benchmarkRows) && (!rows || value.benchmarkRows.length > rows.length)) rows = value.benchmarkRows;
  });
  if (!rows?.length) throw new Error('Could not find coding-agent benchmark rows in public page');
  const resolved = rows.map(row => resolveFlightReference(row, records));
  if (resolved.some(row => !row || typeof row !== 'object' || !row.id)) throw new Error('Unresolved coding-agent benchmark row');
  return resolved;
}

function expectedCodingComponents(rows) {
  let maxCount = 3;
  for (const row of rows) {
    if (Number.isInteger(row?.indexComponentCount) && row.indexComponentCount > maxCount) {
      maxCount = row.indexComponentCount;
    }
  }
  return maxCount;
}

const weightKey = (name, creator) => JSON.stringify([name?.trim().toLowerCase(),creator?.trim().toLowerCase()]);

// A tool can run many underlying models. Only link a known release when
// its creator matches and every record for that release is marked open.
function openBaseWeights(models) {
  const verified = new Map();
  for (const m of models) {
    if (!m.creator?.name || !m.family?.name) continue;
    const key = weightKey(m.family.name,m.creator.name);
    const old = verified.get(key);
    verified.set(key, (old === undefined || old) && m.isOpenWeights === true);
  }
  return verified;
}

function codingVersion(page) {
  return page.match(/Coding Agent Index v(\d+(?:\.\d+)+)/)?.[1] || null;
}

async function fetchCodingAgents(models, previous, getPage) {
  try {
    const page = (await getPage()).toString('utf8');
    const raw = readCodingRows(page);
    const version = codingVersion(page);
    const requiredComponents = expectedCodingComponents(raw);
    const openFamilyNames = openBaseWeights(models);
    const rows = canonicalizeCodingAgents(
      raw.map(row => simplifyCodingAgent(row, requiredComponents, openFamilyNames)).filter(Boolean)
    );
    validateRows(rows, 5, 'coding-agent');
    validateCodingScores(rows, version);
    if (previous?.codingAgentIndexVersion === version && rows.length < previous.codingAgents.length * 0.7) {
      throw new Error('Coding-agent coverage fell below 70% on the same release');
    }
    return {version, rows, excluded:raw.length - rows.length};
  } catch (error) {
    // This leaderboard is published independently. A source outage or schema
    // migration must not freeze healthy tables, or mix two index versions.
    if (!Array.isArray(previous?.codingAgents) || !Number.isInteger(previous.codingAgentExcludedCount)) throw error;
    const rows = previous.codingAgents.slice();
    const version = previous.codingAgentIndexVersion;
    validateRows(rows, 5, 'retained coding-agent');
    validateCodingScores(rows, version);
    console.warn('Retaining previous coding-agent index:', error.message);
    return {version, rows, excluded: previous.codingAgentExcludedCount, cached:true};
  }
}

function simplifyCodingAgent(row, requiredComponents = 3, openFamilyNames = null) {
  if (!row) return null;
  const cost = row.mean?.costUsd;
  const score = row.indexScore;
  if (!row.id || typeof row.displayLabel !== 'string' || !Number.isFinite(cost) || cost <= 0 || !Number.isFinite(score) || score < 0 || score > 1 || row.indexComponentCount !== requiredComponents) return null;
  const creators = row.modelCreators || [];
  const modelCreator = creators.length > 1
    ? { name: creators.map(item => item.name).join(' + '), color: '#64748b' }
    : creators[0] || row.agentCreator;
  const releaseShort = row.model?.release?.shortName || '';
  const isOpen = typeof row.model?.isOpenWeights === 'boolean'
    ? row.model.isOpenWeights
    : !!(openFamilyNames && releaseShort && creators.length === 1 && !row.isRouter && openFamilyNames.get(weightKey(releaseShort, creators[0].name)));

  const entry = {
    id: row.id, slug: row.agentSlug, name: row.displayLabel, shortName: row.shortLabel || row.displayLabel,
    codingAgentIndex: score * 100, intelligenceIndex: score * 100, cost,
    creator: creator(modelCreator), agentCreator: creator(row.agentCreator),
    agentName: row.agentName, agentSlug: row.agentSlug, modelName: row.display?.model || row.model?.name,
    isReasoning: !!row.model?.isReasoning, isOpenWeights: isOpen,
    ...(isOpen && !row.model?.isOpenWeights ? {weightSource:'model-release'} : {}),
    isDefault: !!row.isDefault, isRouter: !!row.isRouter, isUnavailable: !!row.isUnavailable,
    benchmarkCount: row.indexComponentCount
  };

  if (row.agentRelease?.key) {
    entry.family = { slug: row.agentRelease.key, name: row.agentRelease.name || row.agentName || row.displayLabel };
  }
  if (row.model?.effort?.slug) {
    entry.effort = {
      slug: row.model.effort.slug,
      label: row.model.effort.label || row.model.effort.slug,
      level: Number.isFinite(row.model.effort.level) ? row.model.effort.level : 0
    };
  }
  if (Number.isFinite(row.mean?.agentWallTimeSec) && row.mean.agentWallTimeSec > 0) {
    entry.timeSec = Number(row.mean.agentWallTimeSec.toFixed(2));
  }
  if (row.mean && (Number.isFinite(row.mean.steps) || Number.isFinite(row.mean.totalTokens))) {
    entry.agentStats = {
      steps: numOrNull(row.mean.steps, 1),
      totalTokens: Number.isFinite(row.mean.totalTokens) ? Math.round(row.mean.totalTokens) : null,
      cacheHitRate: pctOrNull(row.mean.cacheHitRate)
    };
  }
  const pct = row.percentiles?.costUsd;
  if (pct && COST_QUANTILES.some(key => Number.isFinite(pct[key]) && pct[key] > 0)) {
    // Report only observed, positive quantiles. Preserve tiny prices that
    // would otherwise be rounded to zero by the normal four-place format.
    entry.costPercentiles = Object.fromEntries(COST_QUANTILES.map(key => {
      const v = pct[key];
      return [key, Number.isFinite(v) && v > 0 ? v < .001 ? v : numOrNull(v, 4) : null];
    }));
  }
  if (Array.isArray(row.evals) && row.evals.length) {
    const evalScores = row.evals
      .filter(e => e?.evaluationDatasetSlug && Number.isFinite(e?.mean?.reward))
      .map(e => ({ name: e.evaluationDatasetSlug, score: pctOrNull(e.mean.reward) }));
    if (evalScores.length) entry.evalScores = evalScores;
  }
  return entry;
}

function canonicalizeCodingAgents(rows) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const canonicalNameBySlug = new Map();
  const upperCount = s => (String(s).match(/[A-Z]/g) || []).length;
  for (const r of rows) {
    const slug = typeof r?.agentSlug === 'string' ? r.agentSlug.trim().toLowerCase() : '';
    const name = typeof r?.agentName === 'string' ? r.agentName.trim() : '';
    if (!slug || !name) continue;
    const prev = canonicalNameBySlug.get(slug);
    if (
      !prev
      || name.length > prev.length
      || (name.length === prev.length && upperCount(name) > upperCount(prev))
    ) {
      canonicalNameBySlug.set(slug, name);
    }
  }
  for (const r of rows) {
    const slug = typeof r?.agentSlug === 'string' ? r.agentSlug.trim().toLowerCase() : '';
    const canon = canonicalNameBySlug.get(slug);
    if (!canon || !r.agentName || r.agentName === canon) continue;
    const oldName = r.agentName;
    r.agentName = canon;
    if (r.family?.slug && r.family.slug.startsWith(`${oldName}:`)) {
      r.family = { ...r.family, slug: `${canon}:${r.family.slug.slice(oldName.length + 1)}` };
    }
  }
  return rows;
}

const CYBER_EFFORT_LEVELS = { minimal: 10, low: 20, medium: 30, high: 40, xhigh: 50, max: 60, persistent: 70 };

function inferEffortFromName(name = '', slug = '') {
  const m = String(name).match(/\((?:[^)]*\b)?(minimal|low|medium|high|xhigh|max|persistent)\b[^)]*\)/i)
    || String(slug).match(/-(minimal|low|medium|high|xhigh|max|persistent)$/i);
  if (!m) return null;
  const eff = m[1].toLowerCase();
  const labelMap = { minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'xHigh', max: 'Max', persistent: 'Persistent' };
  return { slug: eff, label: labelMap[eff] || eff, level: CYBER_EFFORT_LEVELS[eff] || 0 };
}

function simplifyCyberModel(item, byId = null, bySlug = null, byFamily = null) {
  const cost = item?.costPerTask;
  const score = item?.score;
  if (!item?.id || typeof item.name !== 'string' || !Number.isFinite(cost) || cost <= 0 || !Number.isFinite(score) || score < 0 || score > 100) {
    return null;
  }
  const base = byId?.get(item.id) || bySlug?.get(item.slug) || null;
  const famSlug = item.release?.slug || base?.family?.slug || canonArenaSlug(item.slug || item.shortName || item.name);
  const famBase = !base && byFamily ? (byFamily.get(famSlug) || byFamily.get(stripDateStamp(famSlug)) || null) : null;
  const inferredEff = base?.effort || (item.effort?.slug
    ? { slug: item.effort.slug, label: item.effort.label || item.effort.slug, level: Number.isFinite(item.effort.level) ? item.effort.level : (CYBER_EFFORT_LEVELS[item.effort.slug] || 0) }
    : inferEffortFromName(item.name, item.slug));
  const isOpen = typeof item.isOpenWeights === "boolean" ? item.isOpenWeights : (base?.isOpenWeights ?? famBase?.isOpenWeights) === true;
  const isReasoning = typeof item.isReasoning === 'boolean'
    ? item.isReasoning
    : base
      ? !!base.isReasoning
      : !!(inferredEff || /\(reasoning\)/i.test(item.name) || famBase?.isReasoning);

  const rawCreator = item.creator || (Array.isArray(item.modelCreators) ? item.modelCreators[0] : item.modelCreators);
  const entry = {
    id: item.id,
    slug: item.slug,
    name: item.name,
    shortName: item.shortName || item.name,
    cyberIndex: score,
    intelligenceIndex: score,
    cost,
    creator: creator(rawCreator || base?.creator || famBase?.creator),
    isReasoning,
    isOpenWeights: isOpen,
    refusalRate: pctOrNull(item.refusalRate),
    mitigationStatus: typeof item.mitigationStatus === 'string' ? item.mitigationStatus : null
  };
  if (base?.releaseDate) entry.releaseDate = base.releaseDate;
  if (isOpen && base?.openLicense) entry.openLicense = base.openLicense;
  if (isOpen && !base && !item.isOpenWeights) entry.weightSource = 'model-release';
  if (base?.parametersB) entry.parametersB = base.parametersB;
  if (base?.modalities) entry.modalities = base.modalities;
  if (item.release?.slug || base?.family || famBase?.family) {
    entry.family = base?.family || famBase?.family || { slug: item.release.slug, name: item.shortName || item.name };
  }
  if (inferredEff) entry.effort = inferredEff;
  // A Cyber Index task does not have Intelligence Index timing or token billing.
  return entry;
}

function readTtsHostRows(pageHtml) {
  const records = readFlightRecords(pageHtml);
  let best = [];
  for (const record of records.values()) {
    walk(record, value => {
      if (Array.isArray(value.hostModels) && value.hostModels.length > best.length && value.hostModels.some(h => h?.pricePer1mCharacters != null)) {
        best = value.hostModels;
      }
    });
  }
  return best;
}

async function fetchModels(page, sourceUrl, previous, get = getBuffer, { includeHosts = false, includeMedia = false } = {}) {
  const restoredSources = [];
  const manifests = readManifests(page);
  // Reuse the previous model manifest as first choice, avoiding unrelated media downloads.
  manifests.sort((a, b) => Number(b.path === previous?.manifestPath) - Number(a.path === previous?.manifestPath));
  const errors = [];
  let modelPayload = null, modelManifestPath = null;
  const cachedPayloads = new Map();

  for (const manifest of manifests) {
    const url = new URL(manifest.path, sourceUrl);
    if (url.origin !== new URL(sourceUrl).origin || !url.pathname.startsWith('/data/')) throw new Error('Unexpected manifest URL');
    try {
      const payload = JSON.parse(decryptPayload(await get(url.href), manifest.key));
      cachedPayloads.set(manifest.path, payload);
      if (!Array.isArray(payload?.models)) continue;
      modelPayload = payload;
      modelManifestPath = manifest.path;
      break;
    } catch (error) { errors.push(error.message); }
  }
  if (!modelPayload) throw new Error(`No valid model manifest: ${errors.join('; ')}`);

  let hostMap = null, hostsManifestPath = null;
  let imagePayload = null, videoPayload = null;
  if (includeHosts || includeMedia) {
    const candidates = manifests
      .filter(m => m.path !== modelManifestPath)
      .sort((a, b) => Number(b.path === previous?.hostsManifestPath) - Number(a.path === previous?.hostsManifestPath));
    for (const cand of candidates) {
      if ((!includeHosts || hostMap) && (!includeMedia || (imagePayload && videoPayload))) break;
      try {
        let payload = cachedPayloads.get(cand.path);
        if (!payload) {
          const url = new URL(cand.path, sourceUrl);
          if (url.origin !== new URL(sourceUrl).origin || !url.pathname.startsWith('/data/')) continue;
          payload = JSON.parse(decryptPayload(await get(url.href), cand.key));
          cachedPayloads.set(cand.path, payload);
        }
        if (includeHosts && !hostMap && Array.isArray(payload) && payload.some(item => item?.modelSlug && item?.host?.name)) {
          hostMap = new Map();
          for (const item of payload) {
            if (!item?.modelSlug) continue;
            if (!hostMap.has(item.modelSlug)) hostMap.set(item.modelSlug, []);
            hostMap.get(item.modelSlug).push(item);
          }
          hostsManifestPath = cand.path;
        } else if (includeMedia && !imagePayload && payload?.media?.textToImage) {
          imagePayload = payload;
        } else if (includeMedia && !videoPayload && payload?.media?.textToVideo) {
          videoPayload = payload;
        }
      } catch { /* Optional provider/media manifest; never fail core refresh. */ }
    }
  }

  let mediaModels = [];
  if (includeMedia) {
    const [ttsRows, details] = await Promise.all([
      get(new URL('/text-to-speech', sourceUrl).href)
        .then(buffer => readTtsHostRows(buffer.toString('utf8')))
        .catch(error => { console.warn('TTS source: ' + error.message); return []; }),
      mediaDetails({sourceUrl, get, readFlightRecords, imagePayload, videoPayload})
    ]);
    restoredSources.push(...details.degraded);
    const previousRows = Array.isArray(previous?.mediaModels) ? previous.mediaModels : [];
    for (const kind of ['image', 'video', 'tts']) {
      const prev = previousRows.filter(m => m.mediaKind === kind);
      let rows = [];
      try {
        rows = buildMediaModels({
          imagePayload: kind === 'image' ? imagePayload : null,
          videoPayload: kind === 'video' ? videoPayload : null,
          ttsRows: kind === 'tts' ? ttsRows : [], details: details.results, previous: prev
        });
      } catch (error) { console.warn('Media ' + kind + ': ' + error.message); }
      const missing = degradedTasks(rows, prev, kind);
      if (missing.length) {
        console.warn('Media ' + kind + ' incomplete (' + missing.join(', ') + '), retaining the last complete track.');
        restoredSources.push('media.' + kind);
        rows = prev;
      }
      mediaModels.push(...rows);
    }
    if (mediaModels.length) validateRows(mediaModels, 1, 'media-model');
  }

  const capMap = new Map();
  if (Array.isArray(modelPayload.capabilityModels)) {
    for (const capItem of modelPayload.capabilityModels) {
      if (capItem?.id && capItem?.capabilities) capMap.set(capItem.id, capItem.capabilities);
    }
  }

  const models = modelPayload.models.map(m => simplifyModel(m, capMap, hostMap)).filter(Boolean);
  if (includeHosts && !hostMap && Array.isArray(previous?.models)) {
    const prevProvidersById = new Map(
      previous.models.filter(m => m?.id && Array.isArray(m.providers) && m.providers.length >= 2).map(m => [m.id, m.providers])
    );
    if (prevProvidersById.size) {
      for (const m of models) {
        const prevProv = prevProvidersById.get(m.id);
        if (!m.providers && prevProv) m.providers = prevProv;
      }
      restoredSources.push('providers');
      hostsManifestPath = previous?.hostsManifestPath || null;
    }
  }
  validateRows(models, 50, 'model');

  const byId = new Map(models.map(m => [m.id, m]));
  const bySlug = new Map(models.filter(m => m.slug).map(m => [m.slug, m]));
  const byFamily = new Map();
  for (const m of models) {
    const fSlug = m.family?.slug;
    if (fSlug && (!byFamily.has(fSlug) || m.intelligenceIndex > byFamily.get(fSlug).intelligenceIndex)) {
      byFamily.set(fSlug, m);
    }
  }
  // Enrich byId/bySlug from raw upstream models that lacked positive general-index pricing
  for (const rawM of modelPayload.models) {
    if (!rawM?.id || byId.has(rawM.id)) continue;
    const meta = modelMetadata(rawM);
    if (!meta) continue;
    byId.set(rawM.id, meta);
    if (meta.slug && !bySlug.has(meta.slug)) bySlug.set(meta.slug, meta);
  }
  let cyberModels = [];
  if (Array.isArray(modelPayload.cyberIndexModels)) {
    cyberModels = modelPayload.cyberIndexModels.map(c => simplifyCyberModel(c, byId, bySlug, byFamily)).filter(Boolean);
    if (cyberModels.length >= 3) validateRows(cyberModels, 3, 'cyber-model');
    else cyberModels = [];
  }
  if (cyberModels.length < Math.max(3, (previous?.cyberModels?.length || 0) * 0.6) && Array.isArray(previous?.cyberModels) && previous.cyberModels.length >= 3) {
    restoredSources.push('cyber');
    cyberModels = previous.cyberModels.map(row => {
      const clean = {...row};
      for (const key of ['timeSec','subscores','domainScores','frontierScores','expertElo','providers','costBreakdown','outTokens']) delete clean[key];
      return clean;
    });
  }
  const changelog = simplifyChangelog(modelPayload.changelog, modelPayload.models);

  const unpricedModels = modelPayload.models.filter(m => m?.id && m.name && Number.isFinite(m.intelligenceIndex) && m.intelligenceIndex >= 0 && m.intelligenceIndex <= 100 && !models.some(x => x.id === m.id))
    .map(m => ({ id: m.id, name: m.name, creator: creator(m.creator), intelligenceIndex: m.intelligenceIndex }))
    .sort((a, b) => b.intelligenceIndex - a.intelligenceIndex || a.id.localeCompare(b.id));
  return { models, cyberModels, mediaModels, changelog, manifestPath: modelManifestPath, hostsManifestPath, unpricedModels, restoredSources };
}

const VOLATILE_SNAPSHOT_KEYS = new Set([
  'designWebBattles',
  'designUiBattles',
  'designAvgCostUsd',
  'battles',
  'sessions',
  'chatVotes',
  'webdevVotes',
  'docVotes',
  'votes',
  'manifestPath',
  'hostsManifestPath',
  'ttfaMs',
  'cps',
  'timeSec'
]);

function sourceHealth(cached, previous) {
  const health = {cached};
  if (cached.length) health.retainedAt = Object.fromEntries(cached.map(key=>[key,
    previous?.sourceHealth?.retainedAt?.[key] ?? previous?.updatedAt ?? null]));
  return health;
}

function comparable(snapshot) {
  const { updatedAt: _updated, diffEvents: _events, ...data } = snapshot;
  return JSON.stringify(data, (key, value) => {
    if (VOLATILE_SNAPSHOT_KEYS.has(key)) return undefined;
    // Facet tuples keep sample sizes for offline recalculation. New scores
    // and changes in the derived indices are compared separately.
    if (key === 'facets' && value) return Object.fromEntries(Object.entries(value)
      .map(([cat, rows]) => [cat, rows.map(([id, score]) => [id, score])]));
    return value;
  });
}

// Ignore routine jitter. Compare against the last published snapshot so
// gradual drift eventually crosses the threshold. Times are in seconds,
// except for TTS time-to-first-audio, which is in milliseconds.
function hasMaterialLatencyShift(previous, output) {
  function shifted(a, b, minimum) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.isFinite(a) !== Number.isFinite(b);
    return Math.abs(b - a) >= Math.max(minimum, a * 0.2);
  }
  for (const [suite, noiseFloor] of [['models', 15], ['codingAgents', 15], ['decisionModels', 0.005], ['mediaModels', 0.1]]) {
    const prevById = new Map((previous?.[suite] || []).map(r => [r.id, r]));
    for (const cur of output?.[suite] || []) {
      const old = prevById.get(cur.id);
      if (!old) continue;
      if (shifted(old.timeSec, cur.timeSec, noiseFloor)) return true;
      if (suite === 'decisionModels') {
        for (const [key, value] of Object.entries(cur.decisions || {})) {
          if (shifted(old.decisions?.[key]?.timeSec, value.timeSec, noiseFloor)) return true;
        }
      }
      if (cur.mediaKind === 'tts' && (shifted(old.mediaRaw?.ttfaMs, cur.mediaRaw?.ttfaMs, 30)
          || shifted(old.mediaRaw?.cps, cur.mediaRaw?.cps, 5))) return true;
      if (cur.providers?.length) {
        const oldHosts = new Map((old.providers || []).map(p => [p.host, p.timeSec]));
        if (cur.providers.some(p => shifted(oldHosts.get(p.host), p.timeSec, noiseFloor))) return true;
      }
    }
  }
  return false;
}

async function writeSnapshot(outPath, output, previous) {
  if (previous && comparable(previous) === comparable(output) && !hasMaterialLatencyShift(previous, output)) return false;
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const temporary = `${outPath}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(output, null, 2) + '\n', 'utf8');
    await fs.rename(temporary, outPath);
  } finally { await fs.rm(temporary, { force: true }); }
  return true;
}

async function main() {
  const sourceUrlFile = path.resolve(process.env.SOURCE_URL_FILE || path.join(root, 'source-url.txt'));
  let sourceUrl = process.env.SOURCE_URL;
  if (!sourceUrl) {
    try { sourceUrl = (await fs.readFile(sourceUrlFile, 'utf8')).trim(); } catch { sourceUrl = DEFAULT_SOURCE; }
  }
  const codingAgentSourceUrl = process.env.CODING_SOURCE_URL || CODING_SOURCE;
  const outPath = path.resolve(process.env.DATA_OUTPUT || path.join(root, 'data/current.json'));
  let previous;
  try { previous = JSON.parse(await fs.readFile(outPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const modelPage = await getBuffer(sourceUrl);
  const { models, cyberModels, mediaModels, changelog, manifestPath, hostsManifestPath, unpricedModels, restoredSources } = await fetchModels(modelPage.toString('utf8'), sourceUrl, previous, getBuffer, { includeHosts: true, includeMedia: true });
  const frontierModels = buildFrontierModels(models);
  const offline = process.env.DISABLE_EXTERNAL_ARENAS === '1';
  const [arena, lb, tokenPrices, decisions, coding] = await Promise.all([
    offline ? fetchHumanArenas(models, previous, async () => { throw new Error('disabled'); })
      : fetchHumanArenas(models, previous),
    offline ? { ...bindLiveBench(previous?.orgLeaderboards?.livebench, models), cached: ['livebench'] }
      : fetchLiveBench(models, previous),
    attachTokenRates(models, previous, async url => readFlightRecords((await getBuffer(url)).toString('utf8'))),
    fetchDecisions(previous, getBuffer, readFlightRecords),
    fetchCodingAgents(models, previous, () => getBuffer(codingAgentSourceUrl))
  ]);
  const { humanArenaModels, lmArenaPublishDate, arenaBoards } = arena;
  const { board: livebenchBoard, byModelId: livebenchByModelId } = lb;
  if (tokenPrices.cached) restoredSources.push('tokenRates');
  if (coding.cached) restoredSources.push('codingAgents');
  if (decisions.cached) restoredSources.push('decisions');
  const cached = [...new Set([...restoredSources, ...arena.cached, ...lb.cached])].sort();
  if (livebenchByModelId.size) {
    for (const m of models) {
      const lb = livebenchByModelId.get(m.id);
      if (lb) m.livebench = lb;
    }
    for (const fm of frontierModels) {
      const lb = livebenchByModelId.get(fm.id);
      if (lb) fm.livebench = lb;
    }
  }
  const orgLeaderboards = {
    ...(livebenchBoard ? { livebench: livebenchBoard } : {}),
    ...arenaBoards
  };
  const {version: codingAgentIndexVersion, rows: codingAgents, excluded: codingAgentExcludedCount} = coding;
  const output = {
    schemaVersion: 4, source: 'Artificial Analysis', sourceUrl, manifestPath,
    ...(hostsManifestPath ? { hostsManifestPath } : {}),
    updatedAt: new Date().toISOString(), updateIntervalHours: 2,
    sourceHealth: sourceHealth(cached, previous),
    ...(changelog.length ? { changelog } : {}),
    modelIndexVersion: modelPage.toString('utf8').match(/Artificial Analysis Intelligence Index v([\d.]+)/)?.[1] || null,
    modelCount: models.length, models, unpricedModels,
    tokenPriceSource: TOKEN_PRICE_URL, tokenPriceCount: tokenPrices.count,
    decisionSource: DECISION_INDEX_URL, decisionVersion: decisions.version,
    decisionCount: decisions.rows.length, decisionUnpriced: decisions.excluded, decisionModels: decisions.rows,
    preferenceVersion: require('../modules/preferences.mjs').PREFERENCE_VERSION,
    frontierVersion: require('../modules/benchmarks.mjs').FRONTIER_VERSION,
    ...(frontierModels.length ? {
      frontierMethodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
      frontierModelCount: frontierModels.length,
      frontierModels
    } : {}),
    ...(humanArenaModels.length ? {
      lmArenaSourceUrl: 'https://arena.ai/leaderboard',
      designArenaSourceUrl: 'https://intelligence.ai/leaderboard/code/website',
      ...(lmArenaPublishDate ? { lmArenaPublishDate } : {}),
      humanArenaCount: humanArenaModels.length,
      humanArenaModels
    } : {}),
    ...(Object.keys(orgLeaderboards).length ? { orgLeaderboards } : {}),
    codingAgentSourceUrl,
    codingAgentMethodologyUrl: 'https://artificialanalysis.ai/methodology/coding-agents-benchmarking',
    codingAgentIndexVersion,
    codingAgentCount: codingAgents.length,
    codingAgentExcludedCount,
    codingAgents,
    ...(cyberModels.length ? {
      cyberSourceUrl: 'https://artificialanalysis.ai/cyber',
      cyberModelCount: cyberModels.length,
      cyberModels
    } : {}),
    ...(mediaModels.length ? {
      mediaVersion: require('../modules/media.mjs').MEDIA_VERSION,
      mediaSourceUrl: 'https://artificialanalysis.ai/image/leaderboard/text-to-image',
      mediaModelCount: mediaModels.length,
      mediaModels
    } : {})
  };
  const diffEvents = buildSnapshotDiff(output, previous);
  if (diffEvents.length) output.diffEvents = diffEvents;
  const coverage = verifySnapshot(output, previous);
  console.log('Frontier coverage:', coverage);
  if (cached.length) console.warn('::warning::Using cached tables: ' + cached.join(', '));
  const changed = await writeSnapshot(outPath, output, previous);
  console.log(`${changed ? 'Wrote' : 'Unchanged:'} ${models.length} models (${tokenPrices.count} token prices), ${decisions.rows.length} decision, ${frontierModels.length} frontier, ${humanArenaModels.length} human-arena, ${livebenchBoard?.rows?.length || 0} livebench, ${codingAgents.length} coding agents, ${cyberModels.length} cyber, ${mediaModels.length} media; checked ${new Date().toISOString()}`);
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,
    `### Multi-source benchmark data check\n- Checked: ${new Date().toISOString()}\n- Models: ${models.length}\n- Token prices by exact ID: ${tokenPrices.count}\n- Decision Index v${decisions.version}: ${decisions.rows.length} priced, ${decisions.excluded.length} without price\n- Frontier hard-eval models: ${frontierModels.length}\n- Human & Aesthetic Arena models: ${humanArenaModels.length}\n- LiveBench 2.0 models: ${livebenchBoard?.rows?.length || 0} (matched ${livebenchBoard?.matchedCount || 0})\n- Coding-agent variants: ${codingAgents.length}\n- Cyber-index models: ${cyberModels.length}\n- Multimodal generation models (Image/Video/TTS): ${mediaModels.length}\n- Excluded coding-agent rows without comparable score/cost: ${output.codingAgentExcludedCount}\n- Cached sources: ${cached.join(', ') || 'none'}\n- Snapshot changed: ${changed}\n`);
}

module.exports = { hasMaterialLatencyShift, fetchCodingAgents, sourceHealth, modelMetadata, validateCodingScores, openBaseWeights, getBuffer, readFlightRecords, readManifests, decryptPayload, simplifyModel, simplifyCyberModel, simplifyChangelog, buildFrontierModels, eloToWinPct, buildModelArenaIndex, buildHumanArenaModels, fetchHumanArenas, parseSimpleCsv, parseLiveBenchData, fetchLiveBench, buildOrgArenaBoards, readTtsHostRows, cleanMediaShortName, buildMediaModels, buildSnapshotDiff, resolveFlightReference, readCodingRows, expectedCodingComponents, simplifyCodingAgent, canonicalizeCodingAgents, validateRows, fetchModels, writeSnapshot };
if (require.main === module) main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
