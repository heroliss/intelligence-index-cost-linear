const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { modelMetadata, validateCodingScores, openBaseWeights, getBuffer, readCodingRows, readManifests, simplifyModel, simplifyCyberModel, simplifyChangelog, buildFrontierModels, eloToWinPct, buildModelArenaIndex, buildHumanArenaModels, fetchHumanArenas, parseSimpleCsv, parseLiveBenchData, fetchLiveBench, buildOrgArenaBoards, cleanMediaShortName, buildMediaModels, buildSnapshotDiff, expectedCodingComponents, simplifyCodingAgent, canonicalizeCodingAgents, fetchModels, validateRows, writeSnapshot } = require('./fetch_data.cjs');

const model = { id: 'model-1', slug: 'example-model', name: 'Example Model', intelligenceIndex: 50, intelligenceIndexCostPerTask: { total: 0.5 } };
const agent = { id: 'agent-1', displayLabel: 'Example Agent - Model', indexScore: 0.53, mean: { costUsd: 7.6 }, indexComponentCount: 3, modelCreators: [{ name: 'Example', color: '#123456' }] };
function flight(records, splitAt) {
  const stream = Object.entries(records).map(([key, value]) => `${key}:${JSON.stringify(value)}\n`).join('');
  const chunks = splitAt ? [stream.slice(0, splitAt), stream.slice(splitAt)] : [stream];
  return chunks.map(chunk => `<script>self.__next_f.push(${JSON.stringify([1, chunk])})</script>`).join('');
}
function encryptedPayload(payload, keyHex) {
  const key = Buffer.from(keyHex, 'hex');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, crypto.createHash('sha256').update(key).digest().subarray(0, 12));
  return Buffer.concat([cipher.update(zlib.gzipSync(JSON.stringify(payload))), cipher.final(), cipher.getAuthTag()]);
}

test('models support old and current cost formats; missing or zeroed pricing is excluded', () => {
  assert.equal(simplifyModel(model).cost, 0.5);
  assert.equal(simplifyModel({ ...model, intelligenceIndexCostPerTask: { cost: { total: 0.2 } } }).cost, 0.2);
  assert.equal(simplifyModel({ ...model, intelligenceIndexCostPerTask: { total: 0 } }), null);
  assert.equal(simplifyModel({ ...model, intelligenceIndexCostPerTask: null }), null);
  assert.equal(simplifyModel({ ...model, intelligenceIndex: NaN }), null);
  assert.equal(simplifyModel({ ...model, creator: { name: 'StyleTTS ', color: '#112233' } }).creator.name, 'StyleTTS');
  assert.equal(simplifyModel({ ...model, creator: { name: ' Bytedance ', color: '#112233' } }).creator.name, 'ByteDance');
});

test('coding score is converted from a fraction once; absent telemetry is not zero', () => {
  assert.equal(simplifyCodingAgent(agent).codingAgentIndex, 53);
  assert.equal(simplifyCodingAgent(agent).intelligenceIndex, 53);
  assert.equal(simplifyCodingAgent({ ...agent, mean: { costUsd: null } }), null);
  assert.equal(simplifyCodingAgent({ ...agent, indexScore: 53 }), null);
  assert.equal(simplifyCodingAgent({ ...agent, indexComponentCount: 2 }), null);
});

test('individual observed agent quantiles survive missing values and tiny US dollar prices', () => {
  const data = costUsd => simplifyCodingAgent({...agent, percentiles:{costUsd}}).costPercentiles;
  assert.deepEqual(data({p05:0, p25:null, p50:1e-7,p75:0.321}),{p05:null,p25:null,p50:1e-7,p75:.321,p95:null});
  assert.deepEqual(data({p95:52}),{p05:null,p25:null,p50:null,p75:null,p95:52});
  assert.equal(data({p95:null,p05:0}),undefined);
});

test('enriched model and coding-agent telemetry preserves open weights, subscores, cost breakdown, and percentiles', () => {
  const capMap = new Map([['model-1', { financeAndAccounting: 54.321, legal: 48.9 }]]);
  const hostMap = new Map([['example-model', [
    { shortName: 'Example Model, CloudB', host: { name: 'CloudB' }, intelligenceIndexCostPerTask: { total: 0.9 }, intelligenceIndexTimePerTask: 100 },
    { shortName: 'Example Model (FP4), CloudA', host: { name: 'CloudA' }, intelligenceIndexCostPerTask: { total: 0.35 }, intelligenceIndexTimePerTask: 62.44 }
  ]]]);
  const richModel = simplifyModel({
    ...model,
    isOpenWeights: true,
    openSourceCategorization: 'permissive',
    parameters: 320,
    inputModalityImage: true,
    inputModalityVideo: true,
    releaseDate: '2026-09-01',
    release: { slug: 'example-family', name: 'Example Family' },
    effort: { slug: 'high', label: 'High', level: 3 },
    intelligenceIndexTimePerTask: 142.346,
    intelligenceIndexCostPerTask: { cost: { total: 1.25, input: 0.15, output: 1.1, reasoning: 0.9, answer: 0.2 } },
    intelligenceIndexOutputTokensPerTask: { output: 18400.4, reasoning: 15200.2, answer: 3200.2 },
    frontierCode20: 0.625,
    omniscienceHallucinationRate: 0.312
  }, capMap, hostMap);
  assert.equal(richModel.isOpenWeights, true);
  assert.equal(richModel.openLicense, 'permissive');
  assert.equal(richModel.parametersB, 320);
  assert.deepEqual(richModel.modalities, ['image', 'video']);
  assert.equal(richModel.domainScores.finance, 54.32);
  assert.equal(richModel.domainScores.legal, 48.9);
  assert.deepEqual(richModel.providers, [
    { host: 'CloudA (FP4)', cost: 0.35, timeSec: 62.4 },
    { host: 'CloudB', cost: 0.9, timeSec: 100 }
  ]);
  assert.equal(richModel.releaseDate, '2026-09-01');
  assert.deepEqual(richModel.family, { slug: 'example-family', name: 'Example Family' });
  assert.deepEqual(richModel.effort, { slug: 'high', label: 'High', level: 3 });
  assert.equal(richModel.timeSec, 142.35);
  assert.deepEqual(richModel.costBreakdown, { input: 0.15, reasoning: 0.9, answer: 0.2 });
  assert.deepEqual(richModel.outTokens, { reasoning: 15200, answer: 3200, total: 18400 });
  assert.equal(richModel.subscores.frontierCode, 62.5);
  assert.equal(richModel.subscores.hallucination, 31.2);
  assert.equal(richModel.subscores.science, null);

  const openSet = openBaseWeights([{family:{name:'Example Family'},creator:{name:'Example'},isOpenWeights:true}]);
  const richAgent = simplifyCodingAgent({
    ...agent,
    agentRelease: { key: 'claude-code', name: 'Claude Code' },
    model: { release: { shortName: 'Example Family' }, effort: { slug: 'max', label: 'Max', level: 4 } },
    mean: { costUsd: 7.6, agentWallTimeSec: 915.4, steps: 64.24, totalTokens: 1250000, cacheHitRate: 0.942 },
    percentiles: { costUsd: { p05: 0.4, p25: 1.8, p50: 4.5, p75: 9.2, p95: 22.7 } },
    evals: [{ evaluationDatasetSlug: 'FrontierCode 2.0', mean: { reward: 0.584 } }]
  }, 3, openSet);
  assert.equal(richAgent.isOpenWeights, true);
  assert.deepEqual(richAgent.family, { slug: 'claude-code', name: 'Claude Code' });
  assert.deepEqual(richAgent.effort, { slug: 'max', label: 'Max', level: 4 });
  assert.equal(richAgent.timeSec, 915.4);
  assert.deepEqual(richAgent.agentStats, { steps: 64.2, totalTokens: 1250000, cacheHitRate: 94.2 });
  assert.equal(richAgent.costPercentiles.p50, 4.5);
  assert.equal(richAgent.costPercentiles.p95, 22.7);
  assert.deepEqual(richAgent.evalScores, [{ name: 'FrontierCode 2.0', score: 58.4 }]);

  const byId = new Map([[richModel.id, richModel]]);
  const cyber = simplifyCyberModel({
    id: 'model-1',
    slug: 'example-model',
    name: 'Example Model',
    shortName: 'Example',
    score: 64.25,
    costPerTask: 3.12,
    refusalRate: 0.382,
    mitigationStatus: 'Safeguards Active'
  }, byId);
  assert.equal(cyber.cyberIndex, 64.25);
  assert.equal(cyber.intelligenceIndex, 64.25);
  assert.equal(cyber.cost, 3.12);
  assert.equal(cyber.refusalRate, 38.2);
  assert.equal(cyber.mitigationStatus, 'Safeguards Active');
  assert.equal(cyber.isOpenWeights, true);
  assert.equal(cyber.releaseDate, '2026-09-01');
  for (const key of ['timeSec','subscores','domainScores','providers','costBreakdown','outTokens']) assert.ok(!(key in cyber),key);
  assert.equal(simplifyCyberModel({ id: 'bad', name: 'Bad', score: 50, costPerTask: 0 }), null);

  const log = simplifyChangelog([
    { dateLa: '2026-11-15', type: 'model', title: 'Added Example Model', url: '/models/example' },
    { dateLa: '', title: 'Missing date' }
  ]);
  assert.deepEqual(log, [{
    date: '2026-11-15',
    type: 'model',
    title: 'Added Example Model',
    url: 'https://artificialanalysis.ai/models/example'
  }]);

  const enrichedLog = simplifyChangelog([
    { dateLa: '2026-11-17', type: 'modelAdded', title: 'JoyAI-VL-Preview', url: '/models/joyai-vl' },
    { dateLa: '2026-11-18', type: 'articlePublished', title: 'Release blog', url: '/articles/release' }
  ], [
    { id: 'joy-1', name: 'JoyAI-VL-Preview', intelligenceIndex: 28.036, isOpenWeights: false, creator: { name: 'Joy Future Academy' }, releaseDate: '2026-11-17' }
  ]);
  assert.equal(enrichedLog.length, 2);
  assert.deepEqual(enrichedLog[0].meta, {
    modelId: 'joy-1',
    creator: 'Joy Future Academy',
    score: 28.04,
    hasPricing: false,
    isOpenWeights: false,
    releaseDate: '2026-11-17'
  });
  assert.equal(enrichedLog[1].meta, undefined);
});

