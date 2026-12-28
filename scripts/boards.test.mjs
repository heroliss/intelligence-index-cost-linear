import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {indexBoards, orgRowSpotKey} from '../modules/boards.mjs';
import {joinEvidence, EVIDENCE_LENSES} from '../modules/evidence.mjs';
import {computeOrgDivergence} from '../modules/divergence.mjs';

const source = readFileSync(new URL('../data/current.json', import.meta.url),'utf8');
test('raw source tables, pricing lenses and comparison cohorts agree on identity',()=>{
  const data = JSON.parse(source);
  joinEvidence(data);
  const {orgBoards,orgRankIndex} = indexBoards(data);
  const models = new Map(data.models.map(m=>[m.id,m]));
  assert.equal(orgRankIndex.size,models.size);
  for (const {id, get} of EVIDENCE_LENSES) {
    const board = orgBoards.find(b=>b.id===id);
    assert.equal(board.scatterTarget.yLens,id);
    const priced = board.rows.filter(r=>r.modelId);
    assert.equal(data.models.filter(m=>Number.isFinite(get(m))).length,priced.length);
    for (const r of priced) {
      const model = models.get(r.modelId);
      assert.equal(r.cost,model.cost);
      const ref = model[id];
      assert.equal(ref.score,r.score);
      assert.equal(ref.count,board.rows.length);
      assert.equal(ref.rank,r.rank);
      if (r.battles) assert.equal(ref.votes,r.battles);
      assert.equal(orgRankIndex.get(r.modelId).ranks[id].exact, r.matchKind !== 'family');
    }
  }
  const analysis = computeOrgDivergence(orgBoards,orgRankIndex,models);
  for (const item of analysis.rows) {
    for (const r of [...item.autoEntries,...item.humanEntries]) assert.ok(r.exact);
  }
});

test('a similar name suggests a family only, without inheriting its price, open flag or exact rank',()=>{
  const data = JSON.parse(source);
  const family = data.models.find(m=>m.family?.slug);
  const rawName = family.family.slug;
  data.orgLeaderboards.arenaChat.rows = [{rank:1,score:100,rawName},{rank:2,score:98,rawName}];
  const {orgBoards,orgRankIndex} = indexBoards(data);
  const board = orgBoards.find(b=>b.id==='arenaChat');
  assert.notEqual(orgRowSpotKey(board.rows[0]),orgRowSpotKey(board.rows[1]));
  for (const r of board.rows) {
    assert.equal(r.cost,null);
    assert.equal(r.isOpenWeights,null);
    assert.equal(r.modelId,null);
  }
  assert.ok(!orgRankIndex.get(family.id).ranks.arenaChat?.exact);
});
