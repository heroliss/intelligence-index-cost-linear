// AA Decision Index v2.1. Costs in this track are USD per 1,000 tasks.
// They are intentionally isolated from AA Intelligence Index averages.
export const DECISION_INDEX_URL = 'https://artificialanalysis.ai/evaluations/artificial-analysis-decision-index';
export const DECISION_METHOD_URL = 'https://artificialanalysis.ai/methodology/decision-index';
export const DECISION_VERSION = '2.1';
export const DECISION_COMPONENTS = Object.freeze([
  ['paperclip', 'aa-paperclip', 'documentDecisionDecisionScore', '文档抽取与判定', 'Documents', 'AA-Paperclip', .30],
  ['onet', 'evalsafe-onet-aa', 'evalsafeOnetDecisionScore', '职业判断', 'Workplace', 'EvalSafe-O*NET-AA', .15],
  ['tools', 'when2call', 'when2callDecisionScore', '工具调用', 'Tool use', 'When2Call', .10],
  ['knowledge', 'aa-omniscience-decision', 'omniscienceDecisionScore', '知识与幻觉', 'Knowledge', 'AA-Omniscience-Decision', .15],
  ['reasoning', 'hle-multichoice', 'hleDecisionScore', '多选推理', 'Reasoning', 'HLE-MultiChoice', .15],
  ['symmetry', 'aa-symmetry', 'invarianceSymmetry', '表述一致性', 'Consistency', 'AA-Symmetry', .15]
].map(([id, dataset, field, zh, en, name, weight]) => Object.freeze({id, dataset, field, zh, en, name, weight})));

export function decisionScore(parts) {
  let value = 0;
  for (const {id, weight} of DECISION_COMPONENTS) {
    const score = parts?.[id]?.score;
    if (!Number.isFinite(score) || score < 0 || score > 100) return null;
    value += score * weight;
  }
  return value;
}

export function decisionTask(row, task = '') {
  if (!task) return row;
  const part = row.decisions?.[task];
  if (!Number.isFinite(part?.score) || !Number.isFinite(part?.cost) || part.cost <= 0) return null;
  return {...row, intelligenceIndex: part.score, cost: part.cost, timeSec: part.timeSec, decisionTask: task};
}

export const DECISION_LENSES = [
  {id:'', zh:'任务 · 决策总分', en:'Task · Decision Index', axisZh:'决策指数', axisEn:'Decision Index', get: row => row._baseIndex},
  ...DECISION_COMPONENTS.map(({id,zh,en,name}) => ({
    id, zh:'任务 · ' + zh, en:'Task · ' + en, axisZh:zh + ' · ' + name, axisEn:name,
    get: row => row.decisions?.[id]?.score
  }))
];