test('Flight rows resolve highlighted-row references across split chunks and multi-push script tags', () => {
  const html = flight({ '31': ['$', '$L1', null, { children: ['$', '$L2', null, { rows: [agent] }] }], '32': ['$', '$L3', null, { benchmarkRows: ['$31:props:children:props:rows:0', { ...agent, id: 'agent-2' }] }] }, 83);
  assert.deepEqual(readCodingRows(html).map(row => row.id), ['agent-1', 'agent-2']);
  const combinedScript = `<script>self.__next_f.push(${JSON.stringify([1, `10:${JSON.stringify({ benchmarkRows: [agent] })}\n`])});self.__next_f.push(${JSON.stringify([1, `11:{"extra":true}\n`])});</script>`;
  assert.deepEqual(readCodingRows(combinedScript).map(row => row.id), ['agent-1']);
  assert.throws(() => readCodingRows(flight({ '32': { benchmarkRows: ['$99:props:rows:0'] } })), /Unresolved/);
});

test('coding component count adapts automatically if benchmark suite expands beyond 3 components', () => {
  const expandedRows = [
    { ...agent, id: 'partial', indexComponentCount: 3 },
    { ...agent, id: 'full-4', indexComponentCount: 4 }
  ];
  const req = expectedCodingComponents(expandedRows);
  assert.equal(req, 4);
  assert.equal(simplifyCodingAgent(expandedRows[0], req), null);
  assert.equal(simplifyCodingAgent(expandedRows[1], req).benchmarkCount, 4);
});

test('manifest selection prefers the existing model manifest and skips unrelated data', async () => {
  const key = 'ab'.repeat(32);
  const html = flight({ '1': { manifest: { path: '/data/speech.txt', key } }, '2': { manifest: { path: '/data/models.txt', key } } });
  assert.equal(readManifests(html).length, 2);
  const models = Array.from({ length: 50 }, (_, index) => ({ ...model, id: `model-${index}` }));
  const urls = [];
  const result = await fetchModels(html, 'https://example.test/', { manifestPath: '/data/models.txt' }, async url => {
    urls.push(url);
    return encryptedPayload({ models }, key);
  });
  assert.equal(result.models.length, 50);
  assert.deepEqual(urls, ['https://example.test/data/models.txt']);
  assert.throws(() => validateRows([simplifyModel(model), simplifyModel(model)], 1, 'model'), /Duplicate/);
});

test('network retries transient failures but respects denied responses and long Retry-After', async () => {
  let calls = 0;
  const buffer = await getBuffer('https://example.test/', { fetchImpl: async () => ++calls === 1 ? new Response('', { status: 503 }) : new Response('ok'), sleep: async () => {} });
  assert.equal(buffer.toString(), 'ok');
  assert.equal(calls, 2);
  for (const status of [403, 429]) {
    calls = 0;
    await assert.rejects(getBuffer('https://example.test/', { fetchImpl: async () => { calls++; return new Response('', { status, headers: { 'retry-after': '120' } }); }, sleep: async () => {} }));
    assert.equal(calls, 1);
  }
});

