import test from 'node:test';
import assert from 'node:assert/strict';
import {computeOrgDivergence} from '../modules/divergence.mjs';

const rank = (rank, exact=true) => ({rank, exact});
const boards = ['aa','arenaChat','arenaWebdev','arenaAgent','livebench'].map(id => ({id}));
const cohort = () => new Map(Array.from({length:9}, (_, i) => {
  const ranks = {aa: rank(i+1), arenaAgent:rank(100-i), livebench:rank(40-i,false)};
  if (i < 6) ranks.arenaChat = rank(2*i + 1);
  if (i > 3) ranks.arenaWebdev = rank(i - 3);
  return ['r'+i,{name:'M'+i,familySlug:'family'+i,ranks}];
}));
test('overlapping partial leaderboards compare identical peers and filter only after normalization', () => {
  const index = cohort();
  const full = computeOrgDivergence(boards,index);
  assert.deepEqual(full.cohorts.map(c=>c.count),[6,5]);
  assert.equal(full.rows.length,9);
  assert.ok(full.rows.every(r=>r.gap === 0 && r.coveredCount <= 3));
  const filtered = computeOrgDivergence(boards,index,new Map(),({modelId})=>modelId === 'r2');
  assert.deepEqual(filtered.rows,full.rows.filter(r=>r.modelId === 'r2'));
  assert.equal(filtered.topConsensus,null);
  assert.equal(filtered.topHardSpecialist,null);
  assert.equal(filtered.topHumanFavorite,null);
});
test('ties use a shared midpoint and a small peer set never claims consensus', () => {
  const index = cohort();
  index.get('r0').ranks.aa = rank(2);
  index.get('r0').ranks.arenaChat = rank(3);
  const result = computeOrgDivergence(boards,index);
  assert.equal(result.rows.find(r=>r.modelId === 'r0').autoPct,90);
  assert.equal(result.rows.find(r=>r.modelId === 'r1').autoPct,90);
  assert.ok(result.rows.every(r=>r.gap===0));
  assert.equal(computeOrgDivergence(boards,new Map([...index].slice(0,4))).rows.length,0);
  index.get('r4').ranks.arenaWebdev = rank(1,false);
  assert.deepEqual(computeOrgDivergence(boards,index).cohorts.map(c=>c.count),[6]);
});
