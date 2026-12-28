const { creator, numOrNull, validateRows } = require('./normalize.cjs');

const {rankScores} = require('../modules/benchmarks.mjs');
const {MEDIA_TASKS, mediaTasks, mediaPercentile, projectMedia, mediaDivisor} = require('../modules/media.mjs');

const GENERIC_MEDIA_TIERS = /^(?:standard|neural|generative|long-form|studio|journey|wavenet|polyglot|hd|turbo|flash|pro|lite|mini)$/i;

function cleanMediaShortName(raw, fullName = '', creatorName = '') {
  const stripNoise = str => String(str || '')
    .replace(/\s*\((?:Gemini|Tencent|Alibaba|OpenAI|ByteDance)[^)]{8,}\)$/i, '')
    .replace(/\s*\((?:\d{4}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{4})\)$/i, '')
    .trim();
  let cleaned = stripNoise(raw) || String(raw || '').trim();
  const cleanFull = stripNoise(fullName);
  if (GENERIC_MEDIA_TIERS.test(cleaned) && cleanFull && !GENERIC_MEDIA_TIERS.test(cleanFull)) {
    cleaned = cleanFull;
  }
  if (GENERIC_MEDIA_TIERS.test(cleaned) && creatorName && creatorName !== 'Other') {
    cleaned = `${creatorName} ${cleaned}`;
  }
  return cleaned;
}

// The public detail pages also contain separate silent-video experiments.
// Only take intervals when the task, UUID and actual Elo all agree.
function readDetail(records) {
  const byId = new Map();
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    const row = value.values;
    if (typeof row?.id === 'string' && Number.isFinite(row.elo) && row.storedRank > 0) {
      const entries = byId.get(row.id) || [];
      entries.push(row);
      byId.set(row.id, entries);
    } else for (const child of Object.values(value)) visit(child);
  }
  for (const record of records.values()) visit(record);
  return byId;
}

async function mediaDetails({sourceUrl, get, readFlightRecords, imagePayload, videoPayload}) {
  const results = {}, degraded = [];
  await Promise.all(MEDIA_TASKS.filter(t => t.kind !== 'tts').map(async task => {
    const source = (task.kind === 'image' ? imagePayload : videoPayload)?.media?.[task.field];
    if (!source?.length) return;
    try {
      const page = (await get(new URL(task.path, sourceUrl).href)).toString('utf8');
      const rows = readDetail(readFlightRecords(page));
      if (source.filter(r => rows.has(r.id)).length < source.length * 0.8) throw new Error('incomplete board');
      results[task.id] = {rows, version: page.match(/<title>(AA-[\w-]+ v[\d.]+) Leaderboard/)?.[1]};
    } catch (e) {
      degraded.push('media.details.' + task.id);
      console.warn('Missing media details for ' + task.id + ': ' + e.message);
    }
  }));
  return {results, degraded: degraded.sort()};
}

function taskScores(tasks) {
  const ranks = rankScores(tasks, r => r.elo);
  const sizes = new Map();
  for (const {rank} of ranks.values()) sizes.set(rank, (sizes.get(rank) || 0) + 1);
  return tasks.map(item => {
    const {rank, count} = ranks.get(item.id);
    const stats = {rank, last: rank + sizes.get(rank) - 1, count};
    return {item, stats, score: mediaPercentile(stats)};
  });
}

function openLink(url) {
  return typeof url === 'string' && /^https:\/\//i.test(url);
}