test('unchanged snapshots keep their original timestamp and a failed refresh preserves the file', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aa-data-test-'));
  const out = path.join(directory, 'current.json');
  const server = http.createServer((request, response) => response.end('<html>source structure changed</html>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const original = {
      manifestPath: '/data/aaa.txt',
      hostsManifestPath: '/data/hhh.txt',
      models: [{ ...simplifyModel(model), timeSec: 100 }],
      humanArenaModels: [{ id: 'a', arenaRaw: { designWebElo: 1300, designWebBattles: 4500, designUiBattles: 800, designAvgCostUsd: 0.41, chatVotes: 1200 } }],
      orgLeaderboards: { designArena: { rows: [{ name: 'A', score: 1300, votes: 4500, battles: 4500 }] } },
      updatedAt: '2026-01-01T00:00:00Z'
    };
    assert.equal(await writeSnapshot(out, original), true);
    assert.equal(await writeSnapshot(out, { ...original, updatedAt: '2026-02-01T00:00:00Z' }, original), false);
    // Pure crowd vote/battle count churn, rotated manifest hash, and minor <20% latency jitter must not trigger rewrite
    const voteChurnOnly = {
      ...original,
      manifestPath: '/data/bbb.txt',
      hostsManifestPath: '/data/iii.txt',
      models: [{ ...simplifyModel(model), timeSec: 104.5 }],
      humanArenaModels: [{ id: 'a', arenaRaw: { designWebElo: 1300, designWebBattles: 4588, designUiBattles: 812, designAvgCostUsd: 0.42, chatVotes: 1299 } }],
      orgLeaderboards: { designArena: { rows: [{ name: 'A', score: 1300, votes: 4588, battles: 4588 }] } },
      updatedAt: '2026-02-02T00:00:00Z'
    };
    assert.equal(await writeSnapshot(out, voteChurnOnly, original), false);
    // Material latency shift (>=20% AND >=15s) MUST trigger rewrite
    const materialLatencyShift = {
      ...voteChurnOnly,
      models: [{ ...simplifyModel(model), timeSec: 130 }]
    };
    assert.equal(await writeSnapshot(out, materialLatencyShift, original), true);
    // Real score change MUST trigger rewrite
    const realScoreChange = {
      ...voteChurnOnly,
      orgLeaderboards: { designArena: { rows: [{ name: 'A', score: 1305, votes: 4588 }] } }
    };
    assert.equal(await writeSnapshot(out, realScoreChange, original), true);
    assert.equal(await writeSnapshot(out, original), true);
    assert.deepEqual(JSON.parse(await fs.readFile(out, 'utf8')), original);
    const url = `http://127.0.0.1:${server.address().port}/`;
    const child = spawn(process.execPath, [path.join(__dirname, 'fetch_data.cjs')], {
      env: { ...process.env, SOURCE_URL: url, CODING_SOURCE_URL: url, DATA_OUTPUT: out }
    });
    let errorOutput = '';
    child.stderr.on('data', chunk => { errorOutput += chunk; });
    child.stdout.resume();
    const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    assert.equal(exitCode, 1);
    assert.match(errorOutput, /Could not find Artificial Analysis data manifest/);
    assert.deepEqual(JSON.parse(await fs.readFile(out, 'utf8')), original);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(out, { force: true });
    await fs.rmdir(directory);
  }
});

test('buildFrontierModels strips incomplete rows and computes unsaturated hard index and rank shift', () => {
  const m1 = simplifyModel({
    id: 'm1', slug: 'legacy-inflated', name: 'Legacy Inflated', intelligenceIndex: 62,
    intelligenceIndexCostPerTask: { total: 5 },
    gdpPdfAllPass: 0.2, frontierCode20: 0.35, terminalBench41: 0.5, frontierphysics: 0.25, terminalBenchScience: 0.6, hleDiamond: 0.5
  });
  const m2 = simplifyModel({
    id: 'm2', slug: 'frontier-specialist', name: 'Frontier Specialist', intelligenceIndex: 60,
    intelligenceIndexCostPerTask: { total: 3 },
    gdpPdfAllPass: 0.32, frontierCode20: 0.48, terminalBench41: 0.65, frontierphysics: 0.34, terminalBenchScience: 0.76, hleDiamond: 0.77,
    harveyLab: 0.185
  });
  const mIncomplete = simplifyModel({
    id: 'm3', slug: 'incomplete', name: 'Incomplete', intelligenceIndex: 55,
    intelligenceIndexCostPerTask: { total: 1 },
    gdpPdfAllPass: 0.2, frontierCode20: 0.3
  });
  const frontier = buildFrontierModels([m1, m2, mIncomplete]);
  assert.equal(frontier.length, 2);
  const spec = frontier.find(r => r.id === 'm2');
  const leg = frontier.find(r => r.id === 'm1');
  assert.equal(spec.frontierIndex, 55.13);
  assert.equal(spec.aaRank, 2);
  assert.equal(spec.frontierRank, 1);
  assert.equal(spec.rankDelta, 1);
  assert.equal(spec.frontierScores.harveyLaw, 18.5);
  assert.equal(leg.rankDelta, -1);
});

