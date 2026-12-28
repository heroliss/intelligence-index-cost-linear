import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {discoverRelease} from './livebench.cjs';
import {buildModelArenaIndex} from './identity.cjs';
import updater from './fetch_data.cjs';
import {validateSnapshot} from '../modules/snapshot.mjs?v=20261228-02';
const {hasMaterialLatencyShift, fetchCodingAgents, sourceHealth} = updater;
const prior = JSON.parse(readFileSync(new URL('../data/current.json', import.meta.url), 'utf8'));

test('independent coding outage retains a complete, verifiable index only', async () => {
  const broken = async () => '<html>maintenance</html>';
  const recovered = await fetchCodingAgents(prior.models, prior, broken);
  assert.equal(recovered.cached, true);
  assert.equal(recovered.version, prior.codingAgentIndexVersion);
  assert.equal(recovered.excluded, prior.codingAgentExcludedCount);
  assert.deepEqual(recovered.rows, prior.codingAgents);
  await assert.rejects(fetchCodingAgents([], null, broken), /Could not find coding-agent/);
  await assert.rejects(fetchCodingAgents([], {...prior, codingAgentIndexVersion:'3.0'}, broken), /Unverified/);
  const bad = structuredClone(prior);
  bad.codingAgents[0].evalScores.pop();
  await assert.rejects(fetchCodingAgents([], bad, broken), /Incomplete/);
  assert.throws(() => validateSnapshot(bad), /Incomplete/);
});

test('successive outages preserve each source’s last trusted date and clear independently', () => {
  const day1 = '2026-11-19T00:00:00.000Z', day2 = '2026-11-20T00:00:00.000Z';
  const first = sourceHealth(['codingAgents'], {updatedAt:day1});
  const second = sourceHealth(['codingAgents','decisions'], {updatedAt:day2, sourceHealth:first});
  assert.deepEqual(second.retainedAt, {codingAgents:day1, decisions:day2});
  const third = sourceHealth(['decisions'], {sourceHealth:second});
  assert.deepEqual(third.retainedAt, {decisions:day2});
  assert.deepEqual(sourceHealth([], {sourceHealth:third}), {cached:[]});
});

test('latency thresholds respect subsecond decisions, speech, providers and measurement jitter', () => {
  const base = {
    decisionModels: [{id:'d', timeSec:0.06, decisions:{tools:{timeSec:0.04}}}],
    mediaModels: [{id:'t', mediaKind:'tts', timeSec:2, mediaRaw:{ttfaMs:310,cps:160}}],
    models:[{id:'m', timeSec:100, providers:[{host:'A',timeSec:90}]}]
  };
  for (const [mutate, expected] of [
    [d => { d.decisionModels[0].timeSec = .062; }, false],
    [d => { d.decisionModels[0].timeSec = .08; }, true],
    [d => { d.decisionModels[0].decisions.tools.timeSec = .052; }, true],
    [d => { d.decisionModels[0].decisions.tools.timeSec = null; }, true],
    [d => { d.mediaModels[0].timeSec = 1.55; }, true],
    [d => { d.mediaModels[0].mediaRaw.ttfaMs = 450; }, true],
    [d => { d.mediaModels[0].mediaRaw.cps = 105; }, true],
    [d => { d.mediaModels[0].mediaRaw.cps = 158; }, false],
    [d => { d.models[0].providers[0].timeSec = 70; }, true],
    [d => { d.models[0].providers[0].timeSec = 86; }, false]
  ]) {
    const draft = structuredClone(base);
    mutate(draft);
    assert.equal(hasMaterialLatencyShift(base, draft), expected, String(mutate));
  }
});

test('release discovery ignores unrelated, nonexistent and future dates', async () => {
  const fixture = code => async url => Buffer.from(url.endsWith('.js?a=1') ? code :
    '<script src="/static/js/main.89aa.js?a=1"></script>');
  const bundle = 'const when="20270303", ids=[ "20261106", "20261216", "20270230", "20270408" ];';
  assert.equal(await discoverRelease(fixture(bundle),'2027-03-04'),'20261216');
  assert.equal(await discoverRelease(fixture(bundle),'2026-11-07'),'20261106');
  assert.equal(await discoverRelease(fixture("const ids=['20261106','20270119',]"),'2027-02-01'),'20270119');
  await assert.rejects(discoverRelease(fixture(bundle),'2026-10-01'),/No published/);
});

test('a distinct full release or a checkpoint in a different year cannot borrow a price', () => {
  const idx = buildModelArenaIndex([
    {id:'base', name:'Example', slug:'example', family:{slug:'example'}},
    {id:'v',name:'Sample 1220 (High)',slug:'sample', family:{slug:'sample'},effort:{slug:'high'},releaseDate:'2026-12-20'}
  ]);
  assert.equal(idx.match('Example (Full)'),null);
  assert.equal(idx.match('Sample-20251220 (High)'),null);
  assert.equal(idx.match('Sample-20261220 (High)').kind,'direct');
  assert.equal(idx.match('Sample (High)').kind,'family');
});

test('shared publication and browser admission reject malformed units, dates, identities and samples', () => {
  for (const edit of [
    s => { s.updatedAt = '2026-02-31T11:30:00Z'; },
    s => { s.models[0].releaseDate = '2026-02-29'; },
    s => { s.decisionUnpriced = null; },
    s => { s.unpricedModels = [{...s.models[0], cost:undefined}]; },
    s => { s.decisionModels[0].decisions.tools.timeSec = -1; },
    s => { s.codingAgents[0].costPercentiles = {p50:50,p95:4}; },
    s => { s.codingAgents[0].evalScores.find(v=>/terminal/i.test(v.name)).name = 'Terminal-Bench v4.8'; },
    s => { s.orgLeaderboards.arenaDoc.rows[0].votes = 0; },
    s => { s.orgLeaderboards.arenaChat.rows.find(r=>r.modelId).matchKind = 'unknown'; },
    s => { s.orgLeaderboards.livebench.rows[0].lbCost = -1; },
    s => { s.orgLeaderboards.livebench.releaseId = '20260231'; },
    s => { s.orgLeaderboards.arenaAgent.date = '2026-13-14'; }
  ]) {
    const bad = structuredClone(prior);
    edit(bad);
    assert.throws(()=>validateSnapshot(bad),undefined,String(edit));
  }
});
