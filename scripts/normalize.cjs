function creator(value) {
  const raw = typeof value?.name === 'string' ? value.name.trim() : '';
  const name = raw === 'Bytedance' ? 'ByteDance' : (raw || 'Other');
  return { name, color: /^#(?:[0-9a-f]{3}){1,2}$/i.test(value?.color || '') ? value.color : '#777777' };
}

function numOrNull(value, digits = 6) {
  return typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function pctOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? Number((value * 100).toFixed(2)) : null;
}

function slimDerivedBase(m) {
  const base = {
    id: m.id,
    slug: m.slug,
    name: m.name,
    shortName: m.shortName,
    cost: m.cost,
    creator: m.creator,
    isReasoning: !!m.isReasoning,
    isOpenWeights: !!m.isOpenWeights,
    deprecated: !!m.deprecated
  };
  if (m.releaseDate) base.releaseDate = m.releaseDate;
  if (m.openLicense) base.openLicense = m.openLicense;
  if (m.parametersB) base.parametersB = m.parametersB;
  if (m.modalities) base.modalities = m.modalities;
  if (m.family) base.family = m.family;
  if (m.effort) base.effort = m.effort;
  if (m.timeSec) base.timeSec = m.timeSec;
  return base;
}

function eloToWinPct(elo, baseline = 1380, scale = 400) {
  if (typeof elo !== 'number' || !Number.isFinite(elo) || !Number.isFinite(scale) || scale <= 0) return null;
  const pct = 100 / (1 + 10 ** ((baseline - elo) / scale));
  return Number(pct.toFixed(2));
}

function validateRows(rows, minimum, name) {
  if (rows.length < minimum) throw new Error(`Unexpectedly low ${name} count: ${rows.length}`);
  if (rows.some(row => !row || typeof row.id !== 'string' || !row.id.trim() || typeof row.name !== 'string' || !row.name.trim()
    || !Number.isFinite(row.cost) || row.cost <= 0 || !Number.isFinite(row.intelligenceIndex) || row.intelligenceIndex < 0 || row.intelligenceIndex > 100)) {
    throw new Error('Invalid ' + name + ' identity, cost or score');
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error(`Duplicate ${name} IDs`);
  rows.sort((a, b) => a.cost - b.cost || b.intelligenceIndex - a.intelligenceIndex || a.id.localeCompare(b.id));
}


module.exports = { creator, numOrNull, pctOrNull, slimDerivedBase, eloToWinPct, validateRows };