test('buildHumanArenaModels matches effort-aware variants without cloning onto low-effort siblings and falls back safely', async () => {
  assert.equal(eloToWinPct(1360, 1360, 220), 50);
  assert.ok(eloToWinPct(1526, 1360, 220) > 80);

  const museMax = simplifyModel({
    id: 'mw-max', slug: 'muse-wonder', name: 'Muse Wonder (Max)', shortName: 'Muse Wonder (max)',
    intelligenceIndex: 43.6, intelligenceIndexCostPerTask: { total: 6.95 },
    release: { slug: 'muse-wonder', name: 'Muse Wonder' },
    effort: { slug: 'max', label: 'Max', level: 4 },
    gdpval: 1770.3, briefcaseElo: 1720.0
  });
  const museHigh = simplifyModel({
    id: 'mw-high', slug: 'muse-wonder-high', name: 'Muse Wonder (High)', shortName: 'Muse Wonder (high)',
    intelligenceIndex: 41.2, intelligenceIndexCostPerTask: { total: 4.1 },
    release: { slug: 'muse-wonder', name: 'Muse Wonder' },
    effort: { slug: 'high', label: 'High', level: 3 }
  });
  const museLow = simplifyModel({
    id: 'mw-low', slug: 'muse-wonder-low', name: 'Muse Wonder (Low)', shortName: 'Muse Wonder (low)',
    intelligenceIndex: 35.0, intelligenceIndexCostPerTask: { total: 1.2 },
    release: { slug: 'muse-wonder', name: 'Muse Wonder' },
    effort: { slug: 'low', label: 'Low', level: 1 }
  });
  const qwenMax = simplifyModel({
    id: 'qw-max', slug: 'qwen3-8-max', name: 'Qwen3.8 Max (0902)', shortName: 'Qwen3.8 Max (0902)',
    intelligenceIndex: 52.0, intelligenceIndexCostPerTask: { total: 2.1 },
    release: { slug: 'qwen3-8-max', name: 'Qwen3.8 Max' },
    effort: { slug: 'xhigh', label: 'xHigh', level: 3 }
  });

  const arenaRows = buildHumanArenaModels([museMax, museHigh, museLow, qwenMax], {
    chatRows: [
      { category: 'overall', model_name: 'Muse Wonder (High)', rating: 1510.9, vote_count: 8400 },
      { category: 'overall', model_name: 'Qwen3.8-Max (0902)', rating: 1465.2, vote_count: 12000 }
    ],
    webdevRows: [
      { category: 'overall', model_name: 'Muse Wonder (Max)', rating: 1723.9, vote_count: 2064 }
    ],
    docRows: [],
    designByCat: {
      website: [{ modelId: 'muse-wonder-1.0', elo: 1375, winRate: 63.8, battles: 4960, avgCostUsd: 0.4279 }],
      gamedev: [{ modelId: 'qwen3-8-max', elo: 1460, winRate: 70.0, battles: 80 }]
    }
  });

  // museLow must NOT inherit un-suffixed muse-wonder-1.0 or (Max) ratings, and High must retain its own evidence.
  assert.deepEqual(arenaRows.map(r => r.id).sort(), ['mw-high', 'mw-max', 'qw-max']);
  const mw = arenaRows.find(r => r.id === 'mw-max');
  const qw = arenaRows.find(r => r.id === 'qw-max');
  assert.equal(mw.arenaRaw.chatElo, null);
  assert.equal(arenaRows.find(r => r.id === 'mw-high').arenaRaw.chatElo, 1510.9);
  assert.equal(mw.arenaRaw.designWebElo, 1375);
  assert.equal(mw.arenaRaw.designWebWinRate, 63.8);
  assert.equal(mw.arenaRaw.gdpvalElo, 1770.3);
  assert.equal(mw.humanIndex, 50, 'a single-row source is neutral');
  assert.equal(mw.arenaRaw.coverage, 0.6);
  // GameDev & SVG form the dedicated creativeCraft pillar (separate from designUi), with low-sample shrinkage!
  assert.equal(qw.humanScores.designUi, null);
  assert.equal(qw.humanScores.creativeCraft, 50, 'single entry receives midpoint percentile');
  assert.equal(qw.humanScores.creativeCraft, qw.designSub.gamedev);

  // Independent style diagnostics cannot break a tie in human preferences.
  const slopPleaser = simplifyModel({
    id: 'slop-m', slug: 'slop-pleaser', name: 'Slop Pleaser (Max)', shortName: 'Slop Pleaser (max)',
    intelligenceIndex: 36.6, intelligenceIndexCostPerTask: { total: 2.3 },
    gdpvalElo: 1680, aa3dElo: 1030, code2videoElo: 1020,
    personalityBench: { indexScores: { slop: 75.3 } }
  });
  const balancedFlag = simplifyModel({
    id: 'flag-m', slug: 'balanced-flag', name: 'Balanced Flag (Max)', shortName: 'Balanced Flag (max)',
    intelligenceIndex: 62.0, intelligenceIndexCostPerTask: { total: 4.0 },
    gdpvalElo: 1830, aa3dElo: 1270, code2videoElo: 1450,
    personalityBench: { indexScores: { slop: 7.0 } }
  });
  const balancedArena = buildHumanArenaModels([slopPleaser, balancedFlag], {
    chatRows: [
      { category: 'overall', model_name: 'Slop Pleaser (Max)', rating: 1498, vote_count: 20000 },
      { category: 'overall', model_name: 'Balanced Flag (Max)', rating: 1498, vote_count: 20000 }
    ],
    webdevRows: [
      { category: 'overall', model_name: 'Slop Pleaser (Max)', rating: 1654, vote_count: 10000 },
      { category: 'overall', model_name: 'Balanced Flag (Max)', rating: 1820, vote_count: 2000 }
    ],
    designByCat: {
      website: [
        { modelId: 'slop-pleaser', elo: 1357, battles: 20000 },
        { modelId: 'balanced-flag', elo: 1348, battles: 1500 }
      ]
    }
  });
  const spRes = balancedArena.find(x => x.id === 'slop-m');
  const bfRes = balancedArena.find(x => x.id === 'flag-m');
  assert.ok(bfRes.humanScores.antiSlop > spRes.humanScores.antiSlop);
  assert.equal(bfRes.humanScores.chatVibe, spRes.humanScores.chatVibe);
  assert.equal(bfRes.humanScores.webdev, 97.62);
  assert.equal(spRes.humanScores.webdev, 0.5);
  assert.ok(Math.abs(bfRes.humanIndex - spRes.humanIndex) < 1, 'opposite WebDev and design results cancel independently of AA style');

  // Debiased pureVisual: fresh higher-Website-Elo release must not be inverted below an older lower-Website model inflated by GameDev/SVG & battle count
  const oldGameHeavy = simplifyModel({
    id: 'old-m', slug: 'old-visual', name: 'Old Visual (Max)', shortName: 'Old Visual (max)',
    intelligenceIndex: 55, intelligenceIndexCostPerTask: { total: 6 }
  });
  const freshWebStrong = simplifyModel({
    id: 'fresh-m', slug: 'fresh-visual', name: 'Fresh Visual (Max)', shortName: 'Fresh Visual (max)',
    intelligenceIndex: 60, intelligenceIndexCostPerTask: { total: 5 }
  });
  const visCheck = buildHumanArenaModels([oldGameHeavy, freshWebStrong], {
    designByCat: {
      website: [
        { modelId: 'old-visual', elo: 1338, battles: 5800 },
        { modelId: 'fresh-visual', elo: 1375, battles: 320 }
      ],
      uicomponent: [
        { modelId: 'old-visual', elo: 1380, battles: 600 },
        { modelId: 'fresh-visual', elo: 1365, battles: 260 }
      ],
      gamedev: [{ modelId: 'old-visual', elo: 1470, battles: 1200 }],
      svg: [{ modelId: 'old-visual', elo: 1420, battles: 900 }]
    }
  });
  const oldV = visCheck.find(x => x.id === 'old-m');
  const freshV = visCheck.find(x => x.id === 'fresh-m');
  assert.ok(
    freshV.humanScores.pureVisual > oldV.humanScores.pureVisual,
    `fresh stronger Website model (${freshV.humanScores.pureVisual}) must outscore older GameDev/SVG-heavy model (${oldV.humanScores.pureVisual})`
  );

  // Fault tolerance: network error falls back cleanly to previous snapshot
  const fallbackPrev = {
    humanArenaModels: arenaRows,
    lmArenaPublishDate: '2026-11-11',
    orgLeaderboards: {
      arenaChat: { rows: [{ rank: 1, rawName: 'Muse Wonder (Max)', modelId: 'mw-max', score: 1510.9, votes: 3000, cost: 6.95 }] },
      arenaWebdev: { rows: [{ rank: 1, rawName: 'Muse Wonder (Max)', modelId: 'mw-max', score: 1723.9, votes: 2064, cost: 6.95 }] },
      designArena: { rows: [{ rank: 1, rawName: 'Muse Wonder (Max)', modelId: 'mw-max', score: 1375, cost: 6.95 }] }
    }
  };
  const degraded = await fetchHumanArenas([museMax], fallbackPrev, async () => { throw new Error('offline'); });
  assert.deepEqual(degraded.humanArenaModels.map(r => r.id), ['mw-max'], 'drop entries missing from current AA');
  assert.equal(degraded.lmArenaPublishDate, '2026-11-11');

  // Partial outage guard: if HuggingFace LMArena 500s while Design Arena succeeds with >= 10 models,
  // fetchHumanArenas must NOT overwrite previous arenaChat/arenaWebdev with half-empty data, and must sync AA prices!
  const manyDesignModels = Array.from({ length: 15 }, (_, idx) => simplifyModel({
    id: `dm-${idx}`, slug: `design-m-${idx}`, name: `Design M ${idx}`, shortName: `Design M ${idx}`,
    intelligenceIndex: 55, intelligenceIndexCostPerTask: { total: 2 + idx * 0.1 }
  }));
  const repricedMuse = { ...museMax, cost: 3.5, intelligenceIndex: 45.0 };
  const partialDegraded = await fetchHumanArenas(
    [repricedMuse, ...manyDesignModels],
    fallbackPrev,
    async url => {
      if (url.includes('huggingface.co')) throw new Error('500 Internal Server Error');
      return Buffer.from(JSON.stringify({
        data: manyDesignModels.map((m, i) => ({ modelId: m.slug, elo: 1380 - i * 5, battles: 500 }))
      }));
    }
  );
  assert.equal(partialDegraded.humanArenaModels.length, 16, 'fresh Design Arena data survives a separate Arena outage');
  assert.equal(partialDegraded.arenaBoards.arenaChat?.rows?.length, 1, 'arenaChat leaderboard preserved on partial outage');
  assert.equal(partialDegraded.arenaBoards.arenaWebdev?.rows?.length, 1, 'arenaWebdev leaderboard preserved on partial outage');
  const syncedMw = (await fetchHumanArenas([repricedMuse], fallbackPrev, async () => { throw new Error('offline'); })).humanArenaModels[0];
  assert.equal(syncedMw.cost, 3.5, 'fallback humanArenaModels syncs updated AA cost');
  assert.equal(syncedMw.aaIndex, 45.0, 'fallback humanArenaModels syncs updated AA intelligenceIndex');
  assert.equal(partialDegraded.arenaBoards.arenaChat.rows[0].cost, 3.5, 'fallback arenaChat board syncs updated AA cost');
});

