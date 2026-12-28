import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifySnapshot} from './integrity.cjs';
import {readOverall, rebindBoard, loadArenaInputs} from './arena-sources.cjs';
import {buildSnapshotDiff, getBuffer, simplifyModel, buildFrontierModels, buildModelArenaIndex, fetchHumanArenas} from './fetch_data.cjs';
import {fetchLiveBench, parseLiveBenchData} from './livebench.cjs';
import {FRONTIER_SUITES, frontierScore, rankScores} from '../modules/benchmarks.mjs';
import {preferenceScore, sampleAdjusted} from '../modules/preferences.mjs';
import {arenaPercentiles, joinEvidence} from '../modules/evidence.mjs';

const snapshot = JSON.parse(readFileSync(new URL('../data/current.json', import.meta.url), 'utf8'));
const fail = async () => { throw new Error('offline fixture'); };

test('the published snapshot passes all version, unit, join, score and source invariants', () => {
  const coverage = verifySnapshot(snapshot);
  assert.deepEqual(Object.keys(coverage), FRONTIER_SUITES.map(s => s.key));
  for (const mutate of [
    d => { d.models[0].cost = 0; },
    d => { d.codingAgents[0].intelligenceIndex = Infinity; },
    d => { d.mediaModels.push({...d.mediaModels[0]}); d.mediaModelCount++; },
    d => { d.humanArenaModels[0].id = 'retired'; },
    d => { d.frontierModels[0].frontierIndex += 1; },
    d => { d.orgLeaderboards.arenaChat.rows[0].modelId = 'retired'; },
    d => { d.models.forEach(m => { m.frontierScores.frontierCode = null; }); },
    d => { d.orgLeaderboards.livebench.rows.length = 0; }
  ]) {
    const d = structuredClone(snapshot);
    mutate(d);
    assert.throws(() => verifySnapshot(d));
  }
});

test('AA 5.1.1 lowercase fields are read, legacy scores do not masquerade as replacements', () => {
  const raw = {
    id: 'm', name: 'Example', intelligenceIndexCostPerTask: {total: 2}, intelligenceIndex: 51,
    gdpPdfAllPass: 0.25, frontiercode20: 0.4, terminalBench40: 0.94, terminalBench41: 0.5,
    frontierphysics: 0, terminalBenchScience: 0.3, hleDiamond: 0.77, hle: 0.9,
    automationbenchPartialScore: 0.88, personalitybench: {indexScores: {slop: 31.2}}
  };
  const m = simplifyModel(raw);
  assert.equal(m.subscores.terminalBench, 50);
  assert.equal(m.subscores.frontierCode, 40);
  assert.equal(m.frontierScores.automation, 88);
  assert.equal(m.personality.slop, 31.2);
  assert.equal(frontierScore(m.frontierScores), (50 + 40 + 50 + 0 + 30 + 154) / 8);
  assert.equal(FRONTIER_SUITES.reduce((s, x) => s + x.weight, 0), 1);
  for (const field of ['terminalBench41', 'frontierphysics', 'frontiercode20', 'hleDiamond', 'terminalBenchScience', 'gdpPdfAllPass']) {
    for (const missing of [null, undefined, -1, '', 101, Infinity]) {
      assert.equal(buildFrontierModels([simplifyModel({...raw, [field]: missing})]).length, 0, field);
    }
  }
});

test('cost cannot break score ties and equal scores use midpoint percentiles', () => {
  const rows = [{id: 'a', s: 10, cost: 2}, {id: 'b', s: 10, cost: 3}, {id: 'c', s: 5, cost: 1}];
  const ranked = rankScores(rows, m => m.s);
  assert.deepEqual(ranked.get('a'), {rank: 1, percentile: 75, count: 3});
  assert.deepEqual(ranked.get('b'), ranked.get('a'));
  assert.equal(ranked.get('c').rank, 3);
  assert.equal(rankScores(rows.slice(0, 1), m => m.s).get('a').percentile, 50);
  const percentiles = arenaPercentiles({rows: [{score: 7}, {modelId: 'm', score: 5, rank: 2}, {score: 1}]});
  assert.equal(percentiles.get('m').percentile, 50, 'unpriced observations stay in the denominator');
});

