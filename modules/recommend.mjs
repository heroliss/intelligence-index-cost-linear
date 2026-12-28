import {paretoFrontier} from '../chart-math.mjs?v=20261228-02';
import {available, validCap, POINT_GAP} from './decision.mjs?v=20261228-02';
import {rankScores} from './benchmarks.mjs?v=20261228-02';
import {arenaPercentiles, preferenceMatch} from './evidence.mjs?v=20261228-02';
import {MEDIA_TASKS, projectMedia} from './media.mjs?v=20261228-02';
import {TASK_LENSES, rankByScore, nearestAffordable} from './task-scores.mjs?v=20261228-02';

const text = (zh, en) => ({zh, en});
const units = {
  image: ['张', 'image'], video: ['5 秒', '5 sec'], tts: ['千字符', '1k chars'],
  decisions: ['千次', '1k tasks'], agent: ['任务', 'agent task'], model: ['任务', 'AA task']
};
const task = (id, zh, en, tab, yLens, descZh, descEn, mediaTrack = null) => {
  const unit = mediaTrack || (tab === 'decisions' ? 'decisions' : tab === 'coding-agents' ? 'agent' : 'model');
  const [unitZh, unitEn] = units[unit];
  return Object.freeze({id, zh, en, tab, yLens, descZh, descEn, mediaTrack, unitZh, unitEn, unit});
};

export const RECOMMEND_USE_CASES = Object.freeze([
  task('general', '通用能力', 'General', 'models', '',
    'AA 综合智能指数与基准任务平均成本。', 'AA Intelligence Index and mean benchmark cost per task.'),
  task('hard', '高难任务', 'Hard tasks', 'frontier', '',
    '文档、工程、科学与推理各占 25%，六个子项须全部有成绩。', 'Documents, engineering, science and reasoning each count 25%. All six tests are required.'),
  task('agent', '多轮智能体', 'Agent sessions', 'models', 'arenaAgent',
    'Agent Arena 实际会话全榜百分位。价格为 AA 基准任务均价，实际会话开销会变化。', 'Full-board percentile on Agent Arena. AA task prices are a proxy for session costs.'),
  task('decisions', '批量决策与抽取', 'Decisions and extraction', 'decisions', '',
    'AA Decision Index 评估判定、置信度和一致性，按每千次任务计费。', 'AA Decision Index covers choices, calibration and consistency. Prices are per 1,000 tasks.'),
  task('coding-agent', '编程智能体', 'Coding agents', 'coding-agents', '',
    'AA 编程智能体指数和完整任务成本，按客户端与底层模型的具体组合计算。', 'AA Coding Agent Index and task cost for a specific client and model combination.'),
  task('coding-api', '编程 API', 'Coding API', 'frontier', 'codingPair',
    'FrontierCode-AA 2.0 和 Terminal-Bench 4.1 各占 50%。价格沿用 AA 综合任务均价。', 'Equal weights for FrontierCode-AA 2.0 and Terminal-Bench 4.1. Prices use the AA task average.'),
  task('research', '资料分析', 'Research', 'frontier', 'researchMix',
    'GDP.pdf 占 40%，HLE-Diamond 和 Terminal-Bench-Science 各占 30%。价格沿用 AA 综合任务均价。', '40% GDP.pdf, 30% HLE-Diamond and 30% Terminal-Bench-Science. Prices use the AA task average.'),
  task('documents', '文档问答', 'Documents', 'models', 'arenaDoc',
    'Arena 文档风格控制榜百分位。偏好不能保证答案准确，价格为 AA 任务均价。', 'Style-controlled Document Arena percentile. Preference does not guarantee correctness. Prices use the AA average.'),
  task('writing', '日常对话', 'Chat', 'human-arena', 'chatVibe',
    'Arena 风格控制聊天榜百分位，按样本量向中位数收缩。价格为 AA 任务均价。', 'Style-controlled chat preference, adjusted for vote count. Prices use the AA task average.'),
  task('webdev', '网页开发', 'Web development', 'human-arena', 'webdev',
    'Arena WebDev 盲选偏好，按样本量校正。价格为 AA 任务均价。', 'WebDev Arena preferences adjusted for sample size. Prices use the AA task average.'),
  task('design', '视觉设计', 'Design', 'human-arena', 'pureVisual',
    'Design Arena 的网站、组件、图表、游戏和 SVG 五项偏好。主要考察网页，价格为 AA 任务均价。', 'Design Arena preferences across websites, UI, charts, games and SVG. Websites have the most weight. Prices use AA averages.'),
  ...MEDIA_TASKS.map(({kind, id, zh, en}) => task(
    ({t2i: 'image', t2v: 'video'})[id] || id, zh, en, 'media', id,
    'AA ' + zh + '盲测 Elo 百分位。分数和报价均来自该任务，有分无价的模型只计入百分位。',
    'AA ' + en + ' Elo percentile and rates for this task. Unpriced entries count toward the percentile only.', kind
  ))
]);

