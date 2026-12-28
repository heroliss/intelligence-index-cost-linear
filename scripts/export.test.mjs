import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chartCsv, escapeCsv} from '../modules/csv.mjs';
import {money, axisPrice} from '../modules/format.mjs';
import {rankValue} from '../modules/decision.mjs';
import {stageSite, buildAssets} from './stage-site.cjs';

test('CSV fields cannot execute spreadsheet formulas and genuine numbers remain numbers', () => {
  for (const value of ['=1+1','+A2','-VALUE(A2)','@A1','\tA','  \t+test','\u200B=SUM(A1)','＋foo','＠foo','＝23','－foo']) {
    assert.equal(escapeCsv(value), "'" + value);
  }
  for (const val of [1,-1,0,'-33','-0.01','-3.2e-15','3.1','GPT-6.3']) assert.equal(escapeCsv(val),String(val));
  assert.equal(escapeCsv('one,"two"\nthree'),'"one,""two""\nthree"');
  assert.equal(escapeCsv('\r\n=100'), '"\'\r\n=100"');
  for (const val of [null,undefined,NaN,Infinity]) assert.equal(escapeCsv(val),'');
});

test('CSV retains workload, ranks within the visible pool, and does not round away unit prices', () => {
  const rows = ['a','b'].map((id,i) => ({id, name:'=foo', cost:(i+1)*1e-8, intelligenceIndex:50, tokenRates:{input:0.01*(i+1),output:2}}));
  const args = {state:{costProfile:'custom',tokens:{input:1,output:0}, valueWeight:1,minScore:0,maxCost:0,subFee:20,monthlyTasks:20},
    key:'models',snapshot:{updatedAt:'2026-12-28T12:34:56Z'}, rows, pool:rows, isStarred:()=>false, ...rankValue(rows,1,0,0)};
  const [head,...lines] = chartCsv(args);
  const fields = head.split(',');
  const col = name => lines.map(line=>line.split(',')[fields.indexOf(name)]);
  assert.deepEqual(col('Name'),["'=foo","'=foo"]);
  assert.deepEqual(col('InputTokens'),['1','1']);
  assert.deepEqual(col('OutputTokens'),['0','0']);
  assert.deepEqual(col('ScoreRank'),['1','1']);
  assert.deepEqual(col('ValueRank'),['1','2']);
  assert.deepEqual(col('CostPerUnitUSD').map(Number),[1e-8,2e-8]);
  assert.deepEqual(chartCsv({...args,rows:[]}),[head]);
  assert.equal(money(1e-8),'$0.00000001');
  assert.equal(money(0),'$0');
  assert.notEqual(axisPrice(2e-8,1e-7),axisPrice(3e-8,1e-7));
});

test('P95 ranking and monthly scenarios preserve the measured mean and missing percentiles', () => {
  const row = {id:'cli', name:'CLI', intelligenceIndex:48, _baseCost:1.35, cost:6.2,
    costPercentiles:{p05:.03, p50:.33, p95:6.2}};
  const args = {key:'coding-agents',snapshot:{},rows:[row],pool:[row],isStarred:()=>false,
    state:{costProfile:'p95',valueWeight:1,minScore:0,maxCost:0,subFee:20,monthlyTasks:10},...rankValue([row],1,0,0)};
  const [header,line] = chartCsv(args).map(r=>r.split(','));
  const values = Object.fromEntries(header.map((key,i)=>[key,line[i]]));
  assert.equal(values.BenchmarkMeanCostUSD,'1.35');
  assert.equal(values.CostProfile,'p95');
  assert.equal(values.CostPerUnitUSD,'6.2');
  assert.equal(values.CostP05_USD,'0.03');
  assert.equal(values.CostP25_USD,'');
  assert.equal(values.CostP50_USD,'0.33');
  assert.equal(values.CostP75_USD,'');
  assert.equal(values.CostP95_USD,values.CostPerUnitUSD);
  assert.equal(Number(values.EstMonthlyApiUSD),62);
});

test('Pages bundle includes local resources and versions every dependency with the same revision', t => {
  const out = mkdtempSync(join(tmpdir(),'ai-chart-stage-'));
  t.after(()=>rmSync(out,{recursive:true,force:true}));
  const {version,files} = stageSite(out);
  for (const file of ['assets/fonts/LICENSE','assets/fonts/ibm-plex-sans-latin-wght-normal.woff2','modules/workspace.css','data/current.json','modules/evidence.mjs']) {
    assert.ok(files.includes(file) && readFileSync(join(out,file)).length);
  }
  assert.ok(!files.some(f=>f.startsWith('scripts/') || f.startsWith('node_modules/')));
  for (const file of files.filter(f=>/\.(html|js|mjs)$/.test(f))) {
    const text = readFileSync(join(out,file),'utf8');
    for (const [,ver] of text.matchAll(/\.(?:js|mjs|css)\?v=([\w.-]+)/g)) assert.equal(ver,version,file);
  }
  const source = f => readFileSync(new URL('../'+f,import.meta.url),'utf8');
  assert.equal(buildAssets(source).version,version);
  assert.notEqual(buildAssets(f=>source(f)+(f==='modules/evidence.mjs' ? '\n' : '')).version,version);
  for (const changed of ['index.html','chart-math.mjs','modules/evidence.mjs']) {
    assert.throws(()=>buildAssets(f=>f===changed ? source(f).replace(/\?v=[\w.-]+/g,'') : source(f)), /unversioned/);
  }
});

test('legacy coding-agent favorites migrate once, then each variant is independent', async () => {
  const {starKeyOf,migrateStars} = await import('../modules/favorites.mjs');
  const variants = ['m1','m2'].map(id=>({id,slug:'sample-agent',agentSlug:'sample-agent'}));
  const keys = new Set(['sample-agent','another-model']);
  assert.equal(migrateStars(keys,{codingAgents:variants}),true);
  assert.deepEqual([...keys],['another-model','agent:m1','agent:m2']);
  keys.delete(starKeyOf(variants[1]));
  assert.equal(migrateStars(keys,{codingAgents:variants}),false);
  assert.ok(keys.has(starKeyOf(variants[0])));
  assert.ok(!keys.has(starKeyOf(variants[1])));
});

test('unrelated model benchmarks cannot leak general pricing or timing into other tasks', async () => {
  const {joinEvidence} = await import('../modules/evidence.mjs');
  const data = JSON.parse(readFileSync(new URL('../data/current.json',import.meta.url)));
  const {cyberModels,models} = joinEvidence(data);
  assert.ok(models.some(row => row.timeSec && row.tokenRates));
  for (const row of cyberModels) {
    for (const key of ['timeSec','costBreakdown','providers','tokenRates','livebench','subscores','expertElo']) {
      assert.ok(!(key in row),key);
    }
  }
});
