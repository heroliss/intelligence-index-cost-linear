import {rankScores} from './benchmarks.mjs?v=20261228-02';

export const supportsScenarios = key => ['models','frontier','human-arena'].includes(key);

export const SCENARIO_PILLARS = Object.freeze([
  {key:'coding', zh:'代码与终端', en:'Code and CLI', tests:['frontierCode','terminal4']},
  {key:'reasoning', zh:'科学与推理', en:'Science and reasoning', tests:['physics','science','hleDiamond']},
  {key:'visual', zh:'设计偏好', en:'Design preference', human:'pureVisual'},
  {key:'vibe', zh:'对话偏好', en:'Chat preference', human:'chatVibe'},
  {key:'rigor', zh:'文档、流程与知识', en:'Documents, workflows and knowledge', tests:['gdpPdf','automation','omniscience']}
].map(Object.freeze));

export const SCENARIO_PRESETS = Object.freeze([
  ['default','本榜默认','Chart default',null],
  ['fullstack','代码开发','Development',[5,2,0,0,1]],
  ['aesthetic','前端设计','Front-end design',[2,0,5,0,0]],
  ['research','研究分析','Research',[0,4,0,0,5]],
  ['assistant','日常助手','Assistant',[0,1,0,5,2]],
  ['longvision','图文与办公','Design and docs',[0,1,4,0,4]]
].map(([id, zh, en, vector]) => Object.freeze({id, zh, en, weights: vector &&
  Object.freeze(Object.fromEntries(SCENARIO_PILLARS.map(({key}, i) => [key, vector[i]])))})));

// Normalize every measured hard task against its own full priced population
// before combining unlike scales. Filters must never change the reference set.
// The preference board already exposes sample-adjusted percentiles.
export function scenarioMetrics(models) {
  const ranks = new Map();
  for (const pillar of SCENARIO_PILLARS) {
    for (const test of pillar.tests || []) {
      ranks.set(test, rankScores(models, row => row.frontierScores?.[test] ?? row.subscores?.[test]));
    }
  }
  return new Map(models.map(row => {
    const values = {};
    for (const {key, tests, human} of SCENARIO_PILLARS) {
      if (human) values[key] = row.humanScores?.[human] ?? null;
      else {
        const parts = tests.map(test => ranks.get(test).get(row.id)?.percentile);
        values[key] = parts.every(Number.isFinite) ? parts.reduce((a,b)=>a+b,0) / parts.length : null;
      }
    }
    return [row.id, values];
  }));
}

export function computeScenarioScore(row, weights) {
  const base = row?._baseIndex ?? row?.intelligenceIndex ?? null;
  if (!weights) return base;
  let sum = 0, denominator = 0;
  for (const {key} of SCENARIO_PILLARS) {
    const weight = weights[key] ?? 0;
    if (!Number.isFinite(weight) || weight < 0 || weight > 5) return null;
    if (weight === 0) continue;
    const value = row?.scenarioMetrics?.[key];
    if (!Number.isFinite(value)) return null;
    sum += weight * value;
    denominator += weight;
  }
  return denominator > 0 ? Number((sum / denominator).toFixed(2)) : base;
}

export const COST_PROFILES = Object.freeze([
  {id:'benchmark', zh:'成本 · 基准均价', en:'Cost · Benchmark'},
  {id:'chat', zh:'问答 · 1k 入 / 500 出', en:'Chat · 1k in / 500 out', input:1000, output:500},
  {id:'longdoc', zh:'长文 · 32k 入 / 2k 出', en:'Docs · 32k in / 2k out', input:32000, output:2000},
  {id:'reasoning', zh:'推理 · 4k 入 / 8k 出', en:'Reasoning · 4k in / 8k out', input:4000, output:8000},
  {id:'custom', zh:'自定义 Token 用量', en:'Custom token volume'},
  ...['p50','p75','p95'].map(id => ({id, zh:'实测成本 · ' + id.toUpperCase(), en:'Cost · ' + id.toUpperCase(), agent:true}))
].map(Object.freeze));

export function costProfilesFor(key) {
  return COST_PROFILES.filter(p => p.id === 'benchmark' || (p.agent ? key === 'coding-agents' : supportsScenarios(key)));
}

export const DEFAULT_TOKENS = Object.freeze({input:2000, output:1000});
export const validTokens = pair => [pair?.input,pair?.output].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 10000000)
  && pair.input + pair.output > 0;

export function simulateWorkloadCost(row, profileId = 'benchmark', tokens = DEFAULT_TOKENS) {
  if (profileId === 'benchmark') return row?._baseCost ?? row?.cost ?? null;
  const preset = COST_PROFILES.find(p => p.id === profileId);
  if (!preset) return null;
  if (preset.agent) {
    const value = row?.costPercentiles?.[profileId];
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  const pair = profileId === 'custom' ? tokens : preset;
  const rates = row?.tokenRates;
  if (!validTokens(pair) || !rates || ![rates.input, rates.output].every(n => Number.isFinite(n) && n > 0)) return null;
  if (rates.context && pair.input + pair.output > rates.context) return null;
  // Uncached input and all billable output (including reasoning). No inference
  // from benchmark costs, no provider fallbacks, no guessed cache discounts.
  return (rates.input * pair.input + rates.output * pair.output) / 1e6;
}