// Preserve old bookmark / module IDs. These options are explicit point allowances.
// No quota, entitlement or subscription claims follow from an API price.
export const RECOMMEND_BILLING = Object.freeze([
  {id: 'sub', zh: '最高分', en: 'Top score', gap: 0},
  {id: 'api-balanced', zh: '5 分内', en: 'Within 5', gap: POINT_GAP},
  {id: 'api-budget', zh: '10 分内', en: 'Within 10', gap: 10}
].map(Object.freeze));

export const RECOMMEND_LICENSES = Object.freeze([
  {id: 'all', zh: '不限', en: 'Any'},
  {id: 'open', zh: '开放权重', en: 'Open weights'},
  {id: 'closed', zh: '未标开放', en: 'Unlisted as open'}
].map(Object.freeze));
export const RECOMMEND_BUDGETS = RECOMMEND_BILLING;

const poolKey = {decisions:'decisionModels', models: 'models', frontier: 'frontierModels', 'coding-agents': 'codingAgents',
  'human-arena': 'humanArenaModels', media: 'mediaModels'};

export function projectCandidates(snapshot, useCase) {
  const {tab, yLens, mediaTrack} = useCase;
  const rows = snapshot[poolKey[tab]] || [];
  if (mediaTrack) return rows.filter(r => r.mediaKind === mediaTrack).map(r => projectMedia(r, yLens)).filter(Boolean);
  if (!yLens) return rows;
  const lens = TASK_LENSES.find(t => t.id === yLens);
  const arena = tab === 'models' ? arenaPercentiles(snapshot.orgLeaderboards?.[yLens]) : null;
  return rows.flatMap(row => {
    const entry = arena?.get(row.id) ?? row[yLens];
    const score = lens ? lens.get(row) : arena ? entry?.percentile : row.humanScores?.[yLens];
    return Number.isFinite(score)
      ? [{...row, ...(arena ? {[yLens]: entry} : {}), intelligenceIndex: score}] : [];
  });
}

export function familyId(row) {
  return String(row.family?.slug || row.slug || row.id).replace(/-\d{4}$/, '');
}

export function getRowCaveats(snapshot, row, tabKey, {yLens = ''} = {}) {
  if (!row || !snapshot) return [];
  const notes = [];
  const push = (zh, en) => notes.push(text(zh, en));
  if (row.deprecated || row.isUnavailable) push('已停用或不可选', 'Retired or unavailable');
  if (tabKey === 'media') {
    if (row.mediaKind === 'image' && row.mediaScores?.t2i == null) push('未收录文生图报价与成绩', 'No priced text-to-image result');
    if (row.mediaKind === 'video' && row.mediaScores?.t2v == null) push('未收录文生视频报价与成绩', 'No priced text-to-video result');
    if (row.mediaRaw?.ttfaMs >= 1000) push('首包音频 ≥ 1 秒', 'First audio ≥ 1 s');
    return notes;
  }
  const indirect = tabKey === 'human-arena' && preferenceMatch(row,yLens) === 'family';
  if (indirect || row[yLens]?.matchKind === 'family') {
    push('按系列匹配，推理档位或版本未核实', 'Family match · effort or version uncertain');
  }
  if (tabKey === 'human-arena' && !yLens && row.arenaRaw?.coverage < 1) {
    push('缺失的偏好方向按 50 分计', 'Some preferences filled at midpoint');
  }
  if (yLens === 'pureVisual' && row.arenaRaw?.designCoverage < 1) {
    push('设计子项覆盖不全', 'Partial design coverage');
  }
  if (row.subscores?.hallucination >= 45) {
    const pct = Math.round(row.subscores.hallucination) + '%';
    push('Omniscience 条件幻觉率 ' + pct, 'Omniscience hallucination ' + pct);
  }
  if (row.timeSec >= 1800) {
    const minutes = Math.round(row.timeSec / 60);
    push('基准用时约 ' + minutes + ' 分钟', '~' + minutes + ' min per benchmark task');
  }
  if (tabKey === 'coding-agents' && row.costPercentiles?.p95 > row.cost * 2) {
    push('P95 成本超过均价两倍', 'P95 exceeds twice the mean cost');
  }
  if (tabKey === 'cyber' && row.refusalRate >= 35) {
    const rate = Math.round(row.refusalRate) + '%';
    push('拒答率 ' + rate, 'Refusal rate ' + rate);
  }
  return notes;
}

