// Historical series refer to unmodified, priced benchmark configurations.
// Workload estimates and current filters must never leak into past observations.
import {available} from './decision.mjs?v=20261228-02';
import {rankScores} from './benchmarks.mjs?v=20261228-02';

export const TRACKS = Object.freeze({
  models: {field:'models', version:'modelIndexVersion', source:'models', cap:2, floor:55, presets:[0.1,0.5,1,2,5]},
  'coding-agents': {field:'codingAgents', version:'codingAgentIndexVersion', source:'codingAgents', cap:0.5, floor:50, presets:[0.5,1,2,5,10]},
  decisions: {field:'decisionModels', version:'decisionVersion', source:'decisions', cap:0.1, floor:65, presets:[0.01,0.05,0.1,0.2,0.5]}
});
export const hasTimeline = key => Object.hasOwn(TRACKS, key);
const dayMs = 86400000;
export const dayNumber = date => Date.parse(date.slice(0,10)+'T00:00:00Z') / dayMs;
const text = (str, limit) => typeof str === 'string' && str.length > 0 && str.length <= limit && !/\p{Cc}/u.test(str);
const validVersion = version => text(version,32) && /^\d+(?:\.\d+){0,5}$/.test(version);
const validInstant = value => text(value,32) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
export const validDate = date => /^\d{4}-\d\d-\d\d$/.test(date) && validInstant(date+'T00:00:00.000Z');
const validKey = id => text(id,256);
const validRow = row => validKey(row.id) && text(row.name,420) &&
  Number.isFinite(row.intelligenceIndex) && row.intelligenceIndex >= 0 && row.intelligenceIndex <= 100 &&
  Number.isFinite(row.cost) && row.cost > 0 && row.cost <= 1e7;

export function snapshotDay(data, commit = null) {
  if (!validInstant(data?.updatedAt)) throw new TypeError('Invalid history timestamp');
  const boards = {};
  for (const [key, track] of Object.entries(TRACKS)) {
    const version = data[track.version];
    const items = data[track.field];
    if (!Array.isArray(items) || !items.length || data.sourceHealth?.cached?.includes(track.source)) continue;
    if (!validVersion(version)) continue; // An unknown benchmark version cannot be compared.
    const rows = items.filter(available).map(r => ({
      id:r.id, name:r.shortName || r.name, cost:r.cost, intelligenceIndex:r.intelligenceIndex
    }));
    if (!rows.length) continue;
    if (!rows.every(validRow) || new Set(rows.map(r=>r.id)).size !== rows.length)
      throw new TypeError('Invalid historical records for ' + key + ' ' + data.updatedAt);
    rows.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    boards[key] = {version, rows};
  }
  return {at:data.updatedAt, commit, boards};
}

// Deduplicate unchanged observations across days. All values retain the exact
// precision of the published JSON, including prices very close to a budget.
export function packDays(days) {
  const samples = [], index = new Map();
  function intern({id,name,intelligenceIndex,cost}) {
    const point = [id,name,intelligenceIndex,cost];
    const hash = JSON.stringify(point);
    if (!index.has(hash)) { index.set(hash,samples.length); samples.push(point); }
    return index.get(hash);
  }
  const frames = days.map(day => {
    const frame = {at:day.at,commit:day.commit};
    for (const key of Object.keys(TRACKS)) {
      const board = day.boards[key];
      if (board) frame[key] = [board.version,board.rows.map(intern)];
    }
    return frame;
  });
  return {schema:1, samples, frames};
}

export function unpackDays(input) {
  const fail = () => { throw new TypeError('Invalid benchmark history'); };
  if (input?.schema !== 1 || !Array.isArray(input.samples) || !Array.isArray(input.frames) ||
      input.frames.length > 400 || input.samples.length > 300000) fail();
  const samples = input.samples.map(p => {
    if (!Array.isArray(p) || p.length !== 4) fail();
    const row = {id:p[0],name:p[1],intelligenceIndex:p[2],cost:p[3]};
    if (!validRow(row)) fail();
    return row;
  });
  let prior = '';
  return input.frames.map(d => {
    if (!validInstant(d?.at) || d.at.slice(0,10) <= prior || typeof d.commit !== 'string' || !/^[0-9a-f]{40}$/.test(d.commit)) fail();
    prior = d.at.slice(0,10);
    const boards = {};
    for (const key of Object.keys(TRACKS)) {
      if (!Object.hasOwn(d,key)) continue;
      const item = d[key];
      if (!Array.isArray(item) || item.length !== 2 || !validVersion(item[0]) ||
          !Array.isArray(item[1]) || !item[1].length || item[1].length > 3000) fail();
      const rows = item[1].map(idx=>{
        if (!Number.isSafeInteger(idx) || !samples[idx]) fail();
        return samples[idx];
      });
      if (new Set(rows.map(r=>r.id)).size !== rows.length) fail();
      boards[key] = {version:item[0], rows};
    }
    if (!Object.keys(boards).length) fail();
    return {at:d.at,commit:d.commit,boards};
  });
}

