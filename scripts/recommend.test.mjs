import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  RECOMMEND_USE_CASES, RECOMMEND_BILLING, RECOMMEND_LICENSES, familyId,
  recommendModels, getRowCaveats, projectCandidates, supportsFamilyPrices, candidateMatch
} from '../modules/recommend.mjs';
import {joinEvidence} from '../modules/evidence.mjs';
import {pickerForChart} from '../modules/shortlist.mjs';

const data = JSON.parse(readFileSync(new URL('../data/current.json', import.meta.url)));
const hydrated = joinEvidence(structuredClone(data));

test('the snapshot retains priced AA records and all source tracks', () => {
  for (const key of ['livebench','arenaChat','arenaWebdev','designArena','arenaAgent','arenaDoc']) {
    assert.ok(data.orgLeaderboards[key].rows.length >= 15, 'Missing ' + key);
  }
  assert.ok(data.humanArenaModels.every(row => data.models.some(m => m.id === row.id && m.cost === row.cost)));
  for (const kind of ['image','video','tts']) assert.ok(data.mediaModels.filter(r => r.mediaKind === kind).length >= 10);
});

for (const uc of RECOMMEND_USE_CASES) {
  test('shortlist satisfies budget, score, identity and non-domination rules for ' + uc.id, () => {
    const observed = projectCandidates(hydrated, uc);
    assert.deepEqual(observed.map(r => [r.id, r.intelligenceIndex, r.cost]),
      projectCandidates(data, uc).map(r => [r.id, r.intelligenceIndex, r.cost]));
    for (const includeFamily of (supportsFamilyPrices(uc) ? [false,true] : [false]))
      for (const billing of RECOMMEND_BILLING) for (const license of RECOMMEND_LICENSES) {
      const possible = observed.filter(r => !r.deprecated && !r.isUnavailable &&
        (includeFamily || !supportsFamilyPrices(uc) || candidateMatch(r,uc)==='direct') &&
        (license.id === 'all' || Boolean(r.isOpenWeights) === (license.id === 'open')));
      const costValues = possible.map(r => r.cost).sort((a,b) => a-b);
      const caps = new Set([0, 0.000001, costValues[Math.floor(costValues.length / 2)] || 0]);
      for (const cap of caps) {
        const result = recommendModels(hydrated, {useCase: uc.id, billing: billing.id, license: license.id, cap, includeFamily});
        const {picks} = result;
        assert.equal(result.useCase.id, uc.id);
        assert.equal(result.billing.id, billing.id);
        assert.equal(result.license.id, license.id);
        const eligible = possible.filter(r => !cap || r.cost <= cap);
        assert.equal(result.totalPool, eligible.length);
        if (!eligible.length) { assert.equal(picks.length, 0); continue; }
        const top = Math.max(...eligible.map(r => r.intelligenceIndex));
        const within = eligible.filter(r => top - r.intelligenceIndex <= billing.gap + 1e-9);
        assert.equal(picks[0].row.cost, Math.min(...within.map(r => r.cost)));
        assert.ok(picks[0].score >= top - billing.gap - 1e-9);
        assert.ok(picks.length > 0 && picks.length <= 3);
        assert.equal(new Set(picks.map(p => p.row.id)).size, picks.length);
        assert.ok(picks.some(p => p.score === top), 'reserve the highest eligible setting');
        const families = new Set();
        for (const pick of picks) {
          const row = eligible.find(r => r.id === pick.row.id);
          assert.equal(pick.score, row.intelligenceIndex);
          assert.equal(pick.rank, 1 + eligible.filter(r => r.intelligenceIndex > pick.score).length);
          assert.equal(pick.row.cost, row.cost);
          assert.ok(!eligible.some(r => (r.cost < row.cost && r.intelligenceIndex >= pick.score) ||
            (r.cost <= row.cost && r.intelligenceIndex > pick.score)), 'dominated selection');
          assert.ok(pick.isFrontier);
          if (families.has(familyId(row))) assert.equal(pick.slot, 'ceiling');
          families.add(familyId(row));
          if (pick.slot === 'ceiling') assert.equal(pick.score, top);
          if (pick.slot === 'saving') assert.ok(row.cost < picks[0].row.cost);
          if (uc.mediaTrack) {
            assert.equal(row.mediaTask, uc.yLens);
            assert.equal(row.mediaCosts[uc.yLens], row.cost);
            assert.equal(row.mediaScores[uc.yLens], pick.score);
          }
          assert.ok(pick.proofs.length > 0);
          for (const note of [pick.reason, ...pick.proofs, ...pick.caveats]) {
            for (const val of [note.zh, note.en]) {
              assert.ok(val.length > 1);
              assert.doesNotMatch(val, /undefined|NaN|\+-|月卡|套餐|quota/i);
            }
          }
        }
      }
    }
  });
}