test('source pages stop at category boundary and reject dates, missing pages and empty samples', async () => {
  const page = (offset, date = '2026-12-23') => ({
    num_rows_total: 110, rows: Array.from({length: offset ? 10 : 100}, (_, i) => ({
      row: { rank: i + 1 + offset, leaderboard_publish_date: date, model_name: 'M' + (i + offset),
        category: i + offset < 107 ? 'overall' : 'chat', session_count: 201, index_score: 1345 - i - offset,
        index_score_ci_lower: 1340 - i - offset, index_score_ci_upper: 1350 - i - offset }
    }))
  });
  const mock = modify => async url => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    const p = page(offset);
    if (modify) modify(p, offset);
    return Buffer.from(JSON.stringify(p));
  };
  const {rows, date} = await readOverall('agent_capability', mock());
  assert.equal(rows.length, 107);
  assert.deepEqual(rows[0].interval, [1340, 1350]);
  assert.equal(date, '2026-12-23');
  for (const mutate of [
    (p, offset) => {if (offset) p.rows[0].row.leaderboard_publish_date = '2026-12-22';},
    p => { p.rows[0].row.session_count = null; },
    p => { p.rows[1].row.rank = 10; },
    p => { p.rows.splice(50, 1); },
    p => { p.rows[0].truncated_cells = ['model_name']; }
  ]) await assert.rejects(readOverall('agent_capability', mock(mutate)));
});

test('full outages rejoin live IDs, preserve source scores, drop deleted rows and refresh costs', async () => {
  const original = snapshot.models;
  const models = original.filter(m => m.id !== snapshot.humanArenaModels[0].id)
    .map(row => ({ ...row, cost: row.cost * 1.5 }));
  const byId = new Map(models.map(m => [m.id, m]));
  const [arena, lb] = await Promise.all([fetchHumanArenas(models, snapshot, fail), fetchLiveBench(models, snapshot, fail)]);
  assert.ok(arena.humanArenaModels.length > 0);
  for (const row of arena.humanArenaModels) assert.equal(row.cost, byId.get(row.id)?.cost);
  for (const [key, board] of Object.entries({...arena.arenaBoards, livebench: lb.board})) {
    assert.equal(board.totalCount, snapshot.orgLeaderboards[key].totalCount);
    for (const row of board.rows) assert.equal(row.cost, byId.get(row.modelId)?.cost);
  }
  assert.equal(lb.board.releaseId, snapshot.orgLeaderboards.livebench.releaseId);
  assert.ok(lb.byModelId.size > 0);
});

test('a publication rollback uses the previous table in isolation', async () => {
  const inputs = await loadArenaInputs({orgLeaderboards: {arenaChat: {date: '2026-12-01',
    rows: [{rank: 1, rawName: 'Keep', score: 1, votes: 20}]}}}, async url => {
    if (!url.includes('huggingface.co')) return fail();
    const rows = Array.from({length: 7}, (_, n) => ({row: {
      model_name: 'sample' + n, rating: 100 - n, vote_count: 55, rank: n + 1,
      category: 'overall', leaderboard_publish_date: '2026-11-30'
    }}));
    return Buffer.from(JSON.stringify({rows, num_rows_total: 7}));
  });
  assert.equal(inputs.chatRows[0].model_name, 'Keep');
  assert.equal(inputs.webdevRows[0].model_name, 'sample0');
  assert.equal(inputs.dates.arenaWebdev, '2026-11-30');
  assert.ok(inputs.cached.includes('arenaChat') && !inputs.cached.includes('arenaWebdev'));
});

