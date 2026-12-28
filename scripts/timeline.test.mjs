import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {trendScale,dateTickIndices} from '../modules/trend-plot.mjs';
import {trendCsv} from '../modules/trend-view.mjs';
import {priorDays, serialize} from './record-history.cjs';
import {
  TRACKS, hasTimeline, dayNumber, snapshotDay, packDays, unpackDays, timelineFor, readTrendParams,
  writeTrendParams, queryTimeline, changeSince, contiguous, trendCatalog, validDate
} from '../modules/timeline.mjs';

const row = (id, intelligenceIndex, cost, extras) => ({id, name:'Name '+id, intelligenceIndex, cost, ...extras});
const rows = [row('a',70,1), row('b',70,0.5), row('c',60,0.5), row('d',80,2), row('x',90,1,{isUnavailable:true})];
const day = (n, models=rows, version='1.1', extra={}) => snapshotDay({
  updatedAt:new Date(Date.UTC(2025,0,n,22)).toISOString(), modelIndexVersion:version, models, ...extra
},'a'.repeat(40));
const defaults = readTrendParams('models');

test('snapshots use the measured mean, unmodified score and strictly identified active rows',()=>{
  assert.ok(hasTimeline('models') && !hasTimeline('toString'));
  assert.deepEqual(day(1).boards.models.rows.map(r=>r.id), ['a','b','c','d']);
  const partial = day(2,rows,'1.1',{codingAgents:rows,codingAgentIndexVersion:'2.1',
    decisionModels:rows,decisionVersion:'2',sourceHealth:{cached:['codingAgents','decisions']}});
  assert.deepEqual(Object.keys(partial.boards), ['models']);
  assert.deepEqual(day(1,rows,'unknown').boards, {});
  assert.deepEqual(day(1,[row('archived',60,2,{deprecated:true})]).boards, {});
  for (const invalid of [[rows[0],rows[0]],[row('',50,2)],[row('a',50,0)],[row('a',120,0.1)]])
    assert.throws(()=>day(1,invalid));
  assert.throws(()=>snapshotDay({updatedAt:'2026-02-29T12:22:00.000Z'}));
});

test('archive packs repeated samples losslessly and rejects corrupt, ambiguous or unordered frames',()=>{
  const days = [day(1),day(2),day(3,[row('c',50,1.000000001)])];
  const packed = packDays(days);
  assert.equal(packed.samples.length,5);
  assert.deepEqual(unpackDays(packed),days);
  assert.deepEqual(JSON.parse(serialize(days)),packed);
  for (const change of [
    p=>p.schema++, p=>p.frames.reverse(), p=>p.frames[0].commit='bad', p=>p.frames[0].at='2025',
    p=>p.frames[0].models[0]='not a version', p=>p.frames[0].models[1].push(99),
    p=>p.frames[0].models[1].push(0), p=>p.samples[0][3]=0, p=>p.samples[1][1]='\n',
    p=>delete p.frames[0].models, p=>p.frames[0].models[1]=[]
  ]) {
    const bad = structuredClone(packed);
    change(bad);
    assert.throws(()=>unpackDays(bad),/Invalid benchmark history/);
  }
});

test('promotion keeps only last available publication per UTC day, no later than yesterday, retaining 180 days',()=>{
  const early = {...day(2),at:'2025-01-02T01:00:00.000Z'};
  assert.deepEqual(priorDays([day(1),early],[day(3),day(2),day(1)],day(3)),[day(1),day(2)]);
  assert.deepEqual(priorDays([day(1),day(2)],[early,day(3),day(5),day(7)],day(4)),[day(1),day(2),day(3)]);
  assert.deepEqual(priorDays([day(1),day(2)],[day(3,[])],day(182)),[day(2)]);
  assert.equal(dayNumber('2024-03-01')-dayNumber('2024-02-28'),2);
  assert.ok(validDate('2024-02-29') && !validDate('2025-02-29'));
});

test('timeline fills gaps, drops the future of stale active data and starts with the first board observation',()=>{
  const series = timelineFor([day(1),day(3),day(4)],day(3,[row('z',53,0.3)]),'models');
  assert.deepEqual(series.map(d=>d.rows.length),[4,0,1]);
  assert.equal(series[1].at,null);
  assert.equal(series[2].rows[0].id,'z');
  assert.deepEqual(trendCatalog(series).map(d=>d.id),['z','a','b','c','d']);
  assert.equal(timelineFor([day(1)],day(2,rows,'1.0',{decisionModels:rows,decisionVersion:'2.1'}),'decisions').length,1);
  assert.throws(()=>timelineFor([],day(1),'unknown'));
});

