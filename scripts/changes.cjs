const {MEDIA_TASKS, projectMedia} = require('../modules/media.mjs');
const { cleanMediaShortName } = require('./media.cjs');

function diffGroupKey(cur, tab) {
  if (tab === 'coding-agents') {
    const raw = cur.modelName || cur.family?.slug?.split(':')[1] || cur.id;
    return String(raw).replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase() || cur.id;
  }
  if (tab === 'models' || tab === 'cyber' || tab === 'decisions') {
    return cur.family?.slug || cur.id;
  }
  return cur.id;
}

function buildSnapshotDiff(output, previous, dateStr = new Date().toISOString().slice(0, 10)) {
  const events = [];
  const rowMeta = cur => ({
    ...(cur.creator?.name && cur.creator.name !== 'Other' ? { creator: cur.creator.name } : {}),
    ...(cur.mediaKind ? { mediaKind: cur.mediaKind, mediaTask: cur.mediaTask } : {})
  });
  const compareSuite = (nextArr, prevArr, tab) => {
    if (!Array.isArray(nextArr) || !Array.isArray(prevArr) || !prevArr.length) return;
    const prevMap = new Map(prevArr.map(r => [r.id, r]));
    const suiteNewEvents = [];
    const suitePriceEvents = [];
    const suiteScoreEvents = [];
    for (const cur of nextArr) {
      if (cur.isUnavailable) continue;
      const old = prevMap.get(cur.id);
      if (old?.isUnavailable) continue;
      const dispName = cleanMediaShortName(cur.shortName || cur.name, cur.name, cur.creator?.name || '');
      const groupKey = diffGroupKey(cur, tab);
      if (!old) {
        suiteNewEvents.push({
          _groupKey: groupKey,
          date: dateStr,
          ...(cur.releaseDate ? { releaseDate: cur.releaseDate } : {}),
          kind: 'new',
          tab,
          id: cur.id,
          name: dispName,
          ...rowMeta(cur),
          score: Number(cur.intelligenceIndex.toFixed(1)),
          cost: cur.cost
        });
        continue;
      }
      if (old.cost > 0) {
        const relCost = (cur.cost - old.cost) / old.cost;
        if (Math.abs(relCost) >= 0.03 && (tab === 'media' || tab === 'decisions' || Math.abs(cur.cost - old.cost) >= 0.0005)) {
          suitePriceEvents.push({
            _groupKey: groupKey,
            _score: cur.intelligenceIndex,
            date: dateStr,
            kind: relCost < 0 ? 'price-drop' : 'price-up',
            tab,
            id: cur.id,
            name: dispName,
            ...rowMeta(cur),
            oldCost: old.cost,
            cost: cur.cost,
            pct: Math.round(relCost * 100)
          });
        }
      }
      const dScore = cur.intelligenceIndex - old.intelligenceIndex;
      const minDelta = tab === 'media' ? 2.5 : 0.5;
      if (Math.abs(dScore) >= minDelta) {
        suiteScoreEvents.push({
          date: dateStr,
          kind: 'score',
          tab,
          id: cur.id,
          name: dispName,
          ...rowMeta(cur),
          oldScore: Number(old.intelligenceIndex.toFixed(1)),
          score: Number(cur.intelligenceIndex.toFixed(1)),
          delta: Number(dScore.toFixed(1))
        });
      }
    }
    if (suiteNewEvents.length) {
      // Prevent multi-harness coding-agent waves or multi-effort launches from flooding all 20 diff slots.
      suiteNewEvents.sort((a, b) => (b.score || 0) - (a.score || 0) || (a.cost || 0) - (b.cost || 0) || a.id.localeCompare(b.id));
      const seenGroups = new Set();
      const dedupedNew = [];
      for (const item of suiteNewEvents) {
        if (seenGroups.has(item._groupKey)) continue;
        seenGroups.add(item._groupKey);
        const { _groupKey, ...clean } = item;
        dedupedNew.push(clean);
        if (dedupedNew.length >= 6) break;
      }
      events.push(...dedupedNew);
    }
    const massRescaleThreshold = Math.max(8, Math.floor(prevArr.length * 0.25));
    if (suitePriceEvents.length) {
      suitePriceEvents.sort((a, b) => Math.abs(b.pct || 0) - Math.abs(a.pct || 0) || (b._score || 0) - (a._score || 0) || a.id.localeCompare(b.id));
      const groupCounts = new Map();
      const maxPerGroup = suitePriceEvents.length > massRescaleThreshold ? 1 : 2;
      const cap = suitePriceEvents.length > massRescaleThreshold ? 4 : 6;
      const keptPrice = [];
      for (const item of suitePriceEvents) {
        const cnt = groupCounts.get(item._groupKey) || 0;
        if (cnt >= maxPerGroup) continue;
        groupCounts.set(item._groupKey, cnt + 1);
        const { _groupKey, _score, ...clean } = item;
        keptPrice.push(clean);
        if (keptPrice.length >= cap) break;
      }
      events.push(...keptPrice);
    }
    if (suiteScoreEvents.length <= massRescaleThreshold) {
      suiteScoreEvents.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || (b.score || 0) - (a.score || 0));
      events.push(...suiteScoreEvents.slice(0, 4));
    }
  };

  // A benchmark release changes both its task mix and unit cost. Starting a
  // new series prevents a benchmark migration being reported as a price cut.
  const changed = new Set();
  for (const [tab, key, version] of [
    ['models', 'models', 'modelIndexVersion'],
    ['decisions', 'decisionModels', 'decisionVersion'],
    ['coding-agents', 'codingAgents', 'codingAgentIndexVersion'],
    ['cyber', 'cyberModels', 'cyberVersion'],
    ['media', 'mediaModels', 'mediaVersion']
  ]) {
    if (previous?.[version] !== output[version]) {
      changed.add(tab);
      continue;
    }
    if (tab !== 'media') {
      compareSuite(output[key], previous?.[key], tab);
      continue;
    }
    // A new default task (e.g. text-to-image instead of editing) does not
    // change a product's price. Compare by model AND task AND release.
    for (const {id} of MEDIA_TASKS) {
      const project = rows => (rows || []).map(row => projectMedia(row, id)).filter(Boolean);
      const next = project(output[key]), prior = project(previous?.[key]);
      const releases = rows => [...new Set(rows.map(row => row.mediaStats?.[id]?.version || ''))].sort();
      if (!prior.length || !next.length || JSON.stringify(releases(prior)) !== JSON.stringify(releases(next))) {
        changed.add('media/' + id);
      } else compareSuite(next, prior, tab);
    }
  }

  const eventPriority = ev => {
    const kindW = ev.kind === 'new' ? 300 : ev.kind === 'price-drop' ? 220 : ev.kind === 'price-up' ? 160 : 80;
    const tabW = ev.tab === 'models' ? 90 : ev.tab === 'coding-agents' ? 70 : ev.tab === 'decisions' ? 65 : ev.tab === 'cyber' ? 55 : 20;
    return kindW + tabW + Math.min(60, ev.score || 0);
  };
  events.sort((a, b) => eventPriority(b) - eventPriority(a));

  const priorEvents = Array.isArray(previous?.diffEvents) ? previous.diffEvents : [];
  const deduped = [];
  const seen = new Set();
  for (const ev of [...events, ...priorEvents.filter(e => !changed.has(e?.tab) &&
      (e?.tab !== 'media' || (e.mediaTask && !changed.has('media/' + e.mediaTask))))]) {
    if (!ev?.id || !ev?.kind) continue;
    const key = `${ev.date}:${ev.tab}:${ev.mediaTask || ''}:${ev.id}:${ev.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(ev);
  }
  deduped.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || eventPriority(b) - eventPriority(a));
  const merged = deduped.slice(0, 20);

  return merged;
}

function simplifyChangelog(items, rawModels = null) {
  if (!Array.isArray(items)) return [];
  const rawByName = new Map();
  if (Array.isArray(rawModels)) {
    for (const m of rawModels) {
      if (!m) continue;
      for (const field of [m.name, m.shortName]) {
        const key = typeof field === 'string' ? field.trim().toLowerCase() : '';
        if (key && !rawByName.has(key)) rawByName.set(key, m);
      }
    }
  }
  const deduped = [];
  const groupIdx = new Map();
  for (const item of items) {
    if (!item?.title || !item?.dateLa) continue;
    const type = typeof item.type === 'string' ? item.type : 'update';
    const title = String(item.title);
    const entry = {
      date: String(item.dateLa),
      type,
      title,
      url: typeof item.url === 'string' && item.url.startsWith('/') ? `https://artificialanalysis.ai${item.url}` : null
    };
    if (rawByName.size && (type === 'modelAdded' || type === 'model')) {
      const hit = rawByName.get(title.trim().toLowerCase());
      if (hit) {
        const rawCostObj = hit.intelligenceIndexCostPerTask?.cost ?? hit.intelligenceIndexCostPerTask;
        const rawCost = typeof rawCostObj === 'object' ? rawCostObj?.total : rawCostObj;
        const meta = {
          ...(hit.id ? { modelId: String(hit.id) } : {}),
          ...(hit.creator?.name ? { creator: String(hit.creator.name) } : {}),
          ...(typeof hit.intelligenceIndex === 'number' && Number.isFinite(hit.intelligenceIndex)
            ? { score: Number(hit.intelligenceIndex.toFixed(2)) }
            : {}),
          hasPricing: typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost > 0,
          isOpenWeights: Boolean(hit.isOpenWeights),
          ...(hit.releaseDate ? { releaseDate: String(hit.releaseDate).slice(0, 10) } : {})
        };
        entry.meta = meta;
      }
    }
    // Collapse same-day multi-effort bursts sharing the exact same model family URL so one launch never floods the 20-item feed.
    if ((type === 'modelAdded' || type === 'model') && entry.url) {
      const gKey = `${entry.date}|${type}|${entry.url}`;
      if (groupIdx.has(gKey)) {
        const slot = groupIdx.get(gKey);
        const kept = deduped[slot];
        const nextCount = (kept.meta?.variantCount || 1) + 1;
        const prevScore = typeof kept.meta?.score === 'number' && Number.isFinite(kept.meta.score) ? kept.meta.score : -Infinity;
        const curScore = typeof entry.meta?.score === 'number' && Number.isFinite(entry.meta.score) ? entry.meta.score : -Infinity;
        if (curScore > prevScore) {
          deduped[slot] = { ...entry, meta: { ...entry.meta, variantCount: nextCount } };
        } else {
          kept.meta = { ...kept.meta, variantCount: nextCount };
        }
        continue;
      }
      groupIdx.set(gKey, deduped.length);
    }
    deduped.push(entry);
  }
  return deduped.slice(0, 20);
}

module.exports = { simplifyChangelog, buildSnapshotDiff };