function buildMediaModels({ imagePayload, videoPayload, ttsRows = [], details = {}, previous = [] } = {}) {
  const out = [];
  const old = new Map(previous.map(r => [r.id, r]));
  for (const [kind, payload, prefix, unitZh, unitEn] of [
    ['image', imagePayload, 'img:', '每张图', '/ image'],
    ['video', videoPayload, 'vid:', '每 5 秒视频', '/ 5s clip']
  ]) {
    if (!payload?.media) continue;
    const byId = new Map();
    const metadata = new Map();
    for (const arr of Object.values(payload[kind + 'Leaderboards'] || {})) {
      for (const m of Array.isArray(arr) ? arr : []) if (m?.id) metadata.set(m.id, m);
    }
    for (const {id: key, field} of mediaTasks(kind)) {
      const raw = payload.media[field];
      if (!Array.isArray(raw)) continue;
      const measured = raw.filter(r => typeof r?.id === 'string' && r.id && r.name?.trim()
        && Number.isFinite(r.elo) && r.elo > 0);
      if (new Set(measured.map(r => r.id)).size !== measured.length) throw new Error('Duplicate UUID in ' + field);
      for (const {item, stats, score} of taskScores(measured)) {
        // Unpriced models still count toward the percentile distribution.
        if (!Number.isFinite(item.price) || item.price <= 0) continue;
        const rows = details[key]?.rows?.get(item.id) || [];
        const matches = rows.filter(r => Math.abs(r.elo - item.elo) < 0.005);
        const detail = matches.length === 1 ? matches[0] : null;
        const meta = detail || rows[0] || metadata.get(item.id);
        const id = prefix + item.id;
        const vendor = creator(item.creator || meta?.creator);
        const name = GENERIC_MEDIA_TIERS.test(item.name.trim()) && vendor.name !== 'Other'
          ? vendor.name + ' ' + item.name.trim() : item.name;
        const row = byId.get(id) || {
          id, slug: item.slug || item.id, name,
          shortName: cleanMediaShortName(meta?.shortName || item.name, name, vendor.name),
          mediaKind: kind, mediaTask: key, creator: vendor, isReasoning: false, isOpenWeights: false,
          mediaScores: {}, mediaCosts: {}, mediaStats: {}, mediaRaw: {kind, unitZh, unitEn}
        };
        const release = meta?.releaseDate || old.get(id)?.releaseDate;
        if (release) row.releaseDate = release;
        row.isOpenWeights ||= openLink(meta?.openWeightsUrl) || openLink(item.openWeightsUrl)
          || (!meta && !!old.get(id)?.isOpenWeights && !!old.get(id).mediaStats);
        if (details[key]?.version) stats.version = details[key].version;
        if (Number.isFinite(item.ciDelta) && item.ciDelta >= 0) stats.ci = item.ciDelta;
        if (Number.isInteger(detail?.appearances)) stats.votes = detail.appearances;
        if (detail?.rankLower > 0 && detail.rankUpper >= detail.rankLower) {
          stats.range = [detail.rankLower, detail.rankUpper];
        }
        row.mediaStats[key] = stats;
        row.mediaRaw[key + 'Elo'] = numOrNull(item.elo, 2);
        row.mediaScores[key] = score;
        row.mediaCosts[key] = numOrNull(item.price / mediaDivisor(kind), 8);
        byId.set(id, row);
      }
    }
    for (const row of byId.values()) out.push(projectMedia(row, row.mediaTask));
  }

  const speech = new Map();
  for (const host of Array.isArray(ttsRows) ? ttsRows : []) {
    const m = host?.model;
    if (!host?.isRepresentative || !m?.id || !m.name?.trim() || !Number.isFinite(m.qualityElo) || m.qualityElo <= 0) continue;
    const price = Number.isFinite(host.pricePer1mCharacters) && host.pricePer1mCharacters > 0 ? host.pricePer1mCharacters : Infinity;
    if (!speech.has(m.id) || price < speech.get(m.id).price) {
      speech.set(m.id, {id: m.id, elo: m.qualityElo, price, host});
    }
  }
  for (const {item, stats, score} of taskScores([...speech.values()])) {
    if (!Number.isFinite(item.price)) continue;
    const h = item.host, m = h.model;
    const timeSec = numOrNull(h.performance?.medianGenerationTimeSeconds, 2);
    const ttfaMs = numOrNull(h.latencyPerformance?.medianTimeToFirstAudioMs, 0);
    const vendor = creator(m.creator || h.host);
    const name = GENERIC_MEDIA_TIERS.test(m.name.trim()) && vendor.name !== 'Other'
      ? vendor.name + ' ' + m.name.trim() : m.name;
    out.push(projectMedia({
      id: 'tts:' + m.id, slug: m.slug || m.id, name,
      shortName: cleanMediaShortName(m.shortName || m.name, name, vendor.name),
      mediaKind: 'tts', creator: vendor, isReasoning: false, isOpenWeights: m.isOpenWeights === true,
      ...(m.releaseDate ? {releaseDate: m.releaseDate} : {}),
      ...(timeSec > 0 ? {timeSec} : {}),
      mediaScores: {tts: score}, mediaCosts: {tts: numOrNull(item.price / 1000, 8)},
      mediaStats: {tts: stats},
      mediaRaw: {
        kind: 'tts', unitZh: '每千字符', unitEn: '/ 1k chars',
        ttsElo: numOrNull(m.qualityElo, 2), pricePer1mChars: numOrNull(item.price, 4),
        ttfaMs: ttfaMs > 0 ? ttfaMs : null, cps: numOrNull(h.performance?.medianCharactersPerSecond, 1)
      }
    }, 'tts'));
  }

  // Disambiguate duplicate shortNames within the same modality so chart/table labels stay unique.
  const shortBuckets = new Map();
  for (const entry of out) {
    const key = `${entry.mediaKind}::${String(entry.shortName || '').trim().toLowerCase()}`;
    if (!shortBuckets.has(key)) shortBuckets.set(key, []);
    shortBuckets.get(key).push(entry);
  }
  for (const group of shortBuckets.values()) {
    if (group.length < 2) continue;
    const distinctNames = new Set(group.map(e => String(e.name || '').trim().toLowerCase()));
    if (distinctNames.size > 1) {
      for (const e of group) {
        if (e.name && e.name.trim()) e.shortName = e.name.trim();
      }
    }
    const stillDup = new Map();
    for (const e of group) {
      const k = String(e.shortName || '').trim().toLowerCase();
      if (!stillDup.has(k)) stillDup.set(k, []);
      stillDup.get(k).push(e);
    }
    for (const sub of stillDup.values()) {
      if (sub.length < 2) continue;
      const slugs = sub.map(e => String(e.slug || ''));
      const shortestSlug = slugs.reduce((a, b) => (a.length <= b.length ? a : b));
      for (const e of sub) {
        const slug = String(e.slug || '');
        if (slug.length > shortestSlug.length && slug.startsWith(`${shortestSlug}-`)) {
          const qual = slug.slice(shortestSlug.length + 1).replace(/[-_]+/g, ' ').trim();
          if (qual) e.shortName = `${e.shortName} (${qual})`;
        }
      }
    }
  }

  if (out.length) validateRows(out, 1, 'media-model');
  return out;
}

function degradedTasks(rows, previous, kind) {
  const missing = [];
  if (previous.length >= 5 && rows.length < previous.length * 0.65) missing.push(kind);
  for (const {id} of mediaTasks(kind)) {
    const count = list => list.filter(r => Number.isFinite(r.mediaScores?.[id])).length;
    if (count(previous) >= 5 && count(rows) < count(previous) * 0.65) missing.push(id);
  }
  return missing;
}

module.exports = { degradedTasks, buildMediaModels, cleanMediaShortName, readDetail, mediaDetails };