test('budget and target searches compare raw values, break ties by price then ID and rank vs all priced peers',()=>{
  const series = timelineFor([day(1)],day(2,[row('c',49.99999,0.2),row('b',50,1.00000001),row('a',50,1.00000001)]),'models');
  const budget = queryTimeline(series,{...defaults,budget:1});
  assert.deepEqual(budget.map(d=>[d.row.id,d.value,d.count,d.rank]),[['b',70,3,2],['c',49.99999,1,3]]);
  const target = queryTimeline(series,{...defaults,question:'target',target:50});
  assert.deepEqual(target.map(d=>[d.row.id,d.value,d.rank]),[['b',0.5,2],['a',1.00000001,1]]);
  assert.equal(queryTimeline(series,{...defaults,budget:0.01})[0].value,null);
  const follow = { ...defaults,question:'model',id:'b',metric:'rank' };
  assert.deepEqual(queryTimeline(series,follow).map(d=>d.value),[2,1]);
  assert.equal(queryTimeline(series,{...follow,id:'unknown'})[0].value,null);
});

test('changes never bridge missing dates, excluded configurations, or benchmark versions',()=>{
  const series = timelineFor([day(1),day(2,[row('a',80,1)]),day(4),day(5,rows,'2'),day(6,[])],day(7,rows,'2'),'models');
  const result = queryTimeline(series,defaults);
  assert.equal(changeSince(result,1).delta,0);
  assert.equal(changeSince(result,1).first.date,'2025-01-01');
  for (const i of [0,2,3,4,5,6]) {
    assert.equal(changeSince(result,i),null);
    assert.ok(!contiguous(result[i-1],result[i]));
  }
  assert.equal(queryTimeline(series,{...defaults,days:3}).length,3);
  assert.equal(queryTimeline(series,{...defaults,question:'model',id:'d'})[1].value,null);
});

test('share links retain only the active query and reject impossible dates, metrics and numeric forms',()=>{
  const invalid = readTrendParams('models',new URLSearchParams('question=x&budget=0x10&target=101&day=2025-09-31&metric=x&days=08&follow=%00'));
  assert.deepEqual(invalid,defaults);
  for (const source of ['question=target&target=53.6&days=90','question=budget&budget=0.00001&days=7',
    'question=model&follow=ab%26%2Bc&metric=rank&day=2024-02-29&days=all']) {
    const q = readTrendParams('models',new URLSearchParams(source));
    const out = new URLSearchParams();
    writeTrendParams(out,q);
    assert.equal(out.toString(),source);
    assert.deepEqual(readTrendParams('models',out), q);
  }
});


test('axis ticks stay readable at narrow widths and ranks are always positive integers',()=>{
  for (const count of [1,2,6,7,17,28,30,43,91,181]) for (let width=140; width<=1680; width+=41) {
    const ticks=dateTickIndices(count,width);
    assert.equal(ticks[0],0);
    assert.equal(ticks.at(-1),count-1);
    for (let i=1;i<ticks.length;i++) assert.ok((ticks[i]-ticks[i-1])*width/(count-1)>=46);
  }
  const check=(metric,...vals)=>{
    const s=trendScale(vals.map(value=>({value})),metric);
    assert.ok(s.start<=Math.min(...vals) && s.end>=Math.max(...vals) && s.start<s.end);
    assert.ok(s.ticks.length>=2 && new Set(s.ticks.map(t=>t.label)).size===s.ticks.length);
    if(metric==='rank') assert.ok(s.ticks.every(d=>Number.isInteger(d.value)&&d.value>=1));
    if(metric==='score') assert.ok(s.end<=100);
  };
  check('rank',1,1);
  check('rank',3,20);
  check('cost',0.0000052,0.0000053);
  check('cost',0.06703,0.0687);
  check('score',100);
  check('score',0);
  assert.equal(trendScale([{value:null}],'cost'),null);
});

test('daily CSV quotes unsafe names, preserves dimensions and never fills an unobserved date',()=>{
  const q={...defaults,budget:2};
  const result=queryTimeline(timelineFor([day(1,[row('f',75,1.9971,{name:'=A1'})])],day(3),'models'),q);
  const csv=trendCsv(result,q,'models');
  const [header,a,b]=csv.split('\r\n');
  assert.ok(header.includes('USDperTask') && !header.includes('USDper1000'));
  assert.ok(trendCsv(result,q,'decisions').includes('USDper1000'));
  assert.ok(a.includes(",'=A1,75,1.9971,1,1,1,") && a.endsWith('a'.repeat(40)));
  assert.equal(b,'2025-01-02,models,,budget,2,,score,,,,,,,,,,');
});

test('checked-in history is canonical, bounded, and consistent with the active publication',()=>{
  const raw=readFileSync(new URL('../data/history.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
  const archive=unpackDays(JSON.parse(raw));
  const live=snapshotDay(JSON.parse(readFileSync(new URL('../data/current.json',import.meta.url),'utf8')));
  assert.ok(archive.length);
  assert.equal(serialize(archive),raw);
  assert.deepEqual(archive,priorDays(archive,[],live));
  for (const key of Object.keys(TRACKS)) {
    const points = queryTimeline(timelineFor(archive,live,key),readTrendParams(key));
    assert.equal(points.at(-1).date,live.at.slice(0,10));
    assert.ok(points.every(p=>p.count<=p.total && (!p.row || p.version && p.rank>0 && p.rank<=p.total)));
  }
});