function evidence(row, uc, rank, count) {
  const position = '#' + rank + '/' + count;
  const list = [text('候选 ' + position, 'Eligible ' + position)];
  const add = (zh, en = zh) => list.push(text(zh, en));
  const m = row.mediaStats?.[uc.yLens], session = row[uc.yLens];
  if (m) {
    const value = row.mediaRaw[uc.yLens + 'Elo'];
    add('Elo ' + value + (m.ci != null ? ' ±' + m.ci : ''));
    if (m.range) add('原榜 #' + m.range.join('–'), 'Source #' + m.range.join('–'));
  } else if (uc.id === 'agent' || uc.id === 'documents') {
    add('Arena #' + session.rank + '/' + session.count);
    if (session.sessions > 0) add(session.sessions + ' 次会话', session.sessions + ' sessions');
    if (session.votes > 0) add(session.votes + ' 票', session.votes + ' votes');
  } else if (uc.id === 'writing' || uc.id === 'webdev') {
    const prefix = uc.id === 'writing' ? 'chat' : 'webdev';
    const votes = row.arenaRaw?.[prefix + 'Votes'];
    const elo = row.arenaRaw?.[prefix + 'Elo'];
    if (Number.isFinite(elo)) add('Arena ' + elo);
    if (votes) add(votes + ' 票', votes + ' votes');
  } else if (uc.id === 'design') {
    const n = Object.values(row.designSub || {}).filter(Number.isFinite).length;
    if (n) add('设计 ' + n + '/5 项', n + '/5 design tasks');
  } else if (uc.id === 'decisions') {
    if (row.brier != null) add('Brier ' + row.brier.toFixed(3));
  } else if (uc.id === 'coding-agent') {
    if (Number.isFinite(row.costPercentiles?.p95)) add('P95 $' + row.costPercentiles.p95.toFixed(2));
  } else if (uc.tab === 'frontier') {
    if (uc.id === 'hard') add('6 项实测', '6 measured tasks');
    else if (uc.id === 'coding-api') add('Code ' + row.frontierScores.frontierCode + ' · CLI ' + row.frontierScores.terminal4);
    else add('PDF ' + row.frontierScores.gdpPdf + ' · HLE ' + row.frontierScores.hleDiamond);
  } else {
    if (Number.isFinite(row.livebench?.overall) && row.livebench.matchKind === 'direct') add('LiveBench ' + row.livebench.overall);
    if (Number.isFinite(row.frontierScores?.frontierCode)) add('FrontierCode ' + row.frontierScores.frontierCode);
  }
  return list;
}

function describe(row, slot, primary, top, gap) {
  const amount = n => String(Number(n.toFixed(2)));
  if (slot === 'primary') {
    if (row.id === top.id) return text('候选中得分最高，同分时先选价格较低的一项。', 'Highest eligible score. The lower price breaks a tie.');
    const saved = amount(100 * (1 - row.cost / top.cost)) + '%';
    return text('距最高分不超过 ' + gap + ' 分的最低价，比最高分方案省 ' + saved + '。',
      'Lowest cost within ' + gap + ' points of the top. Saves ' + saved + ' versus the leader.');
  }
  const delta = Math.abs(row.intelligenceIndex - primary.intelligenceIndex);
  if (slot === 'saving') {
    const saved = amount(100 * (1 - row.cost / primary.cost)) + '%';
    return text('比首选节省 ' + saved + '，得分降低 ' + amount(delta) + ' 分。',
      'Saves ' + saved + ' versus the first choice for ' + amount(delta) + ' fewer points.');
  }
  if (slot === 'ceiling') {
    const extra = row.cost - primary.cost;
    const usd = '$' + (extra < 0.001 ? extra.toPrecision(2) : String(Number(extra.toFixed(4))));
    return text('比首选高 ' + amount(delta) + ' 分，每单位多花 ' + usd + '。',
      'Adds ' + amount(delta) + ' points for ' + usd + ' more per unit.');
  }
  return text('其余系列中位于成本前沿且分数最高的方案。', 'Highest frontier score among the remaining families.');
}

