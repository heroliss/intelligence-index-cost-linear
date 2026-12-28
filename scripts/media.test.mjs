import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildMediaModels, degradedTasks, readDetail} from './media.cjs';
import {mediaPercentile, projectMedia, MEDIA_TASKS} from '../modules/media.mjs';
import {validateSnapshot} from '../modules/snapshot.mjs';

const entry = (id, elo, price) => ({id, name: 'Stable Diffusion ' + id, price, elo});
test('each media task uses its own ranking cohort and corresponding rate', () => {
  const rows = buildMediaModels({imagePayload: {media: {
    textToImage: [entry('b', 1200, 250), entry('c', 1200, 100), entry('a', 1400, null), entry('d', 900, 1)],
    imageEditing: [entry('b', 1110, 25), entry('e', 900, 10)]
  }}});
  assert.equal(rows.length, 4);
  const b = rows.find(r => r.id === 'img:b');
  assert.equal(b.isOpenWeights, false, 'a familiar name is not evidence of availability');
  assert.equal(b.cost, .25);
  assert.deepEqual(b.mediaStats.t2i, {rank: 2, last: 3, count: 4});
  assert.equal(b.intelligenceIndex, 50);
  assert.equal(projectMedia(b, 'imgEdit').intelligenceIndex, 100);
  assert.equal(projectMedia(b, 'imgEdit').cost, .025);
  const e = rows.find(r => r.id === 'img:e');
  assert.equal(e.intelligenceIndex, 0);
  assert.equal(projectMedia(e, 'imgEdit').cost, .01);
  assert.equal(projectMedia(e, 't2i'), null);
  assert.equal(mediaPercentile({rank: 2, count: 4, last: 1}), null);
});

test('silent-video results cannot supply confidence or votes for a different Elo', () => {
  const detail = (elo, n) => ({values: {id: 'v', elo, storedRank: 1, appearances: n, rankLower: 1, rankUpper: 3}});
  const options = {
    videoPayload: {media: {textToVideo: [entry('v', 1200, 10)], videoEditing: [entry('v', 1399, 12)]}},
    details: {t2v: {rows: readDetail([detail(1199, 200), detail(1200, 800)])}}
  };
  const [row] = buildMediaModels(options);
  assert.equal(row.mediaStats.t2v.votes, 800);
  assert.equal(row.mediaStats.vidEdit.votes, undefined);
  assert.deepEqual(row.mediaStats.t2v.range, [1, 3]);
  assert.equal(row.cost, .83333333);
  assert.equal(projectMedia(row, 'vidEdit').cost, 1);
  options.details.t2v.rows = readDetail([detail(1200, 200), detail(1200, 400)]);
  assert.equal(buildMediaModels(options)[0].mediaStats.t2v.votes, undefined);
});

test('speech rank deduplicates representative providers and retains the cheapest available rate', () => {
  const voice = (id, qualityElo, pricePer1mCharacters) => ({
    isRepresentative: true, pricePer1mCharacters, model: {id, qualityElo, name: id}
  });
  const [row] = buildMediaModels({ttsRows: [voice('a', 800, 24), voice('b', 850, 0), voice('a', 800, 15)]});
  assert.deepEqual(row.mediaStats.tts, {rank: 2, last: 2, count: 2});
  assert.equal(row.cost, .015);
});

test('a missing subtask is caught even with a full-size parent track', () => {
  const data = JSON.parse(readFileSync(new URL('../data/current.json', import.meta.url)));
  const video = data.mediaModels.filter(m => m.mediaKind === 'video');
  const lost = video.map(r => ({...r, mediaScores: {...r.mediaScores, vidEdit: undefined}}));
  assert.deepEqual(degradedTasks(lost, video, 'video'), ['vidEdit']);
  for (const {id, kind} of MEDIA_TASKS) {
    const rows = data.mediaModels.filter(m => m.mediaKind === kind && m.mediaScores[id] != null);
    assert.ok(rows.length >= 5);
    for (const row of rows) {
      assert.equal(row.mediaScores[id], mediaPercentile(row.mediaStats[id]));
      assert.ok(projectMedia(row, id).cost > 0);
    }
  }
  data.mediaModels[0].cost *= 2;
  assert.throws(() => validateSnapshot(data), /media default/);
});
