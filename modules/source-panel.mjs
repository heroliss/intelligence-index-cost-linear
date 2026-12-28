import {MEDIA_TASKS} from './media.mjs?v=20261228-02';
import {DECISION_METHOD_URL, DECISION_COMPONENTS} from './decision-index.mjs?v=20261228-02';
import {FRONTIER_SUITES} from './benchmarks.mjs?v=20261228-02';
import {PREFERENCE_WEIGHTS, DESIGN_WEIGHTS, SAMPLE_PRIOR} from './preferences.mjs?v=20261228-02';

const BOARDS = [
  ['livebench', 'LiveBench', 'https://livebench.ai/'],
  ['arenaAgent', 'Agent Arena', 'https://arena.ai/leaderboard/agent'],
  ['arenaChat', 'Arena · Chat', 'https://arena.ai/leaderboard/text'],
  ['arenaWebdev', 'Arena · WebDev', 'https://arena.ai/leaderboard/webdev'],
  ['arenaDoc', 'Arena · Docs', 'https://arena.ai/leaderboard/document'],
  ['designArena', 'Intelligence · Website', 'https://intelligence.ai/leaderboard/code/website']
];

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function link(text, href) {
  const a = el('a', text + ' ↗');
  a.href = href;
  a.rel = 'noopener noreferrer';
  a.target = '_blank';
  return a;
}

export const snapshotAging = d => Date.now() - Date.parse(d?.updatedAt) > 48 * 3600 * 1000;

