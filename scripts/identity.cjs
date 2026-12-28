const EFFORT_SLUGS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'persistent']);
const HIGH_EFFORTS = new Set(['high', 'xhigh', 'max', 'persistent', 'default']);
function canonArenaSlug(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .toLowerCase()
    .trim()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b202\d(\d{4})\b/g, '$1')
    .replace(/\b(?:full|latest|chat)\b/g, ' ')
    .replace(/-1\.0\b/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function stripDateStamp(slug) {
  return slug.replace(/-\d{4}$/, '');
}

function parseExternalIdentity(rawName, knownFamilies) {
  if (!rawName || typeof rawName !== 'string') return { base: '', effort: null };
  let effort = null;
  const parenMatches = [...rawName.matchAll(/\(([^)]+)\)/g)];
  for (const m of parenMatches) {
    const tokens = m[1].toLowerCase().split(/[\s,/+-]+/).filter(Boolean);
    const hit = tokens.find(t => EFFORT_SLUGS.has(t));
    if (hit) { effort = hit; break; }
  }
  let base = canonArenaSlug(rawName);
  if (!effort && !knownFamilies.has(base) && !knownFamilies.has(stripDateStamp(base))) {
    const parts = base.split('-');
    const tail = parts[parts.length - 1];
    if (parts.length >= 2 && EFFORT_SLUGS.has(tail)) {
      const prefix = parts.slice(0, -1).join('-');
      if (knownFamilies.has(prefix) || knownFamilies.has(stripDateStamp(prefix)) || !prefix.startsWith('qwen')) {
        base = prefix;
        effort = tail;
      }
    }
  }
  return { base, effort };
}

function isLowOrNonReasoningModel(m) {
  const eff = m?.effort?.slug || '';
  return ['low', 'minimal'].includes(eff)
    || /non-reasoning/i.test(m?.slug || '')
    || /\(non-reasoning\)/i.test(m?.name || '');
}

function buildModelArenaIndex(models) {
  const familyBuckets = new Map();
  const knownFamilies = new Set();
  for (const m of models) {
    const famRaw = m.family?.slug || m.slug || m.shortName || m.name;
    const famSlug = canonArenaSlug(famRaw);
    if (!famSlug) continue;
    knownFamilies.add(famSlug);
    const stripped = stripDateStamp(famSlug);
    if (stripped) knownFamilies.add(stripped);
    if (!familyBuckets.has(famSlug)) familyBuckets.set(famSlug, []);
    familyBuckets.get(famSlug).push(m);
  }

  const aliasToFamily = new Map();
  const primaryByFamily = new Map();
  const byFamilyEffort = new Map();
  const vendorPrefixes = ['tencent-', 'nvidia-', 'alibaba-', 'meta-', 'mistral-', 'moonshot-', 'baidu-', 'bytedance-', 'amazon-', 'microsoft-'];

  // Register exact family slugs first so derived fallback aliases never shadow a real family (e.g. step-5 vs step-5-preview).
  for (const famSlug of familyBuckets.keys()) {
    aliasToFamily.set(famSlug, famSlug);
  }

  for (const [famSlug, list] of familyBuckets.entries()) {
    const stripped = stripDateStamp(famSlug);
    if (stripped && !aliasToFamily.has(stripped)) aliasToFamily.set(stripped, famSlug);
    const noPreview = famSlug.replace(/-preview\b/g, '');
    if (noPreview && !aliasToFamily.has(noPreview)) aliasToFamily.set(noPreview, famSlug);
    const strippedNoPreview = stripDateStamp(noPreview);
    if (strippedNoPreview && !aliasToFamily.has(strippedNoPreview)) aliasToFamily.set(strippedNoPreview, famSlug);
    for (const vp of vendorPrefixes) {
      if (famSlug.startsWith(vp) && famSlug.length > vp.length + 1) {
        const shortAlias = famSlug.slice(vp.length);
        if (!aliasToFamily.has(shortAlias)) aliasToFamily.set(shortAlias, famSlug);
        const shortNoPreview = shortAlias.replace(/-preview\b/g, '');
        if (shortNoPreview && !aliasToFamily.has(shortNoPreview)) aliasToFamily.set(shortNoPreview, famSlug);
      }
    }

    // Primary model of a family: exact slug === family.slug, otherwise highest intelligenceIndex that isn't low/minimal/non-reasoning.
    // Never fall back to a low/minimal/non-reasoning variant when the flagship variant is absent from priced models.
    const exactPrimary = list.find(m => m.slug && m.family?.slug && m.slug === m.family.slug && !isLowOrNonReasoningModel(m));
    const nonLow = list.filter(m => !isLowOrNonReasoningModel(m));
    const best = exactPrimary || (nonLow.length ? [...nonLow].sort((a, b) => b.intelligenceIndex - a.intelligenceIndex)[0] : null);
    if (best) primaryByFamily.set(famSlug, best);

    for (const m of list) {
      const eff = m.effort?.slug || 'default';
      const key = `${famSlug}::${eff}`;
      if (!byFamilyEffort.has(key) || m.intelligenceIndex > byFamilyEffort.get(key).intelligenceIndex) {
        byFamilyEffort.set(key, m);
      }
      const nameAlias = canonArenaSlug(m.shortName || m.name);
      if (nameAlias && !aliasToFamily.has(nameAlias) && !EFFORT_SLUGS.has(nameAlias.split('-').pop())) {
        aliasToFamily.set(nameAlias, famSlug);
      }
    }
  }

  function resolve(rawName) {
    const { base, effort } = parseExternalIdentity(rawName, knownFamilies);
    if (!base) return null;
    const explicitDate = base.match(/-(\d{4})$/)?.[1] || null;
    const dequant = base.replace(/-(?:nvfp4|fp8|fp4|int4|int8|bf16|awq)$/i, '');
    const noPreview = base.replace(/-preview\b/g, '');
    const dequantNoPreview = dequant.replace(/-preview\b/g, '');
    const altBases = [
      base,
      dequant,
      stripDateStamp(base),
      stripDateStamp(dequant),
      noPreview,
      dequantNoPreview,
      stripDateStamp(dequantNoPreview),
      dequant.replace(/-0$/, ''),
      dequant.replace(/^nemotron-super-vl-3-5$/, 'nemotron-3-5-super-vl')
    ];
    let famSlug = null;
    for (const candidate of altBases) {
      if (!candidate) continue;
      const found = aliasToFamily.get(candidate) || aliasToFamily.get(stripDateStamp(candidate));
      if (!found) continue;
      // Never conflate two different explicit MMDD checkpoints (e.g. -0910 vs -1017)
      const famDate = found.match(/-(\d{4})$/)?.[1] || null;
      if (explicitDate && famDate && explicitDate !== famDate) continue;
      famSlug = found;
      break;
    }
    if (!famSlug) return null;
    if (effort) {
      const exact = byFamilyEffort.get(`${famSlug}::${effort}`);
      if (exact) return exact;
      const list = familyBuckets.get(famSlug) || [];
      if (list.length === 1 && HIGH_EFFORTS.has(effort)) {
        const only = list[0];
        const onlyEff = only.effort?.slug || 'default';
        if (HIGH_EFFORTS.has(onlyEff)) return only;
      }
      return null;
    }
    return primaryByFamily.get(famSlug) || null;
  }

  return { resolve, knownFamilies, primaryByFamily };
}

module.exports = { canonArenaSlug, stripDateStamp, buildModelArenaIndex, HIGH_EFFORTS };