const model = (id, family, score, cost, extra = {}) => ({
  id, name: id, creator: {name: family}, family: {slug: family}, intelligenceIndex: score, cost, ...extra
});

test('price changes, duplicate families, unavailable records and input order cannot steal the ceiling', () => {
  const models = [
    model('daily', 'A', 62, 5), model('max', 'B', 66, 12), model('low', 'B', 60, .7),
    model('other', 'C', 56, 2), model('extra', 'D', 51, 3),
    model('retired', 'E', 90, .02, {deprecated:true}), model('hidden', 'F', 99, .1, {isUnavailable:true})
  ];
  for (const price of [1, 5, 10.49, 10.51, 99]) {
    const rows = models.map(r => r.id === 'max' ? {...r, cost: price} : r);
    for (const order of [rows, rows.toReversed()]) {
      const {picks} = recommendModels({models: order});
      assert.equal(picks[0].row.id, price <= 5 ? 'max' : 'daily');
      assert.ok(picks.some(p => p.row.id === 'max' && p.rank === 1));
      assert.ok(!picks.some(p => ['low','other','extra','retired','hidden'].includes(p.row.id)));
    }
  }
  const {picks} = recommendModels({models: models.map(r => r.id === 'low' ? {...r, intelligenceIndex: 63} : r)});
  assert.deepEqual(picks.map(p => p.row.id), ['low','max'], 'same-family peak survives when a cheaper setting leads');
  assert.deepEqual(recommendModels({models:models.slice(-2)}).picks, []);
  assert.throws(() => recommendModels({models}, {cap:NaN}), /Invalid/);
});

test('no fabricated higher-effort evidence, implicit plan allowance or silent latency penalty', () => {
  const high = model('max', 'family', 74, 12, {timeSec: 2900, subscores: {hallucination: 69}});
  const low = model('medium', 'family', 71, .2);
  const synth = {
    models: [high, low],
    orgLeaderboards: {arenaAgent: {rows: [{modelId:'max', rank:1, score:1600, sessions:123, matchKind:'family'}]}}
  };
  assert.equal(recommendModels(synth,{useCase:'agent'}).totalPool,0);
  const session = recommendModels(synth, {useCase:'agent',includeFamily:true});
  assert.equal(session.totalPool, 1);
  assert.equal(session.picks[0].row.id, 'max');
  assert.ok(session.picks[0].caveats.some(c => /Family/.test(c.en)));
  const balanced = recommendModels(synth);
  assert.equal(balanced.picks[0].row.id, 'medium');
  assert.ok(!balanced.picks[0].proofs.some(p => /Arena/.test(p.en)));
  const peak = recommendModels(synth, {billing:'sub'}).picks[0];
  assert.equal(peak.row.id, 'max');
  assert.ok(peak.caveats.some(c => /48 min/.test(c.en)));
  assert.ok(peak.caveats.some(c => /69%/.test(c.en)));
  assert.equal(recommendModels(synth,{budget:'balanced'}).billing.id, 'api-balanced');
  assert.deepEqual(recommendModels(synth,{useCase:'writing'}).picks, []);
});

test('the coding and research lenses require complete evidence, zero is a measurement', () => {
  const a = model('a', 'a', 72, 1, {frontierScores: {gdpPdf:80, hleDiamond:40, science:20, frontierCode:45, terminal4:0}});
  const b = model('b', 'b', 89, .1, {frontierScores: {gdpPdf:90, hleDiamond:88, frontierCode:88}});
  const fixture = {frontierModels: [a,b]};
  for (const [useCase, expected] of [['coding-api',22.5], ['research',50]]) {
    const result = recommendModels(fixture,{useCase});
    assert.equal(result.totalPool,1);
    assert.equal(result.picks[0].score, expected);
  }
});

test('ties use the lower price then stable ID, with no obsolete or redundant checkpoints', () => {
  const models = [
    model('b','fam-1203',90, .5), model('a','fam-1214',90, .5),
    model('z','fam-1218',90, .6), model('x','x',86, .3), model('v','v',89, .8)
  ];
  for (const order of [models, models.toReversed()]) {
    const res = recommendModels({models:order});
    assert.deepEqual(res.picks.map(p => [p.row.id,p.rank]), [['x',5], ['a',1]]);
  }
  assert.equal(familyId(models[0]),familyId(models[1]));
  assert.equal(getRowCaveats(data,{mediaKind:'image',mediaScores:{imgEdit:1}},'media').length,1);
  const state = {benchKey:'media', mediaTrack:'video', yLens:'vidEdit', maxCost:2, license:'open', costProfile:'benchmark'};
  assert.deepEqual(pickerForChart(state, {billing:'sub'}), {billing:'sub', useCase:'vidEdit', cap:2, license:'open'});
  assert.equal(pickerForChart({...state,costProfile:'chat'},{}).cap,0);
});