const badges = {
  primary: ['首选', 'First choice'], saving: ['更省钱', 'Lower cost'],
  ceiling: ['最高分', 'Highest score'], alternative: ['其他系列', 'Other family']
};

export const supportsFamilyPrices = task => task.tab === 'human-arena' || ['agent','documents'].includes(task.id);

export function candidateMatch(row, task) {
  return task.tab === 'human-arena' ? preferenceMatch(row,task.yLens) : row[task.yLens]?.matchKind;
}

export function recommendModels(snapshot, {useCase = 'general', billing, budget, license = 'all', cap = 0, includeFamily = false} = {}) {
  if (!validCap(cap)) throw new RangeError('Invalid cost limit');
  const uc = RECOMMEND_USE_CASES.find(x => x.id === useCase) || RECOMMEND_USE_CASES[0];
  const mode = billing || ({flagship: 'sub', budget: 'api-budget', balanced: 'api-balanced'})[budget];
  const bill = RECOMMEND_BILLING.find(x => x.id === mode) || RECOMMEND_BILLING.find(x => x.id === 'api-balanced');
  const lic = RECOMMEND_LICENSES.find(x => x.id === license) || RECOMMEND_LICENSES[0];
  const candidates = projectCandidates(snapshot, uc).filter(r => available(r) && Number.isFinite(r.cost) && r.cost > 0
    && Number.isFinite(r.intelligenceIndex) && r.intelligenceIndex >= 0
    && (lic.id === 'all' || (lic.id === 'open') === !!r.isOpenWeights));
  const directOnly = supportsFamilyPrices(uc) && !includeFamily;
  const eligible = directOnly ? candidates.filter(row=>candidateMatch(row,uc) === 'direct') : candidates;
  const familyCount = candidates.filter(row=>candidateMatch(row,uc) === 'family' && (!cap || row.cost <= cap)).length;
  const pool = eligible.filter(r => !cap || r.cost <= cap).sort(rankByScore);
  const picks = [];
  const result = {useCase: uc, billing: bill, budget: bill, license: lic, cap, totalPool: pool.length,
    directOnly, familyCount, minimumCost: eligible.length ? Math.min(...eligible.map(r => r.cost)) : null, picks};
  if (!pool.length) return result;
  const ranks = rankScores(pool);
  const frontier = new Set(paretoFrontier(pool).map(row => row.id));
  const top = pool[0];
  const primary = nearestAffordable(pool, top, bill.gap);
  const taken = new Set([familyId(primary), familyId(top)]);
  const alternativePool = pool.filter(row => frontier.has(row.id) && !taken.has(familyId(row)));
  // The true ceiling is reserved first. A cheaper sibling can never consume its
  // slot. A second setting of the primary family is allowed only for the ceiling.
  const cheaper = alternativePool.filter(r => r.cost < primary.cost);
  const saving = nearestAffordable(cheaper, primary, POINT_GAP) || cheaper[0];
  function add(row, slot) {
    const [badgeZh, badgeEn] = badges[slot];
    const label = uc.mediaTrack || ['agent', 'documents'].includes(uc.id)
      ? text('百分位', 'Percentile') : text('任务得分', 'Task score');
    picks.push({
      row, slot, badgeZh, badgeEn, score: row.intelligenceIndex, scoreLabelZh: label.zh, scoreLabelEn: label.en,
      isFrontier: frontier.has(row.id), rank: ranks.get(row.id).rank,
      proofs: evidence(row, uc, ranks.get(row.id).rank, pool.length),
      caveats: getRowCaveats(snapshot, row, uc.tab, uc),
      reason: describe(row, slot, primary, top, bill.gap)
    });
    taken.add(familyId(row));
  }
  add(primary, 'primary');
  if (saving) add(saving, 'saving');
  const alternative = alternativePool.find(r => !taken.has(familyId(r)));
  if (alternative && (!saving || primary.id === top.id)) add(alternative, 'alternative');
  if (primary.id !== top.id) add(top, 'ceiling');
  return result;
}