test('fetchModels preserves per-modality media tracks and provider pricing when optional sub-manifests fail', async () => {
  const key = 'cd'.repeat(32);
  const html = flight({
    '1': { manifest: { path: '/data/models.txt', key } },
    '2': { manifest: { path: '/data/image.txt', key } },
    '3': { manifest: { path: '/data/video.txt', key } },
    '4': { manifest: { path: '/data/hosts.txt', key } }
  });
  const models = Array.from({ length: 50 }, (_, i) => ({ ...model, id: `m-${i}`, slug: `s-${i}` }));
  const imgItems = Array.from({ length: 6 }, (_, i) => ({
    id: `img-${i}`, slug: `img-${i}`, name: `Img ${i}`, elo: 1200 - i * 5, price: 30, creator: { name: 'BFL', color: '#112233' }
  }));
  const vidItems = Array.from({ length: 6 }, (_, i) => ({
    id: `vid-${i}`, slug: `vid-${i}`, name: `Vid ${i}`, elo: 1180 - i * 5, price: 12, creator: { name: 'Wan', color: '#223344' }
  }));
  const prevTts = Array.from({ length: 6 }, (_, i) => ({
    id: `tts:t-${i}`, slug: `t-${i}`, name: `TTS ${i}`, shortName: `TTS ${i}`, mediaKind: 'tts',
    intelligenceIndex: 75 - i, cost: 0.015, creator: { name: 'OpenAI', color: '#10a37f' },
    isReasoning: false, isOpenWeights: false,
    mediaScores: { t2i: null, imgEdit: null, t2v: null, i2v: null, vidEdit: null, tts: 75 - i },
    mediaRaw: { kind: 'tts', unitZh: '每千字语音', unitEn: '/ 1k chars', ttsElo: 1200, pricePer1mChars: 15 }
  }));
  const prevProviders = [{ host: 'CloudA', cost: 0.35, timeSec: 50 }, { host: 'CloudB', cost: 0.45, timeSec: 60 }];
  const previous = {
    manifestPath: '/data/models.txt',
    hostsManifestPath: '/data/hosts.txt',
    models: [{ id: 'm-0', providers: prevProviders }],
    mediaModels: prevTts
  };

  const res = await fetchModels(html, 'https://example.test/', previous, async url => {
    if (url.endsWith('/data/models.txt')) return encryptedPayload({ models }, key);
    if (url.endsWith('/data/image.txt')) return encryptedPayload({ media: { textToImage: imgItems } }, key);
    if (url.endsWith('/data/video.txt')) return encryptedPayload({ media: { textToVideo: vidItems } }, key);
    throw new Error('503 Service Unavailable'); // both /data/hosts.txt and /text-to-speech fail!
  }, { includeHosts: true, includeMedia: true });

  assert.equal(res.mediaModels.filter(m => m.mediaKind === 'image').length, 6);
  assert.equal(res.mediaModels.filter(m => m.mediaKind === 'video').length, 6);
  assert.equal(res.mediaModels.filter(m => m.mediaKind === 'tts').length, 6, 'previous TTS rows preserved even though image+video >= 10');
  assert.deepEqual(res.models.find(m => m.id === 'm-0').providers, prevProviders, 'previous providers preserved when hosts manifest fails');
});

test('new hard benchmarks (MLCR, MMMU-Pro, SRE), 3D/Video/Slop, buildMediaModels, and buildSnapshotDiff work accurately', () => {
  const m = simplifyModel({
    id: 'm-full', slug: 'flagship-v6', name: 'Flagship v6', intelligenceIndex: 59.1,
    intelligenceIndexCostPerTask: { total: 4.5, input: 2.0, nonCacheInput: 0.2, cacheRead: 1.5, cacheWrite: 0.3, output: 2.5, reasoning: 1.8, answer: 0.7 },
    mlcrOverall: 0.2778, mmmuPro: 0.8769, itBenchSre: 0.3823, ifbench: 0.812,
    aa3dElo: 1202.4, code2videoElo: 1535.6,
    personalityBench: { indexScores: { slop: 20.0, warmth: 84.8, imagination: 94.3, expressiveness: 90.5 } }
  });
  assert.equal(m.subscores.mlcr, 27.78);
  assert.equal(m.subscores.mmmuPro, 87.69);
  assert.equal(m.frontierScores.itBenchSre, 38.23);
  assert.equal(m.expertElo.aa3d, 1202.4);
  assert.equal(m.expertElo.code2video, 1535.6);
  assert.equal(m.personality.slop, 20);
  assert.equal(m.costBreakdown.cacheRead, 1.5);

  const media = buildMediaModels({
    imagePayload: {
      imageLeaderboards: { textToImage: [{ id: 'i1', releaseDate: '2026-11-01', openWeightsUrl: 'https://hf.co/flux' }] },
      media: {
        textToImage: [{ id: 'i1', slug: 'flux-pro', name: 'Flux Open', elo: 1200, price: 40, creator: { name: 'BFL', color: '#112233' } }],
        imageEditing: [{ id: 'i1', slug: 'flux-pro', name: 'Flux Open', elo: 1180, price: 40, creator: { name: 'BFL', color: '#112233' } }]
      }
    },
    videoPayload: {
      media: {
        textToVideo: [{ id: 'v1', slug: 'wan-3', name: 'Wan 3.0 (2026-08-15)', elo: 1174, price: 12, creator: { name: 'Alibaba', color: '#ff7018' } }]
      }
    },
    ttsRows: [{
      isRepresentative: true,
      pricePer1mCharacters: 15,
      model: { id: 't1', slug: 'tts-1', name: 'TTS One', qualityElo: 1212.7, isOpenWeights: false, creator: { name: 'AssemblyAI', color: '#5A70EC' } },
      performance: { medianGenerationTimeSeconds: 10.45, medianCharactersPerSecond: 162.9 },
      latencyPerformance: { medianTimeToFirstAudioMs: 218 }
    }]
  });
  assert.equal(media.length, 3);
  const img = media.find(x => x.mediaKind === 'image');
  const vid = media.find(x => x.mediaKind === 'video');
  const tts = media.find(x => x.mediaKind === 'tts');
  assert.equal(img.cost, 0.04);
  assert.equal(img.isOpenWeights, true);
  assert.deepEqual(img.mediaScores, { t2i: 50, imgEdit: 50 }, "a single observation is the neutral percentile");
  assert.equal(vid.cost, 1);
  assert.equal(vid.shortName, 'Wan 3.0');
  assert.equal(tts.cost, 0.015);
  assert.equal(tts.mediaRaw.ttfaMs, 218);

  const prevSnap = {
    models: [{ id: 'a', name: 'Model A', intelligenceIndex: 55, cost: 2.0 }],
    cyberModels: [{ id: 'c1', name: 'Cyber Old', intelligenceIndex: 50, cost: 1.0 }]
  };
  const nextSnap = {
    models: [
      { id: 'a', name: 'Model A', intelligenceIndex: 56.2, cost: 1.5 },
      { id: 'b', name: 'Model B', intelligenceIndex: 60.0, cost: 3.0, releaseDate: '2026-10-07' }
    ],
    cyberModels: [
      { id: 'c1', name: 'Cyber Old', intelligenceIndex: 50, cost: 1.0 },
      { id: 'c2', name: 'Cyber New', intelligenceIndex: 63.5, cost: 2.4, releaseDate: '2026-11-18' }
    ]
  };
  const diffs = buildSnapshotDiff(nextSnap, prevSnap, '2026-11-18');
  const newModelEv = diffs.find(d => d.id === 'b' && d.kind === 'new');
  assert.ok(newModelEv && newModelEv.date === '2026-11-18' && newModelEv.releaseDate === '2026-10-07');
  assert.ok(diffs.some(d => d.id === 'c2' && d.tab === 'cyber' && d.kind === 'new'));
  assert.ok(diffs.some(d => d.id === 'a' && d.kind === 'price-drop' && d.pct === -25));
  assert.ok(diffs.some(d => d.id === 'a' && d.kind === 'score'));
});

