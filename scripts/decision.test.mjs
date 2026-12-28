import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {costSteps, rankValue, POINT_GAP, available, defaultCompareIds, frontierCompareIds} from '../modules/decision.mjs';
import {getSnapshot, validateSnapshot} from '../modules/snapshot.mjs';
import {placeLabels} from '../modules/label-layout.mjs';

const raw = readFileSync(new URL('../data/current.json', import.meta.url), 'utf8');
const row = (id, cost, intelligenceIndex, extra) => ({id, cost, intelligenceIndex, ...extra});

test('the next step is strictly stronger, the cheapest improvement and explicitly above budget', () => {
  const rows = [row('cheap', 0.2, 52), row('bad', 2, 50), row('top', 10, 65), row('near', 3, 61),
    row('retired', 0.1, 100, {deprecated: true}), row('pending', 0.01, 98, {isUnavailable: true}),
    row('alt', 1, 56), row('upgrade', 1.5, 58), row('other', 1, 56)];
  const steps = costSteps(rows, {cap: 1});
  assert.deepEqual(steps.choices.map(c => [c.role, c.row.id]), [['best','alt'],['save','cheap'],['next','upgrade']]);
  assert.deepEqual(costSteps(rows).choices.map(c => c.row.id), ['near','alt','top']);
  assert.deepEqual(costSteps([...rows].reverse()), costSteps(rows));
  assert.equal(costSteps(rows, {cap: 0.05}).minimum.row.id, 'cheap');
  assert.equal(costSteps(rows, {cap: 0.05}).choices.length, 0);
  assert.equal(costSteps(rows, {floor: 66}).minimum, null);
  assert.deepEqual(costSteps([], {}).choices, []);
  assert.throws(() => costSteps(rows, {cap: -1}));
});

test('budget steps satisfy price and score bounds across ties, missing data and permutations', () => {
  let seed = 23;
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 240; i++) {
    const rows = Array.from({length: 1 + i % 120}, (_, k) => row(String(k), Math.floor(random() * 100) / 10,
      Math.floor(random() * 70), {isUnavailable: random() < 0.1}));
    const cap = Math.floor(random() * 101) / 10, floor = Math.floor(random() * 40);
    const pool = rows.filter(r => available(r) && r.intelligenceIndex >= floor && r.cost > 0);
    const feasible = pool.filter(r => !cap || r.cost <= cap);
    const result = costSteps(rows, {cap, floor});
    assert.equal(result.within, feasible.length);
    assert.deepEqual(result, costSteps(rows.reverse(), {cap, floor}));
    if (!feasible.length) { assert.equal(result.choices.length, 0); continue; }
    const best = result.choices[0].row;
    const ceiling = Math.max(...feasible.map(r => r.intelligenceIndex));
    const min = cap ? ceiling : ceiling - POINT_GAP;
    assert.equal(best.cost, Math.min(...feasible.filter(r => r.intelligenceIndex >= min).map(r => r.cost)));
    for (const {row: r, role} of result.choices) {
      assert.ok(!pool.some(o => (o.cost < r.cost && o.intelligenceIndex >= r.intelligenceIndex)
        || (o.cost === r.cost && o.intelligenceIndex > r.intelligenceIndex)));
      if (role === 'save') assert.ok(r.cost < best.cost && r.intelligenceIndex >= best.intelligenceIndex - POINT_GAP);
      if (role === 'next') assert.equal(r.cost, Math.min(...pool.filter(o => o.intelligenceIndex > ceiling).map(o => o.cost)));
    }
  }
});

test('ineligible rows do not get ranks, equal value ties have equal rank in the shared export model', () => {
  const options = [row('A',1,50),row('B',2,100),row('C',1,40),row('D',0.1,90,{deprecated:true}),
    row('E',0.05,98,{isUnavailable:true})];
  const ranked = rankValue(options,1,0,0);
  assert.deepEqual(['A','B','C'].map(k => ranked.rankMap.get(k).rank),[1,1,3]);
  assert.equal(ranked.qualifiedCount, 3);
  assert.equal(rankValue(options,1,51,1).champion, null);
});

test('overlapping dense chart labels yield to points, edges, controls and higher-priority labels', () => {
  for (const width of [215, 316, 638, 1160]) {
    const frame = {left: 0, top: 0, right: width, bottom: 560};
    const obstacles = [{x: width - 150, y: 0, w: 150, h: 38}];
    const dots = Array.from({length: 135}, (_, i) => ({
      id: i, x: (i * 137 + 6) % width, y: (i * 311 + 125) % 560, w: 75 + i % 50, h: 16, priority: i === 0 ? 6 : i % 3
    }));
    const result = placeLabels(dots, frame, {obstacles});
    assert.ok(result.size > 0 && result.size <= Math.max(4, Math.floor(width * 560 / 20800)));
    const occupied = [...obstacles];
    for (const rect of result.values()) {
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= width && rect.y + rect.h <= 560);
      for (const b of occupied) assert.ok(rect.x >= b.x + b.w || rect.y >= b.y + b.h || rect.x + rect.w <= b.x || rect.y + rect.h <= b.y);
      for (const p of dots) assert.ok(rect.x >= p.x + 5 || rect.y >= p.y + 5 || rect.x + rect.w <= p.x - 5 || rect.y + rect.h <= p.y - 5);
      occupied.push(rect);
    }
  }
});

test('only verified responses enter the browser cache, invalid and unavailable responses use the last good copy', async () => {
  let stored;
  const storage = {open: async () => ({put: async (_, res) => { stored = await res.text(); }, match: async () => stored ? new Response(stored) : null})};
  const load = request => getSnapshot('data/current.json', {request, storage});
  const fail = async () => { throw new Error('offline'); };
  await assert.rejects(load(fail), /offline/);
  const fresh = await load(async () => new Response(raw));
  assert.equal(fresh.offline, false);
  await fresh.save();
  assert.equal(stored, raw);
  const invalid = JSON.parse(raw);
  invalid.schemaVersion = 1;
  assert.throws(() => validateSnapshot(invalid));
  for (const request of [fail, async () => new Response('<html>'), async () => new Response(JSON.stringify(invalid)), async () => new Response('', {status: 503})]) {
    const fallback = await load(request);
    assert.equal(fallback.offline, true);
    await fallback.save();
    assert.equal(stored, raw);
  }
  stored = '{}';
  await assert.rejects(load(fail), /offline/);
  await (await getSnapshot('data/current.json', {storage: null, request: async () => new Response(raw)})).save();
});

test('automatic comparison respects current feasibility and never fabricates a longer frontier', () => {
  const rows = [row('premium',10,92), row('open',4,85,{isOpenWeights:true}), row('good',1,82),
    row('middle',2,81), row('old',.01,99,{isUnavailable:true}), row('stale',.001,98,{deprecated:true}),
    row('weak',.1,55), row('budget',1.5,88)];
  const options = {minScore:80,maxCost:4};
  assert.deepEqual(frontierCompareIds(rows,8,options), ['budget','good']);
  assert.deepEqual(frontierCompareIds(rows,1,options), ['budget']);
  assert.deepEqual(frontierCompareIds(rows,2), ['premium','weak']);
  assert.deepEqual(defaultCompareIds(rows,options), ['budget','good','open','middle']);
  assert.deepEqual(defaultCompareIds(rows,{minScore:80,maxCost:1}),['good']);
  assert.deepEqual(defaultCompareIds(rows,{maxCost:.05}),[]);
  assert.deepEqual(defaultCompareIds(rows.filter(r=>!available(r))),[]);
});
