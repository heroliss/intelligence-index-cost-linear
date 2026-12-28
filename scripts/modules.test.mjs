import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {computeOrgDivergence} from '../modules/divergence.mjs';
import {createNavHistory} from '../modules/nav-history.mjs';
import {GUIDE_PROFILE_ORDER, GUIDE_TAB_META, GUIDE_GLOSSARY} from '../modules/guide-content.mjs';
import {
  UPDATE_FILTERS,
  normalizeChangelogType,
  buildUpdateFeed,
  filterUpdateFeed,
  resolveUpdateDetail
} from '../modules/updates.mjs';

test('computeOrgDivergence eliminates board-size bias and surfaces human favorites, hard specialists, and consensus leaders', async () => {
  // Synthetic bias test: identical ordering across a 100-row AA board and a 10-row Arena board must yield gap = 0
  const syntheticBoards = [
    {id: 'aa', shortTag: 'AA', rows: []},
    {id: 'arenaChat', shortTag: 'Chat', rows: []}
  ];
  const synIndex = new Map([
    ['m1', {name: 'M1', shortName: 'M1', creator: 'A', ranks: {aa: {rank: 1, exact: true, score: 90}, arenaChat: {rank: 1, exact: true, score: 1500}}}],
    ['m2', {name: 'M2', shortName: 'M2', creator: 'B', ranks: {aa: {rank: 50, exact: true, score: 60}, arenaChat: {rank: 5, exact: true, score: 1300}}}],
    ['m3', {name: 'M3', shortName: 'M3', creator: 'C', ranks: {aa: {rank: 100, exact: true, score: 30}, arenaChat: {rank: 10, exact: true, score: 1100}}}]
  ]);
  for (let n = 4; n <= 5; n++) synIndex.set('m' + n, {name:'M' + n,ranks:{aa:{rank:100+n,exact:true},arenaChat:{rank:n*5,exact:true}}});
  const syn = computeOrgDivergence(syntheticBoards, synIndex, new Map());
  assert.equal(syn.rows.length,5);
  for (const r of syn.rows) {
    assert.equal(r.gap, 0, `identical peer order across different board sizes must have zero gap, got ${r.gap} for ${r.name}`);
  }

  // Live snapshot divergence sanity check
  const snapshot = JSON.parse(await readFile(new URL('../data/current.json', import.meta.url), 'utf8'));
  const baseById = new Map(snapshot.models.map(m => [m.id, m]));
  const aaSorted = [...snapshot.models].sort((a, b) => b.intelligenceIndex - a.intelligenceIndex);
  const orgBoards = [
    {id: 'aa', shortTag: 'AA'},
    {id: 'livebench', shortTag: 'LB2'},
    {id: 'arenaChat', shortTag: 'Chat'},
    {id: 'arenaWebdev', shortTag: 'WebDev'},
    {id: 'designArena', shortTag: 'Design'}
  ];
  const idx = new Map();
  const addRank = (modelId, bId, rank, score, exact = true) => {
    const m = baseById.get(modelId);
    if (!m) return;
    if (!idx.has(modelId)) {
      idx.set(modelId, {name: m.name, shortName: m.shortName || m.name, creator: m.creator?.name || 'Other', familySlug: m.family?.slug || null, cost: m.cost, ranks: {}});
    }
    if (!idx.get(modelId).ranks[bId]) idx.get(modelId).ranks[bId] = {rank, score, exact};
  };
  aaSorted.forEach((m, i) => addRank(m.id, 'aa', i + 1, m.intelligenceIndex));
  for (const [bId, key] of [['livebench', 'livebench'], ['arenaChat', 'arenaChat'], ['arenaWebdev', 'arenaWebdev'], ['designArena', 'designArena']]) {
    (snapshot.orgLeaderboards?.[key]?.rows || []).forEach((r, i) => {
      if (r.modelId) addRank(r.modelId, bId, r.rank || (i + 1), r.score, r.matchKind !== 'family');
    });
  }

  const live = computeOrgDivergence(orgBoards, idx, baseById);
  assert.ok(live.rows.length > 0 && live.rows.length <= baseById.size);
  if (live.topHumanFavorite) assert.ok(live.topHumanFavorite.gap >= 8);
  if (live.topHardSpecialist) assert.ok(live.topHardSpecialist.gap <= -8);
  if (live.topConsensus) assert.ok(live.topConsensus.autoPct >= 65 && live.topConsensus.humanPct >= 65);
  // Mutual exclusivity: consensus rows never overlap with human (gap >= 8) or auto (gap <= -8)
  for (const r of live.rows) {
    if (r.kind === 'consensus') {
      assert.ok(Math.abs(r.gap) < 8, `consensus row ${r.name} must have |gap| < 8, got ${r.gap}`);
    }
    if (r.gap >= 8) assert.equal(r.kind, 'human');
    if (r.gap <= -8) assert.equal(r.kind, 'auto');
  }
  assert.equal(live.counts.human, live.rows.filter(r => r.kind === 'human').length);
  assert.equal(live.counts.auto, live.rows.filter(r => r.kind === 'auto').length);
  if (live.topConsensus) assert.ok(live.topConsensus.absGap < 8, `topConsensus (${live.topConsensus.name}) must have |gap| < 8`);

  // Narrow-filter test: when all models have high divergence (|gap| >= 8), topConsensus must be null (never contradict row kind!)
  const splitBoards = [
    {id: 'aa', shortTag: 'AA'},
    {id: 'livebench', shortTag: 'LB2'},
    {id: 'arenaChat', shortTag: 'Chat'}
  ];
  const splitIdx = new Map([
    ['a', {name: 'A', shortName: 'A', creator: 'X', ranks: {aa: {rank: 1, exact: true, score: 90}, livebench: {rank: 1, exact: true, score: 90}, arenaChat: {rank: 4, exact: true, score: 1300}}}],
    ['b', {name: 'B', shortName: 'B', creator: 'X', ranks: {aa: {rank: 2, exact: true, score: 85}, livebench: {rank: 2, exact: true, score: 85}, arenaChat: {rank: 3, exact: true, score: 1350}}}],
    ['c', {name: 'C', shortName: 'C', creator: 'X', ranks: {aa: {rank: 3, exact: true, score: 80}, livebench: {rank: 3, exact: true, score: 80}, arenaChat: {rank: 2, exact: true, score: 1400}}}],
    ['d', {name: 'D', shortName: 'D', creator: 'X', ranks: {aa: {rank: 4, exact: true, score: 75}, livebench: {rank: 4, exact: true, score: 75}, arenaChat: {rank: 1, exact: true, score: 1450}}}]
  ]);
  const split = computeOrgDivergence(splitBoards, splitIdx, new Map());
  assert.equal(split.topConsensus, null, 'high-divergence pool must not surface a divergent model as topConsensus');
});