test('LiveBench 2.0 parser, weighted score, per-task cost, orgLeaderboards, and fallback work accurately', async () => {
  const csvRows = parseSimpleCsv('a,b\n"x,1","y""2"\nfoo,bar\r\n');
  assert.deepEqual(csvRows, [{ a: 'x,1', b: 'y"2' }, { a: 'foo', b: 'bar' }]);

  const models = [
    { id: 'm-1', slug: 'claude-fable-5-2', name: 'Claude Fable 5.2 (max)', shortName: 'Claude Fable 5.2 (max)', cost: 26.5, intelligenceIndex: 64.5, family: { slug: 'claude-fable-5-2' }, creator: { name: 'Anthropic' } },
    { id: 'm-2', slug: 'muse-wonder', name: 'Muse Wonder (max)', shortName: 'Muse Wonder (max)', cost: 6.95, intelligenceIndex: 55.0, family: { slug: 'muse-wonder' }, creator: { name: 'Meta' } }
  ];
  const tableCsv = [
    'model,long_agentic,reasoning,coding,browser,data_analysis,research,design',
    'claude-fable-5.2,80,90,80,85,80,95,84',
    'muse-wonder-1.0,70,80,75,75,70,80,82'
  ].join('\n');
  const categoriesJson = {
    'Long Agentic': ['long_agentic'], Reasoning: ['reasoning'], Coding: ['coding'],
    Browser: ['browser'], 'Data Analysis': ['data_analysis'], Research: ['research'], Design: ['design'],
    _overall_weights: { 'Long Agentic': 2, Coding: 1.5, Design: 1.5 }
  };
  const costCsv = [
    'model,long_agentic,nq_long_agentic,reasoning,nq_reasoning,coding,nq_coding,browser,nq_browser,data_analysis,nq_data_analysis,research,nq_research,design,nq_design',
    'claude-fable-5.2,100,10,20,10,30,10,10,10,10,10,20,10,10,10',
    'muse-wonder-1.0,50,10,10,10,15,10,5,10,5,10,10,10,5,10'
  ].join('\n');

  const { board, byModelId } = parseLiveBenchData({ tableCsv, categoriesJson, costCsv, releaseId: '20261106', models });
  assert.equal(board.date, '2026-11-06');
  assert.equal(board.totalCount, 2);
  assert.equal(board.matchedCount, 2);
  assert.equal(board.rows[0].rank, 1);
  assert.equal(board.rows[0].modelId, 'm-1');
  // Weighted avg = (80*2 + 90*1 + 80*1.5 + 85*1 + 80*1 + 95*1 + 84*1.5) / 9 = 756 / 9 = 84.00
  assert.equal(board.rows[0].score, 84);
  // Cost = 200 / 70 = 2.8571
  assert.equal(board.rows[0].lbCost, 2.8571);
  assert.equal(byModelId.get('m-2').rank, 2);
  assert.equal(byModelId.get('m-2').design, 82);

  const boards = buildOrgArenaBoards(models, {
    chatRows: [{ model_name: 'Muse Wonder (Max)', rating: 1510.7, vote_count: 15331, category: 'overall' }],
    webdevRows: [{ model_name: 'Claude Fable 5.2', rating: 1823.8, vote_count: 1875, category: 'overall' }],
    designByCat: {
      website: [{ modelId: 'muse-wonder-1.0', elo: 1375.4, winRate: 63.8, battles: 4983 }],
      uicomponent: [{ modelId: 'muse-wonder-1.0', elo: 1359.2 }]
    },
    lmArenaPublishDate: '2026-11-18'
  });
  assert.equal(boards.arenaChat.rows[0].modelId, 'm-2');
  assert.equal(boards.arenaWebdev.rows[0].modelId, 'm-1');
  assert.equal(boards.designArena.rows[0].suites.uicomponent, 1359);

  // Graceful fallback when LiveBench network fails
  const fb = await fetchLiveBench(models, { orgLeaderboards: { livebench: board } }, async () => { throw new Error('offline'); });
  assert.equal(fb.board.totalCount, 2);
  assert.equal(fb.byModelId.get('m-1').overall, 84);
});