// Same-day rows always come from the active snapshot. A cached browser copy
// must never be paired with observations from its future.
export function timelineFor(archive, live, key) {
  if (!hasTimeline(key)) throw new RangeError('Unknown benchmark');
  const end = dayNumber(live.at);
  const dates = new Map(archive.filter(d => dayNumber(d.at)<end && dayNumber(d.at)>=end-180)
    .map(d => [dayNumber(d.at), d]));
  dates.set(end,live);
  const start = [...dates].find(([,day])=>day.boards[key])?.[0] ?? end;
  const series = [];
  for (let i = start; i <= end; i++) {
    const d = dates.get(i);
    series.push({date:new Date(i*dayMs).toISOString().slice(0,10), at:d?.at ?? null,
      commit:d?.commit ?? null, version:d?.boards[key]?.version ?? null, rows:d?.boards[key]?.rows || []});
  }
  return series;
}

export function readTrendParams(key, params = new URLSearchParams()) {
  const track = TRACKS[key];
  const q = params.get('question'), metric = params.get('metric'), day = params.get('day');
  const id = params.get('follow');
  const decimal = value => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ? Number(value) : NaN;
  const money = decimal(params.get('budget')), score = decimal(params.get('target'));
  const range = decimal(params.get('days'));
  return {
    question:['target','model'].includes(q) ? q : 'budget',
    metric:['cost','rank'].includes(metric) ? metric : 'score',
    id:validKey(id) && id.trim() ? id : '',
    budget:Number.isFinite(money) && money >= 0.000001 && money <= 1e6 ? money : track.cap,
    target:Number.isFinite(score) && score >= 0.000001 && score <= 100 ? score : track.floor,
    days:[7,30,90].includes(range) ? range : params.get('days') === 'all' ? 0 : 30,
    day:validDate(day) ? day : ''
  };
}

export function writeTrendParams(params, q) {
  params.set('question',q.question);
  if (q.question === 'model') {
    if (q.id) params.set('follow',q.id);
    params.set('metric',q.metric);
  } else params.set(q.question,String(q[q.question]));
  if (q.day) params.set('day',q.day);
  params.set('days',q.days ? String(q.days) : 'all');
}

export const trendMetric = q => q.question === 'target' ? 'cost' : q.question === 'budget' ? 'score' : q.metric;
const byScore = (a,b)=>b.intelligenceIndex - a.intelligenceIndex || a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byCost = (a,b)=>a.cost - b.cost || byScore(a,b);

export function queryTimeline(series, q) {
  if (!series.length) return [];
  const last = dayNumber(series.at(-1).date);
  const metric = trendMetric(q);
  return series.filter(d => !q.days || last - dayNumber(d.date) < q.days).map(day => {
    const rows = day.rows;
    const matches = rows.filter(r=>q.question === 'model' ? r.id === q.id
      : q.question === 'target' ? r.intelligenceIndex >= q.target : r.cost <= q.budget);
    const row = matches.sort(q.question === 'target' ? byCost : byScore)[0] || null;
    const rank = row ? rankScores(rows).get(row.id).rank : null;
    const value = row ? metric === 'score' ? row.intelligenceIndex : metric === 'cost' ? row.cost : rank : null;
    return {date:day.date, at:day.at, commit:day.commit, version:day.version, total:rows.length,
      count:matches.length, row, value, rank};
  });
}

// Never draw through an unobserved day, a missing model or a changed test suite.
export function contiguous(a,b) {
  return !!(a?.row && b?.row && a.version && a.version === b.version && dayNumber(b.date)-dayNumber(a.date) === 1);
}

export function changeSince(points, index) {
  if (!points[index]?.row) return null;
  let start = index;
  while (start && contiguous(points[start-1], points[start])) start--;
  if (start === index) return null;
  const first = points[start], last = points[index];
  return {first,delta:last.value-first.value};
}

export function trendCatalog(series) {
  const ids = new Map();
  for (const day of series) for (const row of day.rows) ids.set(row.id,{id:row.id,name:row.name,last:day.date});
  const currentDate = series.at(-1)?.date;
  return [...ids.values()].sort((a,b)=>Number(b.last===currentDate)-Number(a.last===currentDate) || a.name.localeCompare(b.name,'en') || a.id.localeCompare(b.id));
}