test('createNavHistory coalesces nested actions, supports back/forward/popstate, truncates forward tail, and enforces maxStack', () => {
  let current = {tab: 'models', view: 'chart', lens: ''};
  const restored = [];
  const fakeEntries = [];
  let fakePos = -1;
  let nav;
  const mockHistory = {
    get state() { return fakeEntries[fakePos]?.state ?? null; },
    replaceState(st, _t, url) {
      if (fakePos < 0) {
        fakeEntries.push({state: st, url});
        fakePos = 0;
      } else {
        fakeEntries[fakePos] = {state: st, url};
      }
    },
    pushState(st, _t, url) {
      fakeEntries.length = fakePos + 1;
      fakeEntries.push({state: st, url});
      fakePos = fakeEntries.length - 1;
    },
    back() {
      if (fakePos > 0) {
        fakePos--;
        nav.handlePopState(fakeEntries[fakePos].state);
      }
    },
    forward() {
      if (fakePos < fakeEntries.length - 1) {
        fakePos++;
        nav.handlePopState(fakeEntries[fakePos].state);
      }
    }
  };

  nav = createNavHistory({
    captureSnapshot: () => ({...current}),
    signatureOf: s => `${s.tab}|${s.view}|${s.lens}`,
    restoreSnapshot: (s, dir) => {
      current = {...s};
      restored.push({dir, snap: {...s}});
    },
    buildUrlHash: () => `#${current.tab}`,
    historyApi: mockHistory,
    locationApi: {pathname: '/', search: ''},
    maxStack: 4
  });

  nav.init();
  assert.equal(nav.canBack(), false);
  assert.equal(nav.canForward(), false);

  // Nested re-entrant action should create ONLY ONE stack entry
  nav.runAction(() => {
    current.tab = 'orgs';
    nav.runAction(() => { current.view = 'orgs'; });
  });
  assert.equal(nav.getState().stack.length, 2);
  assert.equal(nav.canBack(), true);

  // No-op action does not duplicate entry
  nav.runAction(() => {});
  assert.equal(nav.getState().stack.length, 2);

  // Navigate to media -> back -> forward -> new jump truncates forward tail
  nav.runAction(() => { current = {tab: 'media', view: 'chart', lens: 't2i'}; });
  assert.equal(nav.getState().stack.length, 3);
  assert.equal(nav.back(), true);
  assert.deepEqual(current, {tab: 'orgs', view: 'orgs', lens: ''});
  assert.equal(nav.canForward(), true);
  assert.equal(nav.forward(), true);
  assert.deepEqual(current, {tab: 'media', view: 'chart', lens: 't2i'});

  nav.back();
  nav.runAction(() => { current = {tab: 'cyber', view: 'table', lens: ''}; });
  assert.equal(nav.canForward(), false, 'new navigation clears forward history');
  assert.equal(nav.getState().stack.at(-1).snap.tab, 'cyber');

  // Verify maxStack = 4 bounding
  nav.runAction(() => { current = {tab: 'frontier', view: 'chart', lens: ''}; });
  nav.runAction(() => { current = {tab: 'human-arena', view: 'chart', lens: ''}; });
  assert.equal(nav.getState().stack.length, 4, 'stack is capped at maxStack');
});