test('buildModelArenaIndex, simplifyCyberModel, and cleanMediaShortName guard against false matches and ambiguous labels', () => {
  const kimiLow = simplifyModel({
    id: 'kimi-low', slug: 'kimi-k3-low', name: 'Kimi K3 (Low)', shortName: 'Kimi K3 (low)',
    intelligenceIndex: 47.0, intelligenceIndexCostPerTask: { total: 0.72 },
    isOpenWeights: true,
    release: { slug: 'kimi-k3', name: 'Kimi K3' },
    effort: { slug: 'low', label: 'Low', level: 1 }
  });
  const ds1017 = simplifyModel({
    id: 'ds-1017', slug: 'deepseek-v4-1-flash-1017', name: 'DeepSeek V4.1 Flash 1017 (max)', shortName: 'DeepSeek V4.1 Flash 1017 (max)',
    intelligenceIndex: 55.6, intelligenceIndexCostPerTask: { total: 1.98 },
    isOpenWeights: true,
    release: { slug: 'deepseek-v4-1-flash-1017', name: 'DeepSeek V4.1 Flash' },
    effort: { slug: 'max', label: 'Max', level: 4 }
  });
  const tencentHy4 = simplifyModel({
    id: 'hy4-id', slug: 'tencent-hy4', name: 'Tencent Hy4 (max)', shortName: 'Tencent Hy4 (max)',
    intelligenceIndex: 52.8, intelligenceIndexCostPerTask: { total: 2.4 },
    release: { slug: 'tencent-hy4', name: 'Tencent Hy4' },
    effort: { slug: 'max', label: 'Max', level: 4 }
  });
  const nemotronVl = simplifyModel({
    id: 'nem-vl', slug: 'nemotron-3-5-super-vl', name: 'Nemotron 3.5 Super VL', shortName: 'Nemotron 3.5 Super VL',
    intelligenceIndex: 49.4, intelligenceIndexCostPerTask: { total: 0.9 },
    isOpenWeights: true,
    release: { slug: 'nemotron-3-5-super-vl', name: 'Nemotron 3.5 Super VL' }
  });

  const idx = buildModelArenaIndex([kimiLow, ds1017, tencentHy4, nemotronVl]);
  // Low-effort variant must never masquerade as the un-suffixed flagship in external leaderboards
  assert.equal(idx.resolve('kimi-k3'), null);
  assert.equal(idx.resolve('Kimi K3 (Low)')?.id, 'kimi-low');
  // Explicit MMDD conflict (-0910 vs -1017) must be rejected, while un-dated family slug resolves cleanly
  assert.equal(idx.resolve('DeepSeek-V4.1-Flash-20260910 (Max)'), null);
  assert.equal(idx.resolve('DeepSeek-V4.1-Flash (Max)')?.id, 'ds-1017');
  // Vendor-prefix stripping and quantization stripping before alias lookup
  assert.equal(idx.resolve('Hy4')?.id, 'hy4-id');
  assert.equal(idx.resolve('Hy4 preview'), null, 'a preview must not inherit the production price');
  assert.equal(idx.resolve('nemotron-super-vl-3.5-nvfp4')?.id, 'nem-vl');

  // Cyber model whose max-effort variant is absent from priced models inherits open-weights & parses effort
  const byFamily = new Map([['kimi-k3', kimiLow]]);
  const cyberKimi = simplifyCyberModel({
    id: 'cyber-kimi-max', slug: 'kimi-k3', name: 'Kimi K3 (Max)', shortName: 'Kimi K3 (max)',
    score: 57.6, costPerTask: 3.1, refusalRate: 0,
    modelCreators: { name: 'Moonshot AI', color: '#111111' }
  }, new Map(), null, byFamily);
  assert.equal(cyberKimi.isOpenWeights, true);
  assert.equal(cyberKimi.isReasoning, true);
  assert.deepEqual(cyberKimi.effort, { slug: 'max', label: 'Max', level: 60 });

  // Generic TTS tier names are disambiguated with full product/creator context
  assert.equal(cleanMediaShortName('Standard', 'OpenAI TTS-1', 'OpenAI'), 'OpenAI TTS-1');
  assert.equal(cleanMediaShortName('Standard', 'Amazon Polly Standard', 'Amazon'), 'Amazon Polly Standard');
  assert.equal(cleanMediaShortName('Standard', 'Standard', 'Google'), 'Google Standard');
  assert.equal(cleanMediaShortName('Studio', 'Studio', 'Google'), 'Google Studio');

  // Suite-wide methodology/Elo rescaling wave (>25% & >=8 rows) is suppressed so real launches survive
  const prevMedia = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, name: `Media ${i}`, intelligenceIndex: 50, cost: 0.05 }));
  const rescaledMedia = [
    ...prevMedia.map(r => ({ ...r, intelligenceIndex: 59.5 })),
    { id: 'm-new', name: 'Flux Next', intelligenceIndex: 82, cost: 0.04, releaseDate: '2026-11-19' }
  ];
  const withTask = r => ({...r, mediaKind:'image', mediaTask:'t2i', mediaCosts:{t2i:r.cost}, mediaScores:{t2i:r.intelligenceIndex}});
  const waveDiffs = buildSnapshotDiff(
    { mediaModels: rescaledMedia.map(withTask) },
    { mediaModels: prevMedia.map(withTask), diffEvents: [{ date: '2026-11-18', kind: 'new', tab: 'models', id: 'prev-1', name: 'Prior Flagship', score: 63.2, cost: 2.1 }] },
    '2026-11-19'
  );
  assert.equal(waveDiffs.filter(d => d.kind === 'score').length, 0);
  assert.ok(waveDiffs.some(d => d.id === 'm-new' && d.kind === 'new'));
  assert.ok(waveDiffs.some(d => d.id === 'prev-1' && d.kind === 'new'));

  // Coding-agent harness canonicalization merges inconsistent upstream casings/aliases by agentSlug
  const canonAgents = canonicalizeCodingAgents([
    { id: '1', agentSlug: 'opencode', agentName: 'OpenCode', family: { slug: 'OpenCode:m1', name: 'OpenCode - M1' } },
    { id: '2', agentSlug: 'opencode', agentName: 'Opencode', family: { slug: 'Opencode:m2', name: 'OpenCode - M2' } },
    { id: '3', agentSlug: 'copilot-cli', agentName: 'GitHub Copilot CLI', family: { slug: 'GitHub Copilot CLI:m1', name: 'Copilot - M1' } },
    { id: '4', agentSlug: 'copilot-cli', agentName: 'Copilot CLI', family: { slug: 'Copilot CLI:m2', name: 'Copilot - M2' } },
    { id: '5', agentSlug: 'devin-cli', agentName: 'Devin CLI', family: { slug: 'Devin CLI:m1', name: 'Devin - M1' } },
    { id: '6', agentSlug: 'devin-fusion-cli', agentName: 'Devin Fusion CLI', family: { slug: 'Devin Fusion CLI:m1', name: 'Devin Fusion - M1' } }
  ]);
  assert.deepEqual(canonAgents.map(a => a.agentName), [
    'OpenCode', 'OpenCode', 'GitHub Copilot CLI', 'GitHub Copilot CLI', 'Devin CLI', 'Devin Fusion CLI'
  ]);
  assert.equal(canonAgents[1].family.slug, 'OpenCode:m2');
  assert.equal(canonAgents[3].family.slug, 'GitHub Copilot CLI:m2');

  // Media shortName collision disambiguation (distinct full names + slug qualifier fallback)
  const dupMedia = buildMediaModels({
    ttsRows: [
      { isRepresentative: true, pricePer1mCharacters: 60, model: { id: 't-turbo', slug: 'speech-02-turbo', name: 'Speech-02-Turbo', shortName: 'Speech-02-HD', qualityElo: 1120, creator: { name: 'MiniMax' } } },
      { isRepresentative: true, pricePer1mCharacters: 100, model: { id: 't-hd', slug: 'speech-02-hd', name: 'Speech-02-HD', shortName: 'Speech-02-HD', qualityElo: 1130, creator: { name: 'MiniMax' } } },
      { isRepresentative: true, pricePer1mCharacters: 20, model: { id: 't-q1', slug: 'qwen-tts-plus', name: 'Qwen TTS Plus', shortName: 'Qwen TTS Plus', qualityElo: 1200, creator: { name: 'Alibaba' } } },
      { isRepresentative: true, pricePer1mCharacters: 20, model: { id: 't-q2', slug: 'qwen-tts-plus-controlled-voice', name: 'Qwen TTS Plus', shortName: 'Qwen TTS Plus', qualityElo: 1190, creator: { name: 'Alibaba' } } }
    ]
  });
  const shortById = new Map(dupMedia.map(m => [m.id, m.shortName]));
  assert.equal(shortById.get('tts:t-turbo'), 'Speech-02-Turbo');
  assert.equal(shortById.get('tts:t-hd'), 'Speech-02-HD');
  assert.equal(shortById.get('tts:t-q1'), 'Qwen TTS Plus');
  assert.equal(shortById.get('tts:t-q2'), 'Qwen TTS Plus (controlled voice)');

  // Multi-harness coding-agent launch wave collapses per underlying model so prior diffs & price shifts are never wiped out
  const existingCa = [{ id: 'ca-old', name: 'Claude Code - Old', modelName: 'Old Model', intelligenceIndex: 55, cost: 4 }];
  const floodCa = [
    ...existingCa,
    ...Array.from({ length: 13 }, (_, i) => ({ id: `ca-glm-${i}`, name: `Harness${i} - GLM-5.3-Flash`, modelName: 'GLM-5.3-Flash (Max)', intelligenceIndex: 30 + i, cost: 1.5 })),
    ...Array.from({ length: 12 }, (_, i) => ({ id: `ca-luna-${i}`, name: `Harness${i} - GPT-6 Luna`, modelName: 'GPT-6 Luna (Max)', intelligenceIndex: 18 + i, cost: 1.0 }))
  ];
  const floodDiffs = buildSnapshotDiff(
    { codingAgents: floodCa },
    {
      codingAgents: existingCa,
      diffEvents: [
        { date: '2026-11-21', kind: 'price-up', tab: 'models', id: 'm-price', name: 'Price Model', oldCost: 4, cost: 8, pct: 100 },
        { date: '2026-10-07', kind: 'new', tab: 'media', id: 'm-old', name: 'Older Media', score: 70, cost: 0.05 },
        { date: '2026-11-19', kind: 'new', tab: 'models', id: 'm-mid', name: 'Mid Model', score: 60, cost: 2 }
      ]
    },
    '2026-11-26'
  );
  assert.equal(floodDiffs.filter(d => d.tab === 'coding-agents' && d.kind === 'new').length, 2, 'collapses 25 harness rows into top 1 per underlying model');
  assert.ok(floodDiffs.some(d => d.id === 'ca-glm-12'), 'keeps highest-scoring harness for GLM-5.3-Flash');
  assert.ok(floodDiffs.some(d => d.id === 'm-price' && d.kind === 'price-up'), 'preserves prior price events');
  for (let i = 1; i < floodDiffs.length; i++) {
    assert.ok(floodDiffs[i - 1].date >= floodDiffs[i].date, 'merged diffEvents stay chronologically sorted DESC');
  }

  // simplifyChangelog recognizes nested intelligenceIndexCostPerTask.cost.total format
  const nestedCostLog = simplifyChangelog(
    [{ dateLa: '2026-11-25', type: 'modelAdded', title: 'Nested Cost Model', url: '/models/nested' }],
    [{ id: 'nc-1', name: 'Nested Cost Model', intelligenceIndex: 51.2, intelligenceIndexCostPerTask: { cost: { total: 1.25 } } }]
  );
  assert.equal(nestedCostLog[0].meta.hasPricing, true);

  // simplifyChangelog collapses same-date same-URL multi-effort bursts keeping highest-scoring variant
  const burstLog = simplifyChangelog(
    [
      { dateLa: '2026-12-11', type: 'modelAdded', title: 'Astra (Low)', url: '/models/astra' },
      { dateLa: '2026-12-11', type: 'modelAdded', title: 'Astra (Max)', url: '/models/astra' },
      { dateLa: '2026-12-11', type: 'modelAdded', title: 'Astra (Persistent)', url: '/models/astra' },
      { dateLa: '2026-12-11', type: 'articlePublished', title: 'Astra Review', url: '/articles/astra' }
    ],
    [
      { id: 'a-low', name: 'Astra (Low)', intelligenceIndex: 43.2, intelligenceIndexCostPerTask: { total: 0.4 } },
      { id: 'a-max', name: 'Astra (Max)', intelligenceIndex: 64.0, intelligenceIndexCostPerTask: { total: 6.1 } },
      { id: 'a-per', name: 'Astra (Persistent)', intelligenceIndex: 63.0, intelligenceIndexCostPerTask: { total: 18.5 } }
    ]
  );
  assert.equal(burstLog.length, 2, 'collapses 3 same-day same-URL effort rows into 1');
  assert.equal(burstLog[0].title, 'Astra (Max)');
  assert.equal(burstLog[0].meta.variantCount, 3);
  assert.equal(burstLog[1].title, 'Astra Review');

  // persistent effort, amazon- vendor prefix (Amazon Ergo), and Step 5 vs Step 5 Preview isolation
  const amazonErgo = simplifyModel({
    id: 'amz-ergo', slug: 'amazon-ergo', name: 'Amazon Ergo', shortName: 'Amazon Ergo',
    intelligenceIndex: 38.0, intelligenceIndexCostPerTask: { total: 1.67 },
    isOpenWeights: true, release: { slug: 'amazon-ergo', name: 'Amazon Ergo' }
  });
  const stepMain = simplifyModel({
    id: 'step5-main', slug: 'step-5', name: 'Step 5', shortName: 'Step 5',
    intelligenceIndex: 50.0, intelligenceIndexCostPerTask: { total: 1.0 },
    isOpenWeights: false, release: { slug: 'step-5', name: 'Step 5' }
  });
  const stepPrev = simplifyModel({
    id: 'step5-prev', slug: 'step-5-preview', name: 'Step 5 Preview', shortName: 'Step 5 Preview',
    intelligenceIndex: 42.0, intelligenceIndexCostPerTask: { total: 0.8 },
    isOpenWeights: true, release: { slug: 'step-5-preview', name: 'Step 5 Preview' }
  });
  const astraPer = simplifyModel({
    id: 'astra-per', slug: 'astra-persistent', name: 'Astra (Persistent)', shortName: 'Astra (persistent)',
    intelligenceIndex: 63.0, intelligenceIndexCostPerTask: { total: 18.5 },
    release: { slug: 'astra', name: 'Astra' }, effort: { slug: 'persistent', label: 'persistent', level: 70 }
  });
  const extIdx = buildModelArenaIndex([amazonErgo, stepMain, stepPrev, astraPer]);
  assert.equal(extIdx.resolve('ergo-1.0')?.id, 'amz-ergo');
  assert.equal(extIdx.resolve('Ergo')?.id, 'amz-ergo');
  assert.equal(extIdx.resolve('Step 5')?.id, 'step5-main');
  assert.equal(extIdx.resolve('Step 5 Preview (High)')?.id, 'step5-prev');
  assert.equal(extIdx.resolve('Astra (Persistent)')?.id, 'astra-per');
  const cyberPer = simplifyCyberModel({
    id: 'c-per', slug: 'astra-persistent', name: 'Astra (Persistent)', score: 61, costPerTask: 15
  });
  assert.deepEqual(cyberPer.effort, { slug: 'persistent', label: 'Persistent', level: 70 });
});