test('a score from a different reasoning effort or checkpoint is not inherited', () => {
  const family = {slug: 'iris-1017', name: 'Iris 1017'};
  const models = ['max','low'].map((slug, i) => ({
    id: slug, slug: 'iris-1017-' + slug, name: 'Iris 1017 (' + slug + ')',
    family, effort: {slug, level: i ? 1 : 4}, cost: i ? 1 : 9, intelligenceIndex: i ? 35 : 65
  }));
  const matcher = buildModelArenaIndex(models);
  assert.equal(matcher.match('Iris 1017 (High)'), null);
  assert.equal(matcher.match('Iris 0910 (Max)'), null);
  assert.equal(matcher.match('Iris 1017 (Max)').kind, 'direct');
  assert.equal(matcher.match('Iris 1017').kind, 'family');
  const arenaAgent = rebindBoard({rows: [
    {rank: 1, score: 1250, rawName: 'Iris 1017'},
    {rank: 2, score: 1230, rawName: 'Iris 1017 (Max)'},
    {rank: 3, score: 1100, rawName: 'Gone', modelId: 'gone', cost: 19}
  ]}, models, matcher);
  assert.deepEqual(arenaAgent.rows.map(r => r.modelId), [undefined, 'max', undefined]);
  assert.equal(arenaAgent.rows[2].cost, undefined);
  const data = joinEvidence({ models, orgLeaderboards: {arenaAgent},
    humanArenaModels: [{id: 'max', humanScores: {chat: 90}}], frontierModels: [{id: 'max'}, {id: 'low'}] });
  for (const rows of [data.models, data.frontierModels]) {
    assert.equal(rows[0].humanScores.chat, 90);
    assert.equal(rows[0].arenaAgent.percentile, 50);
    assert.equal(rows[1].humanScores, undefined);
    assert.equal(rows[1].arenaAgent, undefined);
  }
});

test('LiveBench missing scores never turn into zeroes and a partial bill is never a unit price', () => {
  const categoriesJson = Object.fromEntries(['Long Agentic','Reasoning','Coding','Browser','Data Analysis','Research','Design']
    .map((name, i) => [name, ['c' + i]]));
  const header = 'model,c0,c1,c2,c3,c4,c5,c6\n';
  const parse = body => parseLiveBenchData({
    tableCsv: header + body, categoriesJson,
    costCsv: 'model,c0,nq_c0\nA,14,70\n', models: [], releaseId: '20261216'
  }).board;
  assert.throws(() => parse('A,0,80,,20,50,0,60'));
  assert.throws(() => parse('A,0,80,101,20,50,0,60'));
  assert.throws(() => parse('A,0,80,0,20,50,0,60\nA,0,80,0,20,50,0,60'));
  const result = parse('B,0,80,0,20,50,0,60\nA,0,80,0,20,50,0,60\nC,0,0,0,0,0,0,0');
  assert.deepEqual(result.rows.map(r => r.rank), [1,1,3]);
  assert.equal(result.rows[0].score, 30);
  assert.equal(result.rows[0].lbCost, undefined);
});

test('benchmark revisions and released-before-monitoring dates are not price or launch events', () => {
  const cur = {id: 'iris', name: 'Iris', cost: 1, intelligenceIndex: 65, releaseDate: '2026-12-10'};
  const old = {modelIndexVersion: '5.0', models: [{...cur, cost: 2, intelligenceIndex: 60}],
    diffEvents: [{id: 'iris', kind: 'new', tab: 'models', date: '2026-12-17'}]};
  const next = {modelIndexVersion: '5.1', models: [cur]};
  assert.deepEqual(buildSnapshotDiff(next, old), []);
  assert.deepEqual(buildSnapshotDiff(next, null), []);
  assert.equal(buildSnapshotDiff({...next, modelIndexVersion: '5.0'}, old).length, 3);
});

test('preference index uses only human results with explicit sample and coverage adjustment', () => {
  assert.equal(sampleAdjusted(100, 100), 75);
  assert.equal(sampleAdjusted(100, 0), null);
  assert.ok(sampleAdjusted(100, 200) > sampleAdjusted(100, 50));
  assert.deepEqual(preferenceScore({antiSlop: 100, docCraft: 99, deliverable: 94}), {value: null, coverage: 0});
  assert.deepEqual(preferenceScore({chatVibe: 100}), {value: 70, coverage: 0.4});
  assert.deepEqual(preferenceScore({chatVibe: 100, webdev: 80, pureVisual: 90}), {value: 91, coverage: 1});
});

test('transient HTTP responses have a bounded retry and oversize responses are not accepted', async () => {
  let attempts = 0;
  const delays = [];
  const fetchImpl = async () => {
    attempts++;
    return new Response('', {status: attempts === 1 ? 408 : 429, headers: {'retry-after': '2'}});
  };
  await assert.rejects(getBuffer('https://example.invalid/', {fetchImpl, sleep: ms => delays.push(ms)}));
  assert.deepEqual(delays, [2000, 2000]);
  assert.equal(attempts, 3);
  await assert.rejects(getBuffer('https://example.invalid/', {
    fetchImpl: async () => new Response('', {headers: {'content-length': '99999999'}})
  }), /too large/);
});