test('guide-content exports complete bilingual metadata, ordered profile chips, and example settings', async () => {
  const expectedKeys = ['models', 'frontier', 'human-arena', 'coding-agents', 'decisions', 'cyber', 'media:image', 'media:video', 'media:tts', 'orgs'];
  assert.deepEqual(GUIDE_PROFILE_ORDER, expectedKeys, 'GUIDE_PROFILE_ORDER lists all 10 tabs/tracks in display order');
  for (const k of expectedKeys) {
    assert.ok(GUIDE_TAB_META[k], `missing GUIDE_TAB_META.${k}`);
    assert.ok(GUIDE_TAB_META[k].shortZh && GUIDE_TAB_META[k].shortEn, `${k} has short bilingual chip labels`);
    assert.ok(GUIDE_TAB_META[k].recipes.length >= 3, `${k} has at least 3 recipes`);
  }
  const allIds = Object.values(GUIDE_TAB_META).flatMap(m => m.recipes.map(r => r.id));
  assert.equal(new Set(allIds).size, allIds.length, 'all recipe IDs must be unique');
  for (const profile of Object.values(GUIDE_TAB_META)) {
    for (const example of profile.recipes) {
      assert.ok(example.titleZh && example.titleEn && example.descZh && example.descEn);
      assert.ok(example.settings && Object.keys(example.settings).length);
    }
  }
  assert.ok(GUIDE_GLOSSARY.length >= 7);
});

test('updates module builds chronologically sorted feed, classifies upstream types, and resolves rich details for every item', async () => {
  const snapshot = JSON.parse(await readFile(new URL('../data/current.json', import.meta.url), 'utf8'));
  const feed = buildUpdateFeed(snapshot);

  assert.equal(UPDATE_FILTERS.length, 4);
  assert.equal(feed.counts.all, feed.items.length);
  assert.equal(feed.counts.diff, feed.diffItems.length);
  assert.equal(feed.counts.official, feed.officialItems.length);
  assert.equal(feed.counts.diff + feed.counts.official, feed.counts.all);

  // Verify chronological DESC ordering on diffEvents (no out-of-order 10-07 interrupting 11-19 / 11-18)
  for (let i = 1; i < feed.diffItems.length; i++) {
    assert.ok(
      feed.diffItems[i - 1].date >= feed.diffItems[i].date,
      `diffItems must be sorted by date DESC: ${feed.diffItems[i - 1].date} >= ${feed.diffItems[i].date}`
    );
  }

  // Verify upstream type normalization
  assert.equal(normalizeChangelogType('articlePublished').kind, 'article');
  assert.equal(normalizeChangelogType('articlePublished').zh, '深度评测');
  assert.equal(normalizeChangelogType('modelAdded').kind, 'model-added');
  assert.equal(normalizeChangelogType('modelAdded').zh, '新收录模型');
  assert.equal(normalizeChangelogType('benchmark').kind, 'benchmark');
  assert.equal(normalizeChangelogType('methodologyUpdated').kind, 'benchmark');
  assert.equal(normalizeChangelogType('methodologyUpdated').zh, '基准更新');

  // Verify category filters match counts exactly
  for (const f of UPDATE_FILTERS) {
    assert.equal(filterUpdateFeed(feed.items, f.id).length, feed.counts[f.id], `filter ${f.id} count matches`);
  }

  // Every single item in live current.json resolves cleanly without errors (rolling-window safe)
  for (const entry of feed.items) {
    const detail = resolveUpdateDetail(entry, snapshot, {feedItems: feed.items});
    assert.ok(detail && detail.entry.key === entry.key, `detail resolved for ${entry.key}`);
    if (entry.source === 'diff') {
      assert.ok(detail.diffSummary, `diffSummary present for ${entry.key}`);
      if (entry.kind === 'price-up' || entry.kind === 'price-drop') {
        assert.ok(detail.diffSummary.oldCost > 0 && detail.diffSummary.newCost > 0);
        assert.ok(detail.diffSummary.oldBreakeven20 >= 1 && detail.diffSummary.newBreakeven20 >= 1);
      }
    }
    if (detail.matchedModels?.length) {
      const uniq = new Set(detail.matchedModels.map(m => `${m.tab}:${m.row.id}`));
      assert.equal(uniq.size, detail.matchedModels.length, `matchedModels deduplicated for ${entry.key}`);
    }
  }
});