test('metadata cannot create fake pricing and agent weight evidence requires an unambiguous matched release', () => {
  const meta = modelMetadata({...model, intelligenceIndex:undefined, intelligenceIndexCostPerTask:undefined});
  assert.ok(meta && !('intelligenceIndex' in meta) && !('cost' in meta));
  const m = {creator:{name:'Example'}, family:{name:'One'}, isOpenWeights:true};
  const a = {...agent, model:{release:{shortName:'One'}}};
  const marked = openBaseWeights([m]);
  assert.equal(simplifyCodingAgent(a,3,marked).isOpenWeights,true);
  assert.equal(simplifyCodingAgent({...a,isRouter:true},3,marked).isOpenWeights,false);
  assert.equal(simplifyCodingAgent({...a,modelCreators:[{name:'Different'}]},3,marked).isOpenWeights,false);
  const mixed = openBaseWeights([m,{...m,isOpenWeights:false}]);
  assert.equal(simplifyCodingAgent(a,3,mixed).isOpenWeights,false);
  assert.equal(simplifyCyberModel({id:'x',name:'Kimi New',score:61,costPerTask:1}).isOpenWeights,false);
});

test('coding index uses verified component names, coverage, and arithmetic mean', () => {
  const row = {name:'Agent',intelligenceIndex:60,evalScores:['FrontierCode 2.0','Terminal-Bench v4','SWE-Atlas-QnA']
    .map((name,i)=>({name,score:50+i*10}))};
  validateCodingScores([row],'2.1');
  assert.throws(()=>validateCodingScores([row],'3.0'),/Unverified/);
  assert.throws(()=>validateCodingScores([{...row,intelligenceIndex:90}],'2.1'),/mismatch/);
  assert.throws(()=>validateCodingScores([{...row,evalScores:row.evalScores.slice(1)}],'2.1'),/Incomplete/);
});
