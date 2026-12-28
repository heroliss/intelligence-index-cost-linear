import {sortRows, validRows} from '../chart-math.mjs?v=20261228-02';
import {rankScores} from './benchmarks.mjs?v=20261228-02';
import {EXTRA_ARENA_BOARDS} from './evidence.mjs?v=20261228-02';

function normalizeOrgSpotKey(raw) {
  return String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function orgRowSpotKey(row) {
  return row.modelId || row.disambiguatedKey || (row.familySlug ? `fam:${row.familySlug}` : `raw:${normalizeOrgSpotKey(row.rawName || row.name)}`);
}

export function indexBoards(snap) {
  const orgCreatorColors = new Map();
  const orgRankIndex = new Map();
  const baseModels = validRows(snap.models);
  const baseById = new Map();
  for (const m of baseModels) {
    baseById.set(m.id, m);
    const cname = m.creator?.name;
    if (cname && m.creator?.color && !orgCreatorColors.has(cname.toLowerCase())) {
      orgCreatorColors.set(cname.toLowerCase(), m.creator.color);
    }
  }

  const snapDate = typeof snap.updatedAt === 'string' ? snap.updatedAt.slice(0, 10) : '';
  const aaSorted = sortRows(baseModels, 'intelligenceIndex', 'desc');
  const familyRepBySlug = new Map();
  for (const m of aaSorted) {
    if (m.family?.slug && !familyRepBySlug.has(m.family.slug)) familyRepBySlug.set(m.family.slug, m);
  }
  const cyberByFam = new Map();
  for (const c of sortRows(validRows(snap.cyberModels || []), 'intelligenceIndex', 'desc')) {
    const cf = c.family?.slug || c.slug;
    if (cf && !cyberByFam.has(cf)) cyberByFam.set(cf, c);
  }
  const normExtFamilySlug = raw => String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-(max|xhigh|high|medium|low|minimal|thinking|non-reasoning)$/, '');

  const peerRanks = rankScores(aaSorted);
  const aaRows = aaSorted.map(m => ({
    rank: peerRanks.get(m.id).rank,
    modelId: m.id,
    familySlug: m.family?.slug || null,
    rawName: m.name,
    name: m.name,
    shortName: m.shortName || m.name,
    creator: m.creator?.name || 'Other',
    creatorColor: m.creator?.color || null,
    isOpenWeights: !!m.isOpenWeights,
    score: m.intelligenceIndex,
    cost: m.cost,
    timeSec: m.timeSec,
    subscores: m.subscores || null,
    livebench: m.livebench || null
  }));

  const enrichExternalRows = (rawRows = []) => {
    const idCount = new Map();
    for (const r of rawRows) {
      if (r.modelId) idCount.set(r.modelId, (idCount.get(r.modelId) || 0) + 1);
    }
    return rawRows.map((r, i) => {
      const base = r.modelId ? baseById.get(r.modelId) : null;
      const candFam = !base ? normExtFamilySlug(r.rawName || r.name) : null;
      const sib = !base && candFam ? (familyRepBySlug.get(candFam) || null) : null;
      const cyb = !base && candFam ? (cyberByFam.get(candFam) || null) : null;
      const approxFam = (sib || cyb) ? candFam : null;
      const dupId = !!(r.modelId && (idCount.get(r.modelId) || 0) > 1);
      const creatorName = r.creator || base?.creator?.name || sib?.creator?.name || cyb?.creator?.name || 'Other';
      return {
        ...r,
        rank: r.rank ?? (i + 1),
        modelId: r.modelId || null,
        familySlug: base?.family?.slug || approxFam,
        siblingId: sib?.id || null,
        siblingName: sib ? (sib.shortName || sib.name) : null,
        cyberId: cyb?.id || null,
        cyberName: cyb ? (cyb.shortName || cyb.name) : null,
        rawName: r.rawName || r.name || '',
        name: base?.name || r.name || r.rawName || '',
        shortName: base?.shortName || r.name || r.rawName || '',
        dupId,
        creator: creatorName,
        creatorColor: base?.creator?.color || sib?.creator?.color || cyb?.creator?.color || null,
        isOpenWeights: base ? !!base.isOpenWeights : null,
        cost: base?.cost ?? null,
        aaIndex: base?.intelligenceIndex ?? null
      };
    });
  };

  const ext = snap.orgLeaderboards || {};
  const boards = [
    {
      id: 'aa',
      orgZh: 'Artificial Analysis',
      orgEn: 'Artificial Analysis',
      titleZh: `综合智能 v${snap.modelIndexVersion}`,
      titleEn: `Intelligence v${snap.modelIndexVersion}`,
      pillZh: 'AA 综合',
      pillEn: 'AA Index',
      shortTag: 'AA',
      tagZh: '自动化综合',
      tagEn: 'Automated',
      briefZh: '官方综合分与同一套任务的平均成本、耗时。',
      briefEn: 'Overall index with cost and duration for the same tasks.',
      whatZh: '综合知识工作、编程、科学和通识任务。此处按有可比价格的记录排名。',
      whatEn: 'Knowledge work, coding, science and general tasks. Ranks are among priced rows.',
      strengthZh: '分数与 API 任务均价、耗时使用统一口径。',
      strengthEn: 'Score, average API cost and task duration use the same suite.',
      caveatZh: '受测评版本和任务构成影响。缺价的官方成绩单独列出。',
      caveatEn: 'Results depend on suite version. Unpriced scores are listed separately.',
      scoreLabelZh: '智能分',
      scoreLabelEn: 'Score',
      scoreDecimals: 1,
      sourceUrl: 'https://artificialanalysis.ai/models',
      date: snapDate, isSnapshotDate: true,
      scatterTarget: {tab: 'models', yLens: ''},
      rows: aaRows
    }
  ];

  if (ext.livebench?.rows?.length) {
    boards.push({
      id: 'livebench',
      orgZh: 'LiveBench 2.0',
      orgEn: 'LiveBench 2.0',
      titleZh: '长程任务',
      titleEn: 'Long tasks',
      pillZh: 'LiveBench 2.0',
      pillEn: 'LiveBench 2.0',
      shortTag: 'LB2',
      tagZh: '按批次更新',
      tagEn: 'Live Evals',
      briefZh: '按发布批次更新，长程任务权重最高。',
      briefEn: 'Updated by release, with extra weight on long tasks.',
      whatZh: '按来源权重合成七项测评。长程智能体 ×2，编程和设计各 ×1.5。',
      whatEn: 'Seven suites. Long Agentic counts twice, Coding and Design each count 1.5 times.',
      strengthZh: '可结合分项和实测成本观察复杂任务的执行表现。',
      strengthEn: 'Individual suites and measured costs reveal trade-offs on longer tasks.',
      caveatZh: '模型覆盖较少，长程任务的表现对总分影响较大。',
      caveatEn: 'A smaller catalog where long tasks have more influence on the overall score.',
      scoreLabelZh: '加权分',
      scoreLabelEn: 'Overall',
      scoreDecimals: 2,
      sourceUrl: ext.livebench.sourceUrl || 'https://livebench.ai/',
      date: ext.livebench.date || '',
      scatterTarget: {tab: 'models', yLens: 'livebench'},
      rows: enrichExternalRows(ext.livebench.rows)
    });
  }

  for (const board of EXTRA_ARENA_BOARDS) {
    const source = ext[board.id];
    if (!source?.rows?.length) continue;
    boards.push({...board, date: source.date, sourceUrl: source.sourceUrl, rows: enrichExternalRows(source.rows)});
  }

  if (ext.arenaChat?.rows?.length) {
    boards.push({
      id: 'arenaChat',
      orgZh: 'Arena.ai (LMArena)',
      orgEn: 'Arena.ai (LMArena)',
      titleZh: '聊天偏好榜',
      titleEn: 'Style-Ctrl Text Arena',
      pillZh: 'Arena.ai 聊天',
      pillEn: 'Arena.ai Text',
      shortTag: 'Chat',
      tagZh: '聊天偏好',
      tagEn: 'Chat preference',
      briefZh: '用户在匿名对话中更喜欢哪条回复。',
      briefEn: 'Which reply users prefer in a blind chat comparison.',
      whatZh: 'Arena.ai 采用风格控制，降低回复长度和格式对投票的影响。',
      whatEn: 'Arena.ai adjusts for features such as reply length and formatting.',
      strengthZh: '适合观察不同表达方式的接受度，可同时查看投票数。',
      strengthEn: 'Compare how people respond to different styles alongside vote counts.',
      caveatZh: '偏好不等于事实准确率。票数少或区间重叠时，名次可能变化。',
      caveatEn: 'Preference does not measure factual accuracy. Low vote counts and overlapping intervals make ranks less stable.',
      scoreLabelZh: 'Chat Elo',
      scoreLabelEn: 'Chat Elo',
      scoreDecimals: 1,
      sourceUrl: ext.arenaChat.sourceUrl || 'https://arena.ai/leaderboard',
      date: ext.arenaChat.date || '',
      scatterTarget: {tab: 'models', yLens: 'arenaChat'},
      rows: enrichExternalRows(ext.arenaChat.rows)
    });
  }

  if (ext.arenaWebdev?.rows?.length) {
    boards.push({
      id: 'arenaWebdev',
      orgZh: 'Arena.ai (LMArena)',
      orgEn: 'Arena.ai (LMArena)',
      titleZh: 'WebDev 前端盲测榜',
      titleEn: 'WebDev Blind Arena',
      pillZh: 'Arena.ai WebDev',
      pillEn: 'Arena.ai WebDev',
      shortTag: 'WebDev',
      tagZh: '网页偏好',
      tagEn: 'Web preference',
      briefZh: '用户在两份网页作品之间的选择。',
      briefEn: 'User preference between pairs of generated web apps.',
      whatZh: '用户查看生成的网页并投票，结果综合了页面呈现和交互体验。',
      whatEn: 'Users inspect generated pages and vote based on the overall experience.',
      strengthZh: '适合挑选做交互原型和页面设计的模型。',
      strengthEn: 'Useful for shortlisting models for prototypes and web pages.',
      caveatZh: '维护多文件项目还需要参考仓库和终端任务。',
      caveatEn: 'For maintenance across files, also check repository and terminal tasks.',
      scoreLabelZh: 'WebDev Elo',
      scoreLabelEn: 'WebDev Elo',
      scoreDecimals: 1,
      sourceUrl: ext.arenaWebdev.sourceUrl || 'https://arena.ai/leaderboard',
      date: ext.arenaWebdev.date || '',
      scatterTarget: {tab: 'models', yLens: 'arenaWebdev'},
      rows: enrichExternalRows(ext.arenaWebdev.rows)
    });
  }

  if (ext.designArena?.rows?.length) {
    boards.push({
      id: 'designArena',
      orgZh: 'Design Arena',
      orgEn: 'Design Arena',
      titleZh: '网页与视觉审美盲测',
      titleEn: 'Website & Visual Taste',
      pillZh: 'Design Arena',
      pillEn: 'Design Arena',
      shortTag: 'Design',
      tagZh: '网站设计',
      tagEn: 'Web design',
      briefZh: '以网站设计的对比结果为主，分项来自各自独立的榜单。',
      briefEn: 'Ranked by website design. Other categories have separate leaderboards.',
      whatZh: '主榜按 Website 的 Elo 排名。另有 UI 组件、数据图表、游戏和 SVG 四项成绩。',
      whatEn: 'Website Elo sets the order. UI Component, Data Visualization, Game and SVG scores are separate.',
      strengthZh: '可分别看整页设计和控件、图表等细节。',
      strengthEn: 'Compare full-page design with individual elements such as controls and charts.',
      caveatZh: '分项参评模型不同。原始 Elo 只适合在同一项内比较。',
      caveatEn: 'Each category has its own entries. Compare raw Elo only within one category.',
      scoreLabelZh: 'Website Elo',
      scoreLabelEn: 'Web Elo',
      scoreDecimals: 0,
      sourceUrl: ext.designArena.sourceUrl || 'https://intelligence.ai/leaderboard/code/website',
      date: ext.designArena.date || '',
      scatterTarget: {tab: 'models', yLens: 'designArena'},
      rows: enrichExternalRows(ext.designArena.rows)
    });
  }

  const gdpModels = baseModels
    .filter(m => m.expertElo?.gdpval != null)
    .sort((a, b) => b.expertElo.gdpval - a.expertElo.gdpval);
  if (gdpModels.length) {
    const gdpRanks = rankScores(gdpModels, m => m.expertElo.gdpval);
    boards.push({
      id: 'aaGdpval',
      orgZh: 'Artificial Analysis',
      orgEn: 'Artificial Analysis',
      titleZh: 'GDPval-AA 办公交付',
      titleEn: 'GDPval-AA Deliverables',
      pillZh: 'AA GDPval',
      pillEn: 'AA GDPval',
      shortTag: 'GDPval',
      tagZh: '匿名成对评审',
      tagEn: 'Paired judging',
      briefZh: '对比模型在 44 个职业场景中制作的工作成果。',
      briefEn: 'Compare work products across 44 occupations.',
      whatZh: '行业专家设计任务。评审模型在隐去作者的两份交付物中选择更好的一份，汇总为 Elo。',
      whatEn: 'Domain experts design the tasks. Model judges compare anonymous pairs of deliverables to produce Elo ratings.',
      strengthZh: '适合对照文档、表格和报告等成品质量。',
      strengthEn: 'Useful for comparing finished documents, spreadsheets and reports.',
      caveatZh: '只展示在本站有 AA 任务价格的配置。Briefcase 使用独立标尺，单独列出。',
      caveatEn: 'Only configurations with AA task prices are ranked here. Briefcase uses a separate scale.',
      scoreLabelZh: 'GDPval Elo',
      scoreLabelEn: 'GDPval Elo',
      scoreDecimals: 0,
      sourceUrl: 'https://artificialanalysis.ai/evaluations/gdpval-aa',
      date: snapDate, isSnapshotDate: true,
      scatterTarget: {tab: 'models', yLens: 'aaGdpval'},
      rows: gdpModels.map(m => ({
        rank: gdpRanks.get(m.id).rank,
        modelId: m.id,
        familySlug: m.family?.slug || null,
        rawName: m.name,
        name: m.name,
        shortName: m.shortName || m.name,
        creator: m.creator?.name || 'Other',
        creatorColor: m.creator?.color || null,
        isOpenWeights: !!m.isOpenWeights,
        score: m.expertElo.gdpval,
        briefcaseElo: m.expertElo.briefcase ?? null,
        domainScores: m.domainScores || null,
        cost: m.cost,
        aaIndex: m.intelligenceIndex
      }))
    });
  }

  const orgBoards = boards;

  // Index best rank per modelId, spotKey, and familySlug for O(1) lookup & spotlighting
  const orgSpotRowMap = new Map();
  const orgExactBoardMap = new Map();
  const familyBest = new Map();
  for (const board of orgBoards) {
    // A few sources publish multiple entries with the same display name.
    // A name alone cannot tell us which checkpoint or run was measured.
    const counts = new Map();
    for (const row of board.rows) {
      const key = normalizeOrgSpotKey(row.rawName);
      counts.set(key,(counts.get(key) || 0) + 1);
    }
    for (const [index,row] of board.rows.entries()) {
      if (!row.modelId && counts.get(normalizeOrgSpotKey(row.rawName)) > 1) {
        row.disambiguatedKey = 'raw:' + board.id + ':' + index + ':' + normalizeOrgSpotKey(row.rawName);
      }
      const sk = orgRowSpotKey(row);
      if (!orgSpotRowMap.has(sk)) orgSpotRowMap.set(sk, row);
      const ebKey = `${sk}|${board.id}`;
      if (!orgExactBoardMap.has(ebKey)) {
        orgExactBoardMap.set(ebKey, {rank: row.rank, total: board.rows.length, score: row.score, rawName: row.rawName, exact: row.matchKind !== 'family' && !(!row.modelId && row.familySlug)});
      }
      if (row.modelId) {
        let rec = orgRankIndex.get(row.modelId);
        if (!rec) {
          rec = {name: row.name, shortName: row.shortName, creator: row.creator, creatorColor: row.creatorColor, cost: row.cost, familySlug: row.familySlug, ranks: {}};
          orgRankIndex.set(row.modelId, rec);
        }
        if (!rec.ranks[board.id]) {
          rec.ranks[board.id] = {rank: row.rank, total: board.rows.length, score: row.score, rawName: row.rawName, exact: row.matchKind !== 'family'};
        }
      }
      if (row.familySlug) {
        let frec = familyBest.get(row.familySlug);
        if (!frec) {
          frec = {};
          familyBest.set(row.familySlug, frec);
        }
        if (!frec[board.id]) {
          frec[board.id] = {rank: row.rank, total: board.rows.length, score: row.score, rawName: row.rawName, modelId: row.modelId, exact: false};
        }
      }
    }
  }
  // Attach family-level fallback rank when exact effort variant wasn't evaluated by an org
  for (const [, rec] of orgRankIndex) {
    if (!rec.familySlug) continue;
    const frec = familyBest.get(rec.familySlug);
    if (!frec) continue;
    for (const board of orgBoards) {
      if (!rec.ranks[board.id] && frec[board.id]) {
        rec.ranks[board.id] = {...frec[board.id], exact: false};
      }
    }
  }
  return {orgBoards,orgRankIndex,orgFamilyIndex:familyBest,orgCreatorColors,orgSpotRowMap,orgExactBoardMap};
}