test('updates module resolves price-up breakevens, span-aware article matching, and unplotted models deterministically', () => {
  const synthSnapshot = {
    models: [
      {id: 'argon-low', slug: 'gemini-4-argon-low', name: 'Gemini 4 Argon (Low)', shortName: 'Gemini 4 Argon (low)', intelligenceIndex: 42.1, cost: 2.1, creator: {name: 'Google'}, family: {slug: 'gemini-4-argon', name: 'Gemini 4 Argon'}, effort: {slug: 'low', label: 'low', level: 20}},
      {id: 'argon-med', slug: 'gemini-4-argon-medium', name: 'Gemini 4 Argon (Medium)', shortName: 'Gemini 4 Argon (medium)', intelligenceIndex: 47.8, cost: 8.6292, creator: {name: 'Google'}, family: {slug: 'gemini-4-argon', name: 'Gemini 4 Argon'}, effort: {slug: 'medium', label: 'medium', level: 30}},
      {id: 'argon-high', slug: 'gemini-4-argon-high', name: 'Gemini 4 Argon (High)', shortName: 'Gemini 4 Argon (high)', intelligenceIndex: 50.5, cost: 9.95, creator: {name: 'Google'}, family: {slug: 'gemini-4-argon', name: 'Gemini 4 Argon'}, effort: {slug: 'high', label: 'high', level: 40}},
      {id: 'inkling-high', slug: 'inkling-high', name: 'Inkling (High)', shortName: 'Inkling (high)', intelligenceIndex: 11.0, cost: 0.4, creator: {name: 'Thinking Machines'}, family: {slug: 'inkling', name: 'Inkling'}, effort: {slug: 'high', label: 'high', level: 40}},
      {id: 'inkling-xhigh', slug: 'inkling', name: 'Inkling (Xhigh)', shortName: 'Inkling (xhigh)', intelligenceIndex: 14.5, cost: 0.8, creator: {name: 'Thinking Machines'}, family: {slug: 'inkling', name: 'Inkling'}, effort: {slug: 'xhigh', label: 'xhigh', level: 50}},
      {id: 'inkling-2-mini', slug: 'inkling-2-mini', name: 'Inkling 2 Mini', shortName: 'Inkling 2 Mini', intelligenceIndex: 20.1, cost: 0.12, creator: {name: 'Thinking Machines'}, family: {slug: 'inkling-2-mini', name: 'Inkling 2 Mini'}},
      {id: 'neon-low', slug: 'gemini-4-neon-low', name: 'Gemini 4 Neon (Low)', shortName: 'Gemini 4 Neon (low)', intelligenceIndex: 44.1, cost: 0.6, creator: {name: 'Google'}, family: {slug: 'gemini-4-neon', name: 'Gemini 4 Neon'}, effort: {slug: 'low', label: 'low', level: 20}},
      {id: 'neon-med', slug: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)', shortName: 'Gemini 4 Neon (medium)', intelligenceIndex: 54.9, cost: 1.9, creator: {name: 'Google'}, family: {slug: 'gemini-4-neon', name: 'Gemini 4 Neon'}, effort: {slug: 'medium', label: 'medium', level: 30}},
      {id: 'neon-high', slug: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)', shortName: 'Gemini 4 Neon (high)', intelligenceIndex: 59.8, cost: 3.74, creator: {name: 'Google'}, family: {slug: 'gemini-4-neon', name: 'Gemini 4 Neon'}, effort: {slug: 'high', label: 'high', level: 40}},
      {id: 'neon-xhigh', slug: 'gemini-4-neon', name: 'Gemini 4 Neon (Xhigh)', shortName: 'Gemini 4 Neon (xhigh)', intelligenceIndex: 61.5, cost: 6.44, creator: {name: 'Google'}, family: {slug: 'gemini-4-neon', name: 'Gemini 4 Neon'}, effort: {slug: 'xhigh', label: 'xhigh', level: 50}},
      {id: 'astra-high', slug: 'gpt-6-2-astra-high', name: 'GPT-6.2 Astra (High)', shortName: 'GPT-6.2 Astra (high)', intelligenceIndex: 60.2, cost: 2.1, creator: {name: 'OpenAI'}, family: {slug: 'gpt-6-2-astra', name: 'GPT-6.2 Astra'}, effort: {slug: 'high', label: 'high', level: 40}},
      {id: 'astra-max', slug: 'gpt-6-2-astra', name: 'GPT-6.2 Astra (Max)', shortName: 'GPT-6.2 Astra (max)', intelligenceIndex: 62.2, cost: 4.0, creator: {name: 'OpenAI'}, family: {slug: 'gpt-6-2-astra', name: 'GPT-6.2 Astra'}, effort: {slug: 'max', label: 'max', level: 60}},
      {id: 'sol-high', slug: 'gpt-6-2-sol-high', name: 'GPT-6.2 Sol (High)', shortName: 'GPT-6.2 Sol (high)', intelligenceIndex: 55.1, cost: 0.7, creator: {name: 'OpenAI'}, family: {slug: 'gpt-6-2-sol', name: 'GPT-6.2 Sol'}, effort: {slug: 'high', label: 'high', level: 40}},
      {id: 'sol-max', slug: 'gpt-6-2-sol', name: 'GPT-6.2 Sol (Max)', shortName: 'GPT-6.2 Sol (max)', intelligenceIndex: 57.3, cost: 1.01, creator: {name: 'OpenAI'}, family: {slug: 'gpt-6-2-sol', name: 'GPT-6.2 Sol'}, effort: {slug: 'max', label: 'max', level: 60}}
    ],
    diffEvents: [
      {date: '2026-11-21', kind: 'price-up', tab: 'models', id: 'argon-med', name: 'Gemini 4 Argon (medium)', creator: 'Google', oldCost: 4.3146, cost: 8.6292, pct: 100}
    ],
    changelog: [
      {date: '2026-11-24', type: 'methodologyUpdated', title: 'Artificial Analysis Intelligence Index v5.0.2', url: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking'},
      {date: '2026-11-20', type: 'articlePublished', title: 'Thinking Machines has released Inkling 2 Mini, an open weights looped transformer', url: 'https://artificialanalysis.ai/articles/inkling-2-mini'},
      {date: '2026-11-18', type: 'articlePublished', title: 'Google continues to accelerate its release cadence with Gemini 4 Neon', url: 'https://artificialanalysis.ai/articles/gemini-4-neon'},
      {date: '2026-11-18', type: 'modelAdded', title: 'Gemini 4 Neon (Xhigh)', url: 'https://artificialanalysis.ai/models/gemini-4-neon'},
      {date: '2026-11-17', type: 'articlePublished', title: 'OpenAI has the #2 model in the Intelligence Index with the release of GPT-6.2 Astra and GPT-6.2 Sol', url: 'https://artificialanalysis.ai/articles/gpt-6-2'},
      {date: '2026-11-17', type: 'modelAdded', title: 'JoyAI-VL-Preview', url: 'https://artificialanalysis.ai/models/joyai-vl', meta: {creator: 'Joy Future Academy', score: 28.04, hasPricing: false, isOpenWeights: false}}
    ]
  };

  const feed = buildUpdateFeed(synthSnapshot);

  // 1) Price-up diff: Gemini 4 Argon (medium) $4.3146 -> $8.6292 (+100%, $20 breakeven 5 -> 3)
  const argonDiff = feed.diffItems.find(it => it.title.includes('Gemini 4 Argon (medium)'));
  assert.ok(argonDiff, 'found Gemini 4 Argon (medium) diff event');
  const argonDetail = resolveUpdateDetail(argonDiff, synthSnapshot, {feedItems: feed.items});
  assert.equal(argonDetail.diffSummary.oldBreakeven20, 5);
  assert.equal(argonDetail.diffSummary.newBreakeven20, 3);
  assert.ok(argonDetail.primaryModel?.scoreRank >= 1 && argonDetail.primaryModel.suiteTotal === synthSnapshot.models.length);
  assert.equal(argonDetail.primaryModel.siblings.length, 3, 'resolves all sibling effort variants');

  // 2) Methodology update classifies as benchmark
  const methItem = feed.officialItems.find(it => it.title.includes('v5.0.2'));
  assert.equal(methItem?.kind, 'benchmark');

  // 3) Span-aware article matching: "Inkling 2 Mini" must NOT falsely match parent "Inkling" family
  const inklingArt = feed.officialItems.find(it => it.kind === 'article' && it.title.includes('Inkling 2 Mini'));
  assert.ok(inklingArt, 'found Inkling 2 Mini article');
  const inklingDetail = resolveUpdateDetail(inklingArt, synthSnapshot, {feedItems: feed.items});
  assert.equal(inklingDetail.matchedModels.length, 1, 'matches only Inkling 2 Mini, not shorter Inkling substring');
  assert.equal(inklingDetail.matchedModels[0].row.name, 'Inkling 2 Mini');

  // 4) "Gemini 4 Neon" article matches all 4 effort tiers
  const neonArt = feed.officialItems.find(it => it.kind === 'article' && it.title.includes('Gemini 4 Neon'));
  assert.ok(neonArt, 'found Gemini 4 Neon article');
  const neonDetail = resolveUpdateDetail(neonArt, synthSnapshot, {feedItems: feed.items});
  assert.equal(neonDetail.matchedModels.length, 4, 'matches all 4 Gemini 4 Neon effort tiers');
  assert.equal(neonDetail.articleStats.familyCount, 1);

  // 5) "GPT-6.2 Astra and GPT-6.2 Sol" article matches BOTH families and carries rich list preview
  const gptArt = feed.officialItems.find(it => it.kind === 'article' && it.title.includes('GPT-6.2 Astra'));
  assert.ok(gptArt, 'found GPT-6.2 Astra & Sol article');
  assert.equal(gptArt.preview?.kind, 'article');
  assert.equal(gptArt.preview.familyCount, 2);
  assert.equal(gptArt.preview.variantCount, 4);
  const neonModelItem = feed.officialItems.find(it => it.kind === 'model-added' && it.title === 'Gemini 4 Neon (Xhigh)');
  assert.equal(neonModelItem?.preview?.kind, 'model');
  assert.ok(neonModelItem.preview.score > 50 && neonModelItem.preview.cost > 0);
  const gptDetail = resolveUpdateDetail(gptArt, synthSnapshot, {feedItems: feed.items});
  assert.equal(gptDetail.articleStats.familyCount, 2, 'matches both GPT-6.2 Astra and GPT-6.2 Sol families');

  // 6) Unpriced modelAdded item (JoyAI-VL-Preview) returns graceful unplotted metadata + hypothetical rank
  const unpricedEntry = feed.officialItems.find(it => it.title === 'JoyAI-VL-Preview');
  assert.ok(unpricedEntry, 'found unpriced modelAdded entry');
  const unpricedDetail = resolveUpdateDetail(unpricedEntry, synthSnapshot, {feedItems: feed.items});
  assert.equal(unpricedDetail.primaryModel, null);
  assert.ok(unpricedDetail.unplotted && unpricedDetail.unplotted.hypotheticalRank >= 1);
  assert.ok(unpricedDetail.unplotted.reasonZh.includes('计费数据'));

  // 7) Malformed percent-encoding in upstream URL does not throw URIError
  const malformedFeed = buildUpdateFeed({
    models: synthSnapshot.models,
    diffEvents: [],
    changelog: [
      {date: '2026-11-26', type: 'modelAdded', title: 'Bad URL Model', url: 'https://artificialanalysis.ai/models/bad%E0%A4%Aslug'}
    ]
  });
  assert.equal(malformedFeed.officialItems.length, 1);
  const badDetail = resolveUpdateDetail(malformedFeed.officialItems[0], synthSnapshot, {feedItems: malformedFeed.items});
  assert.equal(badDetail.primaryModel, null);

  // 8) STT changelog classification, persistent effort matching, and code-only codingAgents fallback
  assert.equal(normalizeChangelogType('speechToTextModelAdded').kind, 'update');
  assert.equal(normalizeChangelogType('speechToTextModelAdded').zh, '语音识别上新');
  assert.equal(normalizeChangelogType('imageModelAdded').kind, 'model-added');
  const extSnap = {
    models: [
      {id: 'm-max', slug: 'gpt-x', name: 'GPT-X (Max)', shortName: 'GPT-X (max)', intelligenceIndex: 64, cost: 6, creator: {name: 'OpenAI'}, family: {slug: 'gpt-x'}, effort: {slug: 'max', label: 'max', level: 60}},
      {id: 'm-per', slug: 'gpt-x-persistent', name: 'GPT-X (Persistent)', shortName: 'GPT-X (persistent)', intelligenceIndex: 63, cost: 18, creator: {name: 'OpenAI'}, family: {slug: 'gpt-x'}, effort: {slug: 'persistent', label: 'persistent', level: 70}}
    ],
    codingAgents: [
      {id: 'ca-mai', name: 'GitHub Copilot - MAI Code 2.1 (Max)', modelName: 'MAI Code 2.1 (Max)', intelligenceIndex: 53.5, cost: 0.52, creator: {name: 'Microsoft'}}
    ],
    changelog: [
      {date: '2026-12-15', type: 'speechToTextModelAdded', title: 'Qwen Audio ASR', url: 'https://artificialanalysis.ai/speech-to-text'},
      {date: '2026-12-11', type: 'modelAdded', title: 'GPT-X (Persistent)', url: 'https://artificialanalysis.ai/models/gpt-x'},
      {date: '2026-12-10', type: 'modelAdded', title: 'MAI Code 2.1 (Max)', url: 'https://artificialanalysis.ai/models/mai-code-2-1', meta: {hasPricing: false}}
    ]
  };
  const extFeed = buildUpdateFeed(extSnap);
  const sttDet = resolveUpdateDetail(extFeed.officialItems.find(i => i.title === 'Qwen Audio ASR'), extSnap, {feedItems: extFeed.items});
  assert.equal(sttDet.detailKind, 'official-article');
  assert.equal(sttDet.unplotted, null, 'STT item does not trigger false unpriced LLM scatter notice');
  const perDet = resolveUpdateDetail(extFeed.officialItems.find(i => i.title === 'GPT-X (Persistent)'), extSnap, {feedItems: extFeed.items});
  assert.equal(perDet.primaryModel?.row?.id, 'm-per');
  const maiDet = resolveUpdateDetail(extFeed.officialItems.find(i => i.title === 'MAI Code 2.1 (Max)'), extSnap, {feedItems: extFeed.items});
  assert.equal(maiDet.primaryModel?.tab, 'coding-agents');
  assert.equal(maiDet.primaryModel?.row?.id, 'ca-mai');
});

test('nav-history falls back to onExternalHash when popping an evicted same-session entry', () => {
  let state = {key: 's0'};
  let currentHash = '#s0';
  const pushed = [];
  const fakeHistory = {
    state: null,
    replaceState(s, _t, u) { this.state = s; currentHash = u; },
    pushState(s, _t, u) { this.state = s; currentHash = u; pushed.push(s); },
    back() {},
    forward() {}
  };
  const nav = createNavHistory({
    maxStack: 3,
    historyApi: fakeHistory,
    locationApi: {pathname: '/', search: ''},
    captureSnapshot: () => ({...state}),
    restoreSnapshot: snap => { state = {...snap}; },
    buildUrlHash: () => currentHash,
    signatureOf: snap => snap.key
  });
  nav.init();
  const evictedState = fakeHistory.state;
  for (let i = 1; i <= 4; i++) {
    nav.runAction(() => { state = {key: `s${i}`}; currentHash = `#s${i}`; });
  }
  let externalCalled = 0;
  const handled = nav.handlePopState(evictedState, () => { externalCalled++; });
  assert.equal(handled, false, 'evicted entry should not report handled internally');
  assert.equal(externalCalled, 1, 'evicted same-session popstate must fall back to onExternalHash');
});
