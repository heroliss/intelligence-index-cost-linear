import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {available,costSteps,floorPresets} from '../modules/decision.mjs';
import {cheaperPeer} from '../modules/alternatives.mjs';
import {queryTimeline,TRACKS,timelineFor,snapshotDay,readTrendParams} from '../modules/timeline.mjs';

const row=(id,cost,intelligenceIndex,extra)=>({id,cost,intelligenceIndex,...extra});
const base=row('current',10,61);
const pool=[base,row('same',6,61),row('better',6,61.3),row('near',4,59),row('much cheaper',1,56),
  row('low',0.1,55.99999),row('old',0.01,90,{deprecated:true}),row('missing',0.001,91,{isUnavailable:true})];

test('direct alternatives respect full precision, cap, floor and availability',()=>{
  assert.equal(cheaperPeer(pool,base).row.id,'better');
  assert.equal(cheaperPeer(pool,base,{loss:2}).row.id,'near');
  assert.deepEqual(cheaperPeer(pool,base,{loss:5}),{row:pool[4],saved:9,delta:-5});
  assert.equal(cheaperPeer(pool,base,{loss:5,floor:59.1}).row.id,'better');
  assert.equal(cheaperPeer(pool,base,{loss:2,cap:3}),null);
  assert.equal(cheaperPeer([base,row('expensive',10,70)],base),null);
  assert.equal(cheaperPeer([],base),null);
  assert.throws(()=>cheaperPeer(pool,base,{loss:-5}));
  assert.throws(()=>cheaperPeer(pool,base,{cap:Infinity}));
  assert.equal(cheaperPeer([...pool].reverse(),base).row.id,'better');
});

test('score-first shortlist honors both limits and keeps over-cap upgrades out of the winners',()=>{
  const result=costSteps(pool,{priceFirst:true,cap:4,floor:56});
  assert.deepEqual(result.choices.map(c=>[c.role,c.row.id]),[['lowest','much cheaper'],['upgrade','near']]);
  assert.equal(result.within,2);
  const next=costSteps(pool,{priceFirst:true,cap:4,floor:59});
  assert.deepEqual(next.choices.map(c=>[c.role,c.row.id]),[['lowest','near'],['next','better']]);
  assert.equal(next.within,1);
  const none=costSteps(pool,{priceFirst:true,cap:0.2,floor:56});
  assert.equal(none.choices.length,0);
  assert.equal(none.minimum.row.id,'much cheaper');
  assert.deepEqual(floorPresets(pool,95),[40,45,50,55,60]);
  assert.deepEqual(floorPresets(pool,8),[4,5,6,7,8]);
  assert.deepEqual(floorPresets([],95),[]);
});

test('random score-first selections and substitutions agree with an exhaustive scan',()=>{
  let seed=29;
  const random=()=>((seed=(seed*1664525+1013904223)>>>0)/2**32);
  for(let i=0;i<300;i++){
    const rows=Array.from({length:i%120},(_,j)=>row(String(j),Math.round(random()*700)/100,
      Math.round(random()*100),{isUnavailable:random()<0.2,deprecated:random()<0.05}));
    const cap=i%3 ? Math.floor(random()*700)/100 : 0;
    const floor=Math.floor(random()*88);
    const eligible=rows.filter(r=>available(r) && r.cost>0 && (!cap||r.cost<=cap) && r.intelligenceIndex>=floor);
    const result=costSteps(rows,{priceFirst:true,floor,cap});
    const winner=result.choices[0]?.row;
    assert.equal(result.within,eligible.length);
    assert.equal(new Set(result.choices.map(c=>c.row.id)).size,result.choices.length);
    assert.deepEqual(result,costSteps([...rows].reverse(),{priceFirst:true,floor,cap}));
    if(!eligible.length) assert.equal(winner,undefined);
    else {
      assert.equal(winner.cost,Math.min(...eligible.map(r=>r.cost)));
      assert.equal(winner.intelligenceIndex,Math.max(...eligible.filter(r=>r.cost===winner.cost).map(r=>r.intelligenceIndex)));
    }
    const loss=[0,2,5][i%3];
    const acceptable=eligible.filter(r=>r.cost<base.cost && r.intelligenceIndex>=base.intelligenceIndex-loss);
    const swap=cheaperPeer(rows,base,{loss,cap,floor});
    if(acceptable.length) assert.equal(swap.row.cost,Math.min(...acceptable.map(r=>r.cost)));
    else assert.equal(swap,null);
  }
});

test('the same budget and score produce the same winners in latest snapshot and history',()=>{
  const live=snapshotDay(JSON.parse(readFileSync(new URL('../data/current.json',import.meta.url),'utf8')));
  for (const key of Object.keys(TRACKS)) {
    const series=timelineFor([],live,key);
    const rows=series[0].rows;
    for(const r of rows) {
      const {intelligenceIndex:target,cost:budget}=r;
      const q=readTrendParams(key);
      const byPrice=costSteps(rows,{cap:budget}).choices[0].row;
      const byScore=costSteps(rows,{priceFirst:true,floor:target}).choices[0].row;
      assert.equal(byPrice.id,queryTimeline(series,{...q,budget})[0].row.id);
      assert.equal(byScore.id,queryTimeline(series,{...q,question:'target',target})[0].row.id);
    }
  }
});
