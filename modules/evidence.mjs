import {scenarioMetrics} from './workload.mjs?v=20261228-02';
import {rankScores} from './benchmarks.mjs?v=20261228-02';

export function arenaPercentiles(board) {
  const rows = board?.rows || [];
  const peers = rows.map((r, id) => ({id, score: r.score}));
  const stats = rankScores(peers, r => r.score);
  const byId = new Map();
  rows.forEach((r, index) => {
    if (!r.modelId || !stats.has(index)) return;
    byId.set(r.modelId, {
      percentile: Number(stats.get(index).percentile.toFixed(2)),
      rank: r.rank, count: rows.length, rawName: r.rawName, score: r.score, interval: r.interval,
      sessions: r.sessions, votes: r.votes ?? r.battles, matchKind: r.matchKind
    });
  });
  return byId;
}

// Attach only the evidence associated with this specific observation. In
// particular, do not fill untested lower efforts with a higher effort's results.
export function joinEvidence(snap) {
  const human = new Map((snap.humanArenaModels || []).map(r => [r.id, r]));
  const external = REFERENCE_BOARDS.filter(b=>b.id!=='aaGdpval').map(({id})=>[id,arenaPercentiles(snap.orgLeaderboards?.[id])]);
  const gdp = rankScores(snap.models, row=>row.expertElo?.gdpval);
  snap.models = snap.models.map(m => {
    const record = human.get(m.id);
    return {
      ...m,
      ...Object.fromEntries(external.filter(([,board])=>board.has(m.id)).map(([id,board])=>[id,board.get(m.id)])),
      ...(gdp.has(m.id) ? {aaGdpval:{...gdp.get(m.id),count:gdp.size,rawName:m.name,score:m.expertElo.gdpval,matchKind:'direct'}} : {}),
      ...(record ? {humanScores: record.humanScores, arenaRaw: record.arenaRaw} : {})
    };
  });
  const metrics = scenarioMetrics(snap.models);
  for (const m of snap.models) m.scenarioMetrics = metrics.get(m.id);
  const base = new Map(snap.models.map(m => [m.id, m]));
  for (const key of ['frontierModels', 'humanArenaModels']) {
    if (!Array.isArray(snap[key])) continue;
    snap[key] = snap[key].map(r => ({...base.get(r.id), ...r}));
  }
  return snap;
}

export const EXTRA_ARENA_BOARDS = [
  {
    id: 'arenaAgent', orgZh: 'Arena.ai', orgEn: 'Arena.ai',
    titleZh: '真实任务会话', titleEn: 'Agent Arena Index',
    pillZh: 'Agent Arena', pillEn: 'Agent Arena', shortTag: 'Agent',
    tagZh: '真实会话', tagEn: 'Sessions',
    briefZh: '用户在实际工作中使用模型的表现，含会话数与分数区间。',
    briefEn: 'Performance in user sessions, with sample counts and score intervals.',
    whatZh: '随机分配模型完成实际工作，根据任务结果、指令调整与工具使用等信号计分。',
    whatEn: 'Randomized sessions measure task outcomes, steering and tool use.',
    strengthZh: '能检验多轮执行和接受用户纠正的能力。表中保留原分，散点图使用整榜百分位。',
    strengthEn: 'Captures multi-turn execution. The table shows native scores and the chart shows percentiles.',
    caveatZh: '受用户任务分布和工具环境影响。分数区间重叠时，细小名次差不宜过度解读。横轴是 AA 任务均价。',
    caveatEn: 'Workload and tool mix matter. Treat overlapping intervals cautiously. Prices refer to AA tasks.',
    scoreLabelZh: '会话指数', scoreLabelEn: 'Agent Index',
    scoreDecimals: 1, scatterTarget: {tab: 'models', yLens: 'arenaAgent'}
  },
  {
    id: 'arenaDoc', orgZh: 'Arena.ai', orgEn: 'Arena.ai',
    titleZh: '文档偏好', titleEn: 'Document preference',
    pillZh: 'Arena 文档', pillEn: 'Arena Docs', shortTag: 'Docs',
    tagZh: '风格控制', tagEn: 'Style control',
    briefZh: '对同一文档请求的回答进行盲选，降低篇幅和排版偏差。',
    briefEn: 'Blind preference for answers to document prompts with style controls.',
    whatZh: 'Arena Document 风格控制榜，保留原始评分、样本数与来源区间。',
    whatEn: 'Document Arena with style controls. Native ratings, vote counts and source intervals.',
    strengthZh: '把文档处理偏好与普通聊天偏好区分开。散点图使用整榜百分位。',
    strengthEn: 'Separates document handling from general chat. The chart uses full-board percentiles.',
    caveatZh: '覆盖有限。用户偏好不能直接代表事实准确率或专业审查结果。',
    caveatEn: 'Coverage is limited. Preference does not establish factual accuracy.',
    scoreLabelZh: '文档评分', scoreLabelEn: 'Rating',
    scoreDecimals: 1, scatterTarget: {tab: 'models', yLens: 'arenaDoc'}
  }
];

const REFERENCE_BOARDS = [
  ...EXTRA_ARENA_BOARDS,
  ...[['arenaChat','Arena 聊天','Arena Chat'],['arenaWebdev','Arena 网页','Arena WebDev'],
    ['designArena','Design 网站','Design Website'],['aaGdpval','GDPval-AA','GDPval-AA']]
    .map(([id,pillZh,pillEn])=>({id,pillZh,pillEn}))
];

export const isReferenceLens = key => REFERENCE_BOARDS.some(board=>board.id===key);
export const EVIDENCE_LENSES = REFERENCE_BOARDS.map(board => ({
  id: board.id,
  zh: '纵轴：' + board.pillZh + ' 百分位', en: 'Y: ' + board.pillEn + ' percentile',
  axisZh: board.pillZh + (board.id==='aaGdpval' ? ' · 有价样本百分位' : ' · 全榜百分位'),
  axisEn: board.pillEn + (board.id==='aaGdpval' ? ' · priced percentile' : ' · percentile'),
  get: row => row[board.id]?.percentile ?? null
}));

const visual = key => !['webdev','chat','doc'].includes(key);
export function preferenceMatch(row, lens = '', scenario = null) {
  const familyKeys = row.arenaRaw?.familyMatches;
  if (!Array.isArray(familyKeys)) return null;
  let relevant;
  if (scenario) {
    if (!(scenario.vibe || scenario.visual)) return null;
    relevant = key => (scenario.vibe && key === 'chat') || (scenario.visual && visual(key));
  } else if (lens === 'chatVibe') relevant = key => key === 'chat';
  else if (lens === 'webdev') relevant = key => key === 'webdev';
  else if (lens === 'pureVisual') relevant = visual;
  else if (lens === 'creativeCraft') relevant = key => key === 'gamedev' || key === 'svg';
  else if (!lens) relevant = key => key !== 'doc';
  else return null;
  return familyKeys.some(relevant) ? 'family' : 'direct';
}

export function axisEvidence(row, key, tab = 'models', scenario = null) {
  if (scenario || tab === 'human-arena') {
    const matchKind = preferenceMatch(row, key, scenario);
    return matchKind ? {matchKind, composite:true} : null;
  }
  if (key === 'livebench' || key === 'lbLongAgentic') return row.livebench;
  return isReferenceLens(key) ? row[key] : null;
}
