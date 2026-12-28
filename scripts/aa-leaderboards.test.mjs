import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildDecisions, extractTokenRates, attachTokenRates, fetchDecisions} from './aa-leaderboards.cjs';
import {DECISION_COMPONENTS, decisionScore, decisionTask} from '../modules/decision-index.mjs';
import {scenarioMetrics, costProfilesFor} from '../modules/workload.mjs';
import {validateSnapshot} from '../modules/snapshot.mjs';

const snapshot = JSON.parse(readFileSync(new URL('../data/current.json', import.meta.url)));
test('Decision Index uses score, price and time from a single task and converts per-thousand units only once', () => {
  const contestant = {
    contestantSlug:'one', name:'One', indexScore: 73, costPerTaskUsd:.0025, timePerTaskMs:200,
    scores:Object.fromEntries(DECISION_COMPONENTS.map(c => [c.field, c.id === 'paperclip' ? 80 : 70])),
    byDataset:{'aa-paperclip':{costPerTaskUsd:.0001, timePerTaskMs:50}}
  };
  const result = buildDecisions([contestant,{...contestant, name:'Unknown',costPerTaskUsd:0}], '2.1');
  assert.equal(result.excluded.length,1);
  const overall = result.rows[0];
  assert.equal(overall.cost,2.5);
  assert.equal(overall.timeSec,.2);
  const paper = decisionTask(overall,'paperclip');
  assert.equal(paper.cost,.1);
  assert.equal(paper.timeSec,.05);
  assert.equal(paper.intelligenceIndex,80);
  assert.equal(decisionTask(overall,'tools'),null);
  assert.throws(() => buildDecisions([contestant],'9.9'),/Unverified/);
  assert.throws(() => buildDecisions([{...contestant,indexScore:82}],'2.1'),/mismatch/);
});

test('current decision rows can be independently recomputed and version drift retains only verified data', async () => {
  for (const row of snapshot.decisionModels) {
    assert.ok(Math.abs(decisionScore(row.decisions) - row.decisionIndex) < .000051);
    for (const {id} of DECISION_COMPONENTS) {
      const projected = decisionTask(row,id);
      if (projected) assert.ok(projected.cost > 0 && projected.intelligenceIndex >= 0 && projected.intelligenceIndex <= 100);
    }
  }
  const backup = await fetchDecisions(snapshot, async () => 'Artificial Analysis Decision Index v4.0', () => new Map());
  assert.equal(backup.cached,true);
  assert.equal(backup.rows,snapshot.decisionModels);
  const broken = structuredClone(snapshot);
  broken.decisionModels[0].decisions.tools.score = 101;
  assert.throws(()=>validateSnapshot(broken), /decision/);
});

test('a price for a sibling, a missing price, or a duplicate record never enters token comparison', async () => {
  const raw = {id:'peak',price1mInputTokens:1,price1mOutputTokens:3,cacheHitPrice:0,contextWindowTokens:1000};
  const records = rows => new Map([['1',{nested:{initialModels:rows}}]]);
  assert.deepEqual(extractTokenRates(records([raw])).get('peak'), {input:1,output:3,context:1000,read:0});
  assert.throws(()=>extractTokenRates(records([raw, raw])),/Duplicate/);
  assert.equal(extractTokenRates(records([{...raw,price1mInputTokens:null}])).size,0);
  const models = [{id:'peak',family:{slug:'line'}},{id:'low',family:{slug:'line'}}];
  const last = {models:[{id:'peak',tokenRates:{input:2,output:6}}]};
  const restore = await attachTokenRates(models,last, async()=>records([]));
  assert.deepEqual(restore, {cached:true,count:1});
  assert.equal(models[0].tokenRates.output,6);
  assert.equal(models[1].tokenRates,undefined);
  assert.deepEqual(costProfilesFor('media').map(p=>p.id),['benchmark']);
  assert.deepEqual(costProfilesFor('decisions').map(p=>p.id),['benchmark']);
});

test('custom scenarios keep tied midpoints, preserve zero, and never substitute overall scores', () => {
  const rows = [10,10,0].map((score,i)=>({id:String(i),frontierScores:{terminal4:score,frontierCode:score},intelligenceIndex:99}));
  const scores = scenarioMetrics(rows);
  assert.equal(scores.get('0').coding,75);
  assert.equal(scores.get('1').coding,75);
  assert.equal(scores.get('2').coding,0);
  assert.equal(scores.get('0').reasoning,null);
  assert.equal(scores.get('1').visual,null);
});

test('a long price table with too few matching IDs falls back only for known models', async () => {
  const models = Array.from({length:10},(_,i)=>({id:String(i)}));
  const previous = {models:models.map(m=>({...m,tokenRates:{input:1,output:2}})),tokenPriceCount:10};
  const raw = models.map(({id})=>({id:id==='0'?id:'other-'+id,price1mInputTokens:2,price1mOutputTokens:10}));
  const result = await attachTokenRates(models,previous,async()=>new Map([['x',{initialModels:raw}]]));
  assert.deepEqual(result,{cached:true,count:10});
  assert.equal(models[0].tokenRates.input,1);
});
