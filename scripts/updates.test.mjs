import test from 'node:test';
import assert from 'node:assert/strict';
import changes from './changes.cjs';
import {buildUpdateFeed, resolveUpdateDetail} from '../modules/updates.mjs';
import {projectMedia} from '../modules/media.mjs';
const date = '2026-11-11';

function media(costs, version = '1') {
  const row = {
    id:'same', name:'Model', mediaKind:'image', mediaCosts:costs, mediaScores:{t2i:70,imgEdit:90},
    mediaStats:{t2i:{version:'3'}, imgEdit:{version}}
  };
  return projectMedia(row, Object.keys(costs)[0]);
}

test('a new media task may change the default without repricing older tasks', () => {
  const p = {mediaModels:[media({imgEdit:.03})]};
  const n = {mediaModels:[media({t2i:.08,imgEdit:.03})]};
  assert.deepEqual(changes.buildSnapshotDiff(n,p,date),[]);
  const next = {mediaModels:[media({t2i:.08,imgEdit:.009}, '2')]};
  assert.deepEqual(changes.buildSnapshotDiff(next,n,date),[]);
});

test('prices for separate tasks on one model generate distinct dated comparisons', () => {
  const p = {mediaModels:[media({imgEdit:.03,t2i:.08})]};
  const n = {mediaModels:[media({t2i:.04,imgEdit:.02})]};
  n.diffEvents = changes.buildSnapshotDiff(n,p,date);
  const {items} = buildUpdateFeed(n);
  assert.equal(items.length,2);
  assert.equal(new Set(items.map(i=>i.key)).size,2);
  const edit = items.find(i=>i.event.mediaTask === 'imgEdit');
  assert.equal(edit.tabTag.zh,'图像编辑');
  n.mediaModels = [media({t2i:.07,imgEdit:.01})];
  const {primaryModel, diffSummary} = resolveUpdateDetail(edit, n);
  assert.equal(primaryModel.row.cost, .01);
  assert.equal(primaryModel.row.intelligenceIndex, 90);
  assert.equal(diffSummary.oldCost, .03);
  assert.equal(diffSummary.newCost, .02);
  assert.equal(diffSummary.pct,-33);
  n.mediaModels = [media({t2i:.07})];
  n.models = [{id:'same', name:'Model', cost:500}];
  assert.equal(resolveUpdateDetail(edit,n).primaryModel,null);
});

test('decision events retain per-thousand units and never cross a methodology revision', () => {
  const version = '2.1';
  const row = {id:'d', name:'D', cost:.008, intelligenceIndex:80};
  const p = {decisionModels:[row],decisionVersion:version};
  const n = {decisionModels:[{...row,cost:.004,intelligenceIndex:82}],decisionVersion:version};
  n.diffEvents = changes.buildSnapshotDiff(n,p,date);
  assert.deepEqual(n.diffEvents.map(ev=>ev.kind),['price-drop','score']);
  const {items} = buildUpdateFeed(n);
  n.decisionModels[0].intelligenceIndex = 95;
  const detail = resolveUpdateDetail(items.find(i=>i.kind === 'price-drop'), n);
  assert.equal(detail.diffSummary.newBreakeven20,5_000_000);
  assert.equal(detail.primaryModel.tab,'decisions');
  assert.equal(resolveUpdateDetail(items.find(i=>i.kind === 'score'),n).diffSummary.newScore,82);
  assert.deepEqual(changes.buildSnapshotDiff({...p, decisionVersion:'3'},n,date),[]);
});

test('unavailable coding agents neither set the price frontier nor take an active rank', () => {
  const prior = {codingAgents:[{id:'a', name:'A', cost:1, intelligenceIndex:78}]};
  const next = {codingAgents:[
    {...prior.codingAgents[0],cost:2},
    {id:'archived', name:'Z', intelligenceIndex:90, cost:.001, isUnavailable:true}
  ]};
  next.diffEvents = changes.buildSnapshotDiff(next, prior, date);
  assert.equal(next.diffEvents.length,1);
  const {primaryModel} = resolveUpdateDetail(buildUpdateFeed(next).items[0], next);
  assert.equal(primaryModel.isPareto,true);
  assert.equal(primaryModel.scoreRank,1);
  assert.equal(primaryModel.suiteTotal,1);
});
