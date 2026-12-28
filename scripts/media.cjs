const { creator, numOrNull, eloToWinPct, validateRows } = require('./normalize.cjs');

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

function buildMediaModels({ imagePayload = null, videoPayload = null, ttsRows = [] } = {}) {
  const out = [];

  if (imagePayload?.media) {
    const lbMeta = new Map();
    for (const arr of Object.values(imagePayload.imageLeaderboards || {})) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (item?.id && !lbMeta.has(item.id)) lbMeta.set(item.id, item);
      }
    }
    const byId = new Map();
    const ingestImg = (arr, field) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (!item?.id || typeof item.name !== 'string' || !Number.isFinite(item.price) || item.price <= 0 || !Number.isFinite(item.elo)) continue;
        let rec = byId.get(item.id);
        if (!rec) {
          rec = { item, t2iElo: null, editElo: null, pricePer1k: item.price };
          byId.set(item.id, rec);
        }
        rec[field] = Number(item.elo.toFixed(2));
        if (item.price < rec.pricePer1k) rec.pricePer1k = item.price;
      }
    };
    ingestImg(imagePayload.media.textToImage, 't2iElo');
    ingestImg(imagePayload.media.imageEditing, 'editElo');

    for (const [rawId, rec] of byId.entries()) {
      const meta = lbMeta.get(rawId);
      const t2i = rec.t2iElo !== null ? eloToWinPct(rec.t2iElo, 1010, 300) : null;
      const imgEdit = rec.editElo !== null ? eloToWinPct(rec.editElo, 1025, 300) : null;
      const parts = [t2i, imgEdit].filter(v => v !== null);
      if (!parts.length) continue;
      const idxScore = Number((parts.reduce((a, b) => a + b, 0) / parts.length).toFixed(2));
      const isOpen = !!(meta?.openWeightsUrl || /\b(flux\.1\s*\[?(?:dev|schnell)|stable diffusion|sdxl|sd\s*3\.5|qwen-image|hidream|hunyuan|cogview|sana)\b/i.test(rec.item.name));
      const imgCreator = creator(rec.item.creator || meta?.creator);
      const entry = {
        id: `img:${rawId}`,
        slug: rec.item.slug || rawId,
        name: GENERIC_MEDIA_TIERS.test(rec.item.name.trim()) && imgCreator.name !== 'Other' ? `${imgCreator.name} ${rec.item.name.trim()}` : rec.item.name,
        shortName: cleanMediaShortName(meta?.shortName || rec.item.name, rec.item.name, imgCreator.name),
        mediaKind: 'image',
        intelligenceIndex: idxScore,
        cost: Number((rec.pricePer1k / 1000).toFixed(6)),
        creator: imgCreator,
        isReasoning: false,
        isOpenWeights: isOpen,
        mediaScores: { t2i, imgEdit, t2v: null, i2v: null, vidEdit: null, tts: null },
        mediaRaw: {
          kind: 'image',
          unitZh: '每张图',
          unitEn: '/ image',
          t2iElo: rec.t2iElo,
          imgEditElo: rec.editElo,
          pricePer1k: Number(rec.pricePer1k.toFixed(2))
        }
      };
      if (meta?.releaseDate) entry.releaseDate = meta.releaseDate;
      out.push(entry);
    }
  }

  if (videoPayload?.media) {
    const lbMeta = new Map();
    for (const arr of Object.values(videoPayload.videoLeaderboards || {})) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (item?.id && !lbMeta.has(item.id)) lbMeta.set(item.id, item);
      }
    }
    const byId = new Map();
    const ingestVid = (arr, field) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (!item?.id || typeof item.name !== 'string' || !Number.isFinite(item.price) || item.price <= 0 || !Number.isFinite(item.elo)) continue;
        let rec = byId.get(item.id);
        if (!rec) {
          rec = { item, t2vElo: null, i2vElo: null, vidEditElo: null, pricePerMin: item.price };
          byId.set(item.id, rec);
        }
        rec[field] = Number(item.elo.toFixed(2));
        if (item.price < rec.pricePerMin) rec.pricePerMin = item.price;
      }
    };
    ingestVid(videoPayload.media.textToVideo, 't2vElo');
    ingestVid(videoPayload.media.imageToVideo, 'i2vElo');
    ingestVid(videoPayload.media.videoEditing, 'vidEditElo');

    for (const [rawId, rec] of byId.entries()) {
      const meta = lbMeta.get(rawId);
      const t2v = rec.t2vElo !== null ? eloToWinPct(rec.t2vElo, 1050, 210) : null;
      const i2v = rec.i2vElo !== null ? eloToWinPct(rec.i2vElo, 1050, 210) : null;
      const vidEdit = rec.vidEditElo !== null ? eloToWinPct(rec.vidEditElo, 1050, 210) : null;
      const parts = [t2v, i2v, vidEdit].filter(v => v !== null);
      if (!parts.length) continue;
      const idxScore = Number((parts.reduce((a, b) => a + b, 0) / parts.length).toFixed(2));
      const isOpen = !!(meta?.openWeightsUrl || /\b(wan\s*2|hunyuanvideo|cogvideo|mochi|ltx-video|skyreels|step-video)\b/i.test(rec.item.name));
      const vidCreator = creator(rec.item.creator || meta?.creator);
      const entry = {
        id: `vid:${rawId}`,
        slug: rec.item.slug || rawId,
        name: GENERIC_MEDIA_TIERS.test(rec.item.name.trim()) && vidCreator.name !== 'Other' ? `${vidCreator.name} ${rec.item.name.trim()}` : rec.item.name,
        shortName: cleanMediaShortName(meta?.shortName || rec.item.name, rec.item.name, vidCreator.name),
        mediaKind: 'video',
        intelligenceIndex: idxScore,
        cost: Number((rec.pricePerMin / 12).toFixed(5)),
        creator: vidCreator,
        isReasoning: false,
        isOpenWeights: isOpen,
        mediaScores: { t2i: null, imgEdit: null, t2v, i2v, vidEdit, tts: null },
        mediaRaw: {
          kind: 'video',
          unitZh: '每 5 秒视频',
          unitEn: '/ 5s clip',
          t2vElo: rec.t2vElo,
          i2vElo: rec.i2vElo,
          vidEditElo: rec.vidEditElo,
          pricePerMin: Number(rec.pricePerMin.toFixed(2))
        }
      };
      if (meta?.releaseDate) entry.releaseDate = meta.releaseDate;
      out.push(entry);
    }
  }

  if (Array.isArray(ttsRows) && ttsRows.length) {
    const byModelId = new Map();
    for (const h of ttsRows) {
      const m = h?.model;
      if (!h?.isRepresentative || !m?.id || typeof m.name !== 'string') continue;
      if (!Number.isFinite(h.pricePer1mCharacters) || h.pricePer1mCharacters <= 0) continue;
      if (!Number.isFinite(m.qualityElo) || m.qualityElo <= 0) continue;
      const prev = byModelId.get(m.id);
      if (!prev || h.pricePer1mCharacters < prev.pricePer1mCharacters) byModelId.set(m.id, h);
    }
    for (const [mId, h] of byModelId.entries()) {
      const m = h.model;
      const ttsScore = eloToWinPct(m.qualityElo, 1105, 300);
      const timeSec = Number.isFinite(h.performance?.medianGenerationTimeSeconds) && h.performance.medianGenerationTimeSeconds > 0
        ? Number(h.performance.medianGenerationTimeSeconds.toFixed(2))
        : null;
      const ttfaMs = Number.isFinite(h.latencyPerformance?.medianTimeToFirstAudioMs) && h.latencyPerformance.medianTimeToFirstAudioMs > 0
        ? Math.round(h.latencyPerformance.medianTimeToFirstAudioMs)
        : null;
      const ttsCreator = creator(m.creator || h.host);
      const ttsFullName = GENERIC_MEDIA_TIERS.test(m.name.trim()) && ttsCreator.name !== 'Other'
        ? `${ttsCreator.name} ${m.name.trim()}`
        : m.name;
      const entry = {
        id: `tts:${mId}`,
        slug: m.slug || mId,
        name: ttsFullName,
        shortName: cleanMediaShortName(m.shortName || m.name, ttsFullName, ttsCreator.name),
        mediaKind: 'tts',
        intelligenceIndex: ttsScore,
        cost: Number((h.pricePer1mCharacters / 1000).toFixed(6)),
        creator: ttsCreator,
        isReasoning: false,
        isOpenWeights: !!m.isOpenWeights,
        ...(timeSec ? { timeSec } : {}),
        mediaScores: { t2i: null, imgEdit: null, t2v: null, i2v: null, vidEdit: null, tts: ttsScore },
        mediaRaw: {
          kind: 'tts',
          unitZh: '每千字语音',
          unitEn: '/ 1k chars',
          ttsElo: Number(m.qualityElo.toFixed(1)),
          pricePer1mChars: Number(h.pricePer1mCharacters.toFixed(2)),
          ttfaMs,
          cps: numOrNull(h.performance?.medianCharactersPerSecond, 1)
        }
      };
      if (m.releaseDate) entry.releaseDate = m.releaseDate;
      out.push(entry);
    }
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

module.exports = { buildMediaModels, cleanMediaShortName };