export function renderSources(dialog, d, lang, offline = false) {
  const t = (zh, en) => lang === 'en' ? en : zh;
  const pct = value => Math.round(1000 * value) / 10 + '%';
  const fragment = document.createDocumentFragment();
  const section = name => fragment.append(el('h3', name));
  const note = text => fragment.append(el('p', text));
  dialog.querySelector('h2').textContent = t('数据与方法', 'Data & methods');
  dialog.querySelector('button').setAttribute('aria-label', t('关闭数据说明', 'Close data notes'));
  const cached = d.sourceHealth?.cached || [];
  const updated = new Date(d.updatedAt).toLocaleString(t('zh-CN','en-US'), {dateStyle: 'medium', timeStyle: 'short'});
  const stamp = el('div', null, 'source-stamp');
  stamp.append(el('strong', t('快照更新于 ', 'Snapshot updated ') + updated),
    link(t('检查记录', 'Refresh log'), 'https://github.com/heroliss/intelligence-index-cost-linear/actions/workflows/update-and-deploy.yml'));
  fragment.append(stamp);
  if (offline) fragment.append(el('p', t('网络请求失败，当前使用本机保存的快照。', 'The live request failed. This is a locally saved copy.'), 'source-warning'));
  if (snapshotAging(d)) fragment.append(el('p',t('这份快照超过 48 小时未变化。可查看检查记录，确认最近一次任务的状态。','No snapshot change in 48 hours. Check the refresh log for the latest run status.'),'source-warning'));
  if (cached.length) {
    const labels = cached.map(key=>{
      const date = d.sourceHealth.retainedAt?.[key];
      return key + (date ? ' (' + new Date(date).toLocaleString(t('zh-CN','en-US')) + ')' : '');
    });
    fragment.append(el('p', t('本次未完整刷新，括号内为沿用的快照时间。', 'Partial refresh. Retained snapshot times are in parentheses. ') + labels.join(', '), 'source-warning'));
  }
  note(t('计划每 2 小时检查一次。内容发生变化才会发布新快照。日期为各机构的榜单发布日期，无公开日期时标为「未标明」。',
    'Checks are scheduled every two hours. Only changes produce a new snapshot. Dates below are source publication dates when available.'));

  section(t('覆盖与价格匹配', 'Coverage and pricing'));
  const table = el('table');
  const head = table.createTHead().insertRow();
  for (const value of [t('原始来源','Source'), t('日期 / 版本','Date / version'), t('记录','Rows'), t('配价','Priced'), t('系列参考','Family')]) {
    const cell = el('th', value);
    cell.scope = 'col';
    head.append(cell);
  }
  const tbody = table.createTBody();
  function row(name, url, version, total, matched, family) {
    const tr = tbody.insertRow();
    const th = el('th');
    th.scope = 'row';
    th.append(link(name, url), el('span', version, 'source-version'));
    tr.append(th);
    for (const v of [version, total, matched, family]) tr.append(el('td', v));
  }
  const none = t('未标明', 'Not listed');
  row('AA Intelligence', 'https://artificialanalysis.ai/methodology/intelligence-benchmarking', 'v' + d.modelIndexVersion,
    d.modelCount + d.unpricedModels.length, d.modelCount, '—');
  row(t('AA · Token 单价','AA · Token rates'), 'https://artificialanalysis.ai/leaderboards/models', none, d.modelCount, d.tokenPriceCount, '—');
  row('AA Coding Agent', 'https://artificialanalysis.ai/methodology/coding-agents-benchmarking', 'v' + d.codingAgentIndexVersion,
    d.codingAgentCount + d.codingAgentExcludedCount, d.codingAgentCount, '—');
  row('AA Decision', DECISION_METHOD_URL, 'v' + d.decisionVersion, d.decisionCount + d.decisionUnpriced.length, d.decisionCount, '—');
  row('AA Cyber', 'https://artificialanalysis.ai/cyber', none, d.cyberModelCount, d.cyberModelCount, '—');
  for (const task of MEDIA_TASKS) {
    const priced = d.mediaModels.filter(m => Number.isFinite(m.mediaCosts?.[task.id]) && Number.isFinite(m.mediaScores?.[task.id]));
    const stats = priced[0]?.mediaStats[task.id];
    row('AA · ' + t(task.zh, task.en), 'https://artificialanalysis.ai' + task.path, stats?.version || none,
      stats?.count ?? '—', priced.length, '—');
  }
  for (const [key, name, href] of BOARDS) {
    const board = d.orgLeaderboards[key];
    if (!board) continue;
    const family = board.rows.filter(r => r.modelId && r.matchKind === 'family').length;
    row(name, href, board.date || t('未标明','Not listed'), board.totalCount, board.matchedCount - family, family);
  }
  const wrapper = el('div', null, 'sources-table');
  wrapper.append(table);
  fragment.append(wrapper);
  note(t('AA 各行显示评测或估价样本数，以及可直接配价的数量。外部榜单按公开名称和推理档位匹配。系列参考用于未说明档位等情况，不能认定为同一配置。未匹配的模型保留在原榜，不进入价格对比。外部分数搭配 AA 任务均价，不能推算一次真实对话的账单。',
    'AA rows show the evaluated or eligible population and priced count. External matches use published names and effort levels. Family matches are approximate, for example when effort is unspecified. Unmatched entries stay on their source board. AA task costs are proxies, not bills for user sessions.'));
  const unpriced = (title, list, info) => {
    if (!list.length) return;
    const extra = el('details');
    extra.append(el('summary', title + ' (' + list.length + ')'));
    const items = el('ul');
    for (const item of list) items.append(el('li', info(item)));
    extra.append(items);
    fragment.append(extra);
  };
  unpriced(t('综合榜有成绩但无有效价格', 'Intelligence scores without prices'), d.unpricedModels, r => r.name + ' · ' + r.intelligenceIndex.toFixed(2));
  unpriced(t('决策榜有成绩但无有效价格', 'Decision scores without prices'), d.decisionUnpriced, r => r.name + ' · ' + r.score.toFixed(2));
  unpriced(t('暂不能按 Token 估算', 'No token estimate'), d.models.filter(m=>!m.tokenRates), r => r.name);
  unpriced(t('有历史成绩但已不可用', 'Scored but unavailable'), d.codingAgents.filter(a=>a.isUnavailable), r=>r.name);

  section(t('怎样读分数', 'Reading the scores'));
  const explain = (heading, description) => {
    const p = el('p');
    p.append(el('strong', heading + '　'), document.createTextNode(description));
    fragment.append(p);
  };
  explain(t('综合智能', 'General intelligence'),
    t('使用 Artificial Analysis 的 Intelligence Index，保留评测版本。换版会改变任务和价格口径，跨版本不计算涨跌。',
      'Artificial Analysis Intelligence Index with its release version. We reset changes when the task mix or benchmark version changes.'));
  explain(t('前沿能力', 'Hard tasks') + ' · v' + d.frontierVersion,
    t('本站将六项测评合成四个等权方向。只纳入六项都有成绩的模型。', 'Our six tests form four equal-weight areas. Complete results are required.'));
  const grid = el('ul', null, 'suite-list');
  for (const suite of FRONTIER_SUITES) {
    const item = el('li');
    item.append(el('span', suite.name), el('b', pct(suite.weight)));
    grid.append(item);
  }
  fragment.append(grid);
  const [chat, web, visual] = Object.values(PREFERENCE_WEIGHTS).map(pct);
  const mix = Object.values(DESIGN_WEIGHTS).map(pct).join(' / ');
  explain(t('人类偏好', 'Human preference') + ' · v' + d.preferenceVersion,
    t('本站按聊天 ' + chat + '、网页开发 ' + web + '、视觉设计 ' + visual + ' 合成。设计分按整站、组件、图表、游戏和 SVG 分别加权 ' + mix + '，仅对实测项重新分配权重。',
      'Our mix is chat ' + chat + ', WebDev ' + web + ' and design ' + visual + '. Design weights for websites, components, charts, games and SVG are ' + mix + ', normalized across available categories.'));
  note(t('分项按完整榜单换算百分位。以 n 为样本量，调整分为 50 + (百分位 − 50) × n / (n + ' + SAMPLE_PRIOR + ')。综合分缺失的方向按中性值 50 处理。该规则只用于选型参考，原榜的区间与样本数单独保留。',
    'Each full-board percentile is adjusted as 50 + (percentile − 50) × n / (n + ' + SAMPLE_PRIOR + '), where n is the sample size. Missing pillars are neutral at 50. This is a site convention. Source intervals and sample counts stay separate.'));
  explain(t('编程智能体', 'Coding agents') + ' · v' + d.codingAgentIndexVersion,
    t('按模型、工具框架和推理档位分别记录。FrontierCode-AA 2.0、Terminal-Bench 4.1、SWE-Atlas-QnA-AA 各占三分之一。均价、P50、P75 和 P95 取自整组实测，不能当作单个子项的费用。',
      'Model, harness and effort identify a variant. FrontierCode-AA 2.0, Terminal-Bench 4.1 and SWE-Atlas-QnA-AA have equal weights. The mean, P50, P75 and P95 costs cover the full suite.'));
  explain(t('决策任务', 'Decision Index') + ' · v' + d.decisionVersion,
    t('五项综合正确性和信心校准，另有一项衡量改写后的一致性。价格按千次、耗时按单次，切换任务会同步切换费用和时间。',
      'Five tasks evaluate decisions and confidence calibration. A sixth checks consistency across rewordings. Each task has a price per 1,000 decisions and time per decision.'));
  const parts = el('ul',null,'suite-list');
  for (const part of DECISION_COMPONENTS) {
    const li = el('li');
    li.append(el('span',part.name),el('b',pct(part.weight)));
    parts.append(li);
  }
  fragment.append(parts);
  explain(t('多模态生成', 'Media'),
    t('按六个独立任务的 Elo 全榜计算百分位，含有分无价的参评项。生成和编辑各用自己的成绩与报价。费用按每张图片、每 5 秒视频、每千字符语音换算。区间与样本数仅在能确认对应实验时展示。',
      'Six tasks use independent Elo percentiles over the full rated populations, including entries lacking prices. Generation and editing retain their own rates per image, five seconds of video, or 1,000 characters of speech. Intervals and counts require a matched experiment.'));
  explain(t('场景与估价', 'Scenarios and rates'),
    t('场景分在完整有价模型范围内换算分项百分位，再按所选权重合并。缺少有权重的项目时不排名。按量估价 = (输入数 × 输入单价 + 输出数 × 输出单价) ÷ 100 万。输出包含计费推理量，不含缓存优惠、阶梯价、税费。超过已知上下文上限的配置不参与。',
      'Scenario weights combine percentiles across all priced models. Missing a weighted metric excludes that model. Multiply uncached input and billable output tokens by their respective rates per million, then divide by one million. Known context limits apply. Caching, tiers and taxes are excluded.'));
  explain(t('权重与许可', 'Weights and licensing'),
    t('“开放权重”依据公开标注，智能体指所用底模系列。未标开放项也可能缺少资料。使用前请核实具体许可证、服务条款和可用性。',
      'Open weights follow public metadata. For agents this refers to the underlying model release. Other entries include unknown status. Verify individual licenses, terms and availability.'));
  explain(t('机构分榜', 'Source boards'), t('保留原生量表和名次。Agent Arena 衡量真实会话中的任务执行，文档榜衡量风格控制后的用户偏好。相近分数的区间可能重叠，微小差距未必有实际意义。',
    'Source scores and ranks stay on their native scales. Agent Arena measures session performance and Document Arena records style-controlled preferences. Overlapping intervals warrant caution with small rank differences.'));
  explain(t('名次与预算','Ranks and budgets'), t('本站同分并列，后续跳号。百分位用并列位置的中点。预算选型只考虑当前筛选中的有效模型，按单次成本逐档找出分数更高的最便宜选项。任务价格和计费单位以当前赛道为准。',
    'Site rankings use shared ranks with gaps and tie-midpoint percentiles. The budget view uses available, filtered options and the cheapest step to a higher score. Each track has its own price unit.'));
  note(t('名次随搜索、关注和筛选更新。缩放或隐藏非前沿点不改写排名。默认推荐是距最高分 5 分内最便宜的配置，设定预算后改为预算内最高分，同分优先低价。发布日期筛选统一用当前评分和费用。',
    'Search, favorites and filters define the ranking pool. Zoom and frontier visibility do not. The default pick is the cheapest within five points of the best score. With a cap it becomes the highest score within budget, breaking ties on cost. Release cohorts use current scores and prices.'));
  section(t('来源与授权', 'Sources and attribution'));
  const credit = el('p');
  credit.append(link('Arena / LMArena', 'https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset'),
    document.createTextNode(' · '), link('CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'),
    document.createTextNode(t('。本站整理名称、关联价格并计算百分位及综合分。',' · Adapted names, price matching, percentiles and derived scores by this site.')));
  fragment.append(credit);
  const more = el('p', null, 'source-links');
  more.append(link('AA Cyber', 'https://artificialanalysis.ai/cyber'), link('AA Image', 'https://artificialanalysis.ai/methodology/image'),
    link('AA Video', 'https://artificialanalysis.ai/methodology/video'), link('AA Speech', 'https://artificialanalysis.ai/methodology/text-to-speech'),
    link(t('计算代码', 'Source code'), 'https://github.com/heroliss/intelligence-index-cost-linear'));
  fragment.append(more);
  const container = dialog.querySelector('.sources-content');
  container.replaceChildren(fragment);
  container.scrollTop = 0;
}
