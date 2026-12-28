// Each example carries its chart settings. There is no parallel list of
// handlers to keep in sync when a benchmark changes.
const item = (id, settings, titleZh, titleEn, descZh, descEn) => ({id,settings,titleZh,titleEn,descZh,descEn});
const profile = (shortZh,shortEn,badgeZh,badgeEn,titleZh,titleEn,descZh,descEn,trapZh,trapEn,recipes) =>
  ({shortZh,shortEn,badgeZh,badgeEn,titleZh,titleEn,descZh,descEn,trapZh,trapEn,recipes});

export const GUIDE_TAB_META = {
  models: profile('综合智能','Intelligence','AA · 基准任务','AA · Benchmark tasks','先看整体表现和费用','Start with scores and cost',
    '纵轴采用 Artificial Analysis 综合指数。横轴默认是每个基准任务的平均 API 费用，也可以改为耗时或按自己的输入输出量估价。',
    'The chart pairs the Artificial Analysis Intelligence Index with mean API cost per benchmark task. You can switch to time or estimate your own token workload.',
    '按发布日期回看时，所有点仍用本期价格和评分。切换到其他机构的成绩时，默认横轴仍是 AA 任务均价。',
    'Release cohorts share the current snapshot. External scores are paired with the AA benchmark price by default.',[
      item('models-effort',{effort:true,full:true},'比较推理档位','Compare reasoning effort','连起同一系列的不同档位，查看多花的费用换来多少分。','Connect variants of one family to see the cost of a score gain.'),
      item('models-trend',{view:'trend',query:{question:'budget',budget:2}},'2 美元预算的历史最高分','Track a $2 budget','查看当时两美元能买到的最高分，按日期核对原始快照。','Check the best score available within $2 using each day’s actual prices.'),
      item('models-history',{history:true},'按发布日期筛选','Explore releases','拖动时间轴筛选已发布的配置。这些点使用本期价格与成绩。','Filter by release date while keeping current prices and scores.'),
      item('models-livebench',{lens:'livebench'},'用 LiveBench 交叉核对','Cross-check with LiveBench','只看能关联到综合榜价格的记录。来源详情可查看原榜及收录范围。','See price-matched records. Source boards preserve unmatched records too.'),
      item('models-fullstack',{scenario:'fullstack',cost:'chat'},'估算开发问答','Model a coding question','偏重代码与终端能力，按 1,000 输入和 500 输出 Token 计算。','Emphasize code and CLI tasks with 1,000 input and 500 output tokens.'),
      item('models-agent',{lens:'arenaAgent'},'比较真实会话','Compare user sessions','看 Agent Arena 的整榜百分位，留意会话样本与分数区间。','Compare Agent Arena percentiles and inspect session counts and intervals.')
    ]),
  frontier: profile('前沿能力','Hard tasks','本站合成 · 六项齐全','Site score · Six complete tests','拆开看高难度任务','Examine harder tasks',
    '文档交付、软件工程、科学计算和跨学科推理各占四分之一。软件工程和科学计算各由两项等权组成。',
    'Documents, software, science and reasoning each carry 25%. Software and science each combine two equally weighted tests.',
    '这里和综合榜有重复的评测项。名次差说明任务权重的影响，不能视为第二份独立验证。',
    'Some evaluations overlap the general index. Rank shifts show sensitivity to the task mix.',[
      item('frontier-risers',{filter:'delta:up'},'查看名次上升的配置','Find models moving up','筛选在同一批模型里比综合榜高出至少两位的项。','See gains of at least two places within a shared model pool.'),
      item('frontier-mlcr',{lens:'mlcr'},'看医学长文本','Medical long-context reasoning','MLCR 单项用于观察长篇医学资料推理。','View the MLCR medical long-context result in isolation.'),
      item('frontier-open',{license:'open',frontier:true},'看开放权重前沿','Open-weight frontier','只保留开放权重配置里不能被更省钱且更高分的选项替代的点。','Trace the cost frontier within the open-weight selection.')
    ]),
  'human-arena': profile('人类偏好','Preference','本站合成 · 盲选','Site score · Blind votes','区分偏好和正确率','Separate preference from correctness',
    '聊天占 40%，网页开发和设计各占 30%。各方向按原榜百分位和样本量调整，缺失方向按中间值 50 计。',
    'Chat weighs 40%, WebDev 30% and design 30%. We adjust source percentiles for sample size. Missing pillars contribute a neutral 50.',
    '候选模型、任务和样本数都会影响名次。系列参考可能没有标注具体推理档位。',
    'Candidate mix, prompts and vote counts affect ranks. Family references may omit effort levels.',[
      item('human-chat',{lens:'chatVibe'},'查看聊天偏好','Chat preference','只看风格控制后的聊天偏好。','Focus on style-controlled chat preferences.'),
      item('human-design',{lens:'pureVisual'},'看视觉设计','Design preferences','综合网站、组件、图表、游戏和 SVG 的可用盲选成绩。','Combine available website, component, chart, game and SVG votes.'),
      item('human-compare',{view:'compare'},'并排查看偏好分项','Compare dimensions','对比不同方向的差距。空白表示缺少这项证据。','Check the underlying dimensions. Gaps indicate missing evidence.')
    ]),
  'coding-agents': profile('编程智能体','Coding agents','模型与工具组合','Model and harness','比较完整编程环境','Compare complete coding setups',
    '按 AA Coding Agent Index 对比模型、框架和推理档位的组合。每个点都来自一套具体的运行配置。',
    'The AA Coding Agent Index measures a specific combination of a model, harness and effort level.',
    '实测均价、P50 和 P95 均针对整组任务。表中会保留已不可用的历史配置，但预算和推荐会跳过它们。',
    'Mean, P50 and P95 prices cover the entire benchmark. Unavailable entries remain visible but are excluded from picks.',[
      item('coding-trend',{view:'trend',query:{question:'target',target:50}},'达到 50 分要花多少','Track the cost of 50 points','逐日比较达到 50 分的最低实测单次均价。','Track the lowest mean cost per task for at least 50 points.'),
      item('coding-tail',{cost:'p95'},'以 P95 成本筛选','Use P95 cost','用实测第 95 百分位代替均价，观察高开销任务。','Inspect the measured 95th percentile for expensive tasks.'),
      item('coding-sub',{view:'sub',router:true},'模拟两种配置的月费','Estimate a monthly split','设置分配比例，比较两种配置的预估合计费用。','Split volume between two variants and compare monthly spend.'),
      item('coding-time',{metric:'time'},'按耗时比较','Compare wall time','横轴改为每任务实际平均分钟数。','Switch the horizontal axis to mean minutes per task.')
    ]),
  decisions: profile('决策任务','Decisions','AA · 低时延任务','AA · Short decisions','比较单次判断的质量和耗时','Compare decisions and latency',
    '决策指数包括文档判断、职业判断、工具调用、知识、多选推理和表述一致性。子项同步切换成绩、价格和耗时。',
    'The Decision Index covers documents, work, tool use, knowledge, reasoning and consistency. Each task carries its own score, price and time.',
    '费用按一千次判断显示，耗时按单次显示。月用量填 60 代表六万次判断。',
    'Prices are per 1,000 decisions and time per decision. A monthly volume of 60 represents 60,000 decisions.',[
      item('decision-trend',{view:'trend',query:{question:'budget',budget:0.1}},'回看每千次成本','Review cost per 1k','查看每千次 0.10 美元以内的最高决策分。','Check top scores within $0.10 per 1,000 decisions.'),
      item('decision-doc',{lens:'paperclip'},'文档抽取与判定','Document decisions','用 AA-Paperclip 比较文档任务。','Isolate AA-Paperclip results for document work.'),
      item('decision-call',{lens:'tools',metric:'time'},'工具调用延迟','Tool-use latency','比较 When2Call 的单次耗时（秒）与得分。','Compare seconds per decision on When2Call.'),
      item('decision-compare',{view:'compare'},'对照六项成绩','Compare all six tasks','并排核对决策成绩和一致性。','Check the six component scores side by side.')
    ]),
  cyber: profile('网络安全','Cyber','AA · 单独评测','AA · Separate test','阅读安全评测结果','Read the Cyber Index',
    '横轴为 AA 在这组评测里记录的每任务费用，纵轴为该评测的总分。缺少独立耗时记录时不显示耗时轴。',
    'This view uses AA scores and prices for the same benchmark. Without task-specific timings, the time axis is unavailable.',
    '拒答率只是样本中的观察值。不能凭这个比例判断一个系统的安全性、合规性或误拦率。',
    'Refusals describe this sample only. They do not establish system safety, compliance or false positives.',[
      item('cyber-table',{view:'table',sort:'name',dir:'asc'},'按名称查记录','Look up a record','在表格中查看名称、分数和计价单位。','Review the names, scores and price units.'),
      item('cyber-compare',{view:'compare'},'核对评测背景','Compare test context','并排查看记录和附注，拒答率不参与计分。','Inspect records and notes. Refusals do not add a scoring bonus.'),
      item('cyber-history',{history:true},'按发布日期筛选','Filter by release','仅使用当前快照中有明确发布日期的记录。','Consider only dated entries in the current snapshot.')
    ]),
  'media:image': profile('图像','Images','每张图片','Per image','分开比较文生图和编辑','Separate generation from editing',
    '纵轴是所选任务的盲测百分位。分母包括原榜有成绩但尚无公开价格的模型，横轴为该任务每张图片的费用。',
    'Each image task uses its full rated cohort, including unpriced entries. The chart displays priced options per image.',
    '百分位反映相对位置。两项任务的参评范围和报价可能不同。',
    'Percentiles represent relative position. Editing and generation may have different participants and prices.',[
      item('img-edit',{lens:'imgEdit'},'看图像编辑','Image editing','同时切换为编辑成绩和编辑单价。','Use editing scores and prices together.'),
      item('img-both',{lens:'t2i',filter:'msub:imgBoth'},'查两项都有记录的模型','Both tasks covered','筛选同时有两项数据的模型，先看文生图。','Filter to models with both tasks, starting with generation.'),
      item('img-sub',{lens:'t2i',view:'sub'},'按张数算月费','Estimate a month','按月生成张数估算，记得计入重试次数。','Count all generated images, including retries.')
    ]),
  'media:video': profile('视频','Video','每 5 秒','Per 5 seconds','选择视频生成或编辑','Choose a video task',
    '文生视频、图生视频和视频编辑各自排名，统一将原始每分钟费用折算为 5 秒费用。',
    'Text to video, image to video and editing have separate ranks. Per-minute rates are divided by twelve.',
    '分辨率、音轨和时长限制可能影响实际收费。查看原榜可核对测试环境。',
    'Resolution, audio and length restrictions can affect the invoice. Check the source conditions.',[
      item('vid-t2v',{lens:'t2v'},'文生视频','Text to video','比较以文字提示为起点的模型。','Compare models that start from a prompt.'),
      item('vid-i2v',{lens:'i2v'},'图生视频','Image to video','看从参考图生成视频的相对排名。','Compare models starting from a reference image.'),
      item('vid-edit',{lens:'vidEdit'},'视频编辑','Video editing','只看有编辑成绩和有效编辑报价的记录。','Require an editing score and an editing price.')
    ]),
  'media:tts': profile('语音','Speech','每千字符','Per 1,000 characters','按字符估算语音成本','Estimate speech cost by character',
    '语音榜按盲测 Elo 的整榜百分位比较，价格统一为每千字符。首包延迟与生成耗时分别记录。',
    'Speech uses full-board Elo percentiles and a price per 1,000 characters. First audio and generation time are distinct.',
    '每种语言的字符密度和朗读语速不同，用预计字符数估价更可靠。',
    'Reading pace and characters per minute vary by language. Estimate with actual character counts.',[
      item('tts-fast',{filter:'msub:ttsFast'},'筛选首包较快的记录','First audio within 250 ms','仅保留有首包延迟记录且不超过 250 毫秒的配置。','Keep measured first-audio times at or below 250 ms.'),
      item('tts-time',{metric:'time'},'查看生成耗时','Generation time','只看有完整生成耗时记录的模型。','Compare models with reported generation times.'),
      item('tts-sub',{view:'sub'},'估算配音月费','Voiceover budget','用量单位为千字符，输入 20 表示两万字符。','A volume of 20 represents 20,000 characters.')
    ]),
  orgs: profile('机构分榜','Source boards','保留来源量表','Original scales','比较不同榜单的观察结果','Cross-check source boards',
    '查看原始分数、样本数量和价格匹配依据。跨榜比较时先核对测量目标和参评范围。',
    'Check source scores, sample sizes and price matches. Compare the measured tasks and cohorts before interpreting differences.',
    '同一名称可能对应不同推理档位。系列参考给出查找线索，不参与直接匹配的分歧计算。',
    'A name can refer to several efforts. Family references are excluded from direct-match divergence calculations.',[
      item('orgs-divergence',{board:'divergence'},'查排名分歧','Compare rank differences','在成对的共同样本中看偏好和能力评测的相对位置。','Use shared cohorts to compare preference and performance.'),
      item('orgs-bump',{board:'bump'},'查看跨榜名次','Trace ranks across boards','沿一条线阅读名次变化，缺测处断开。','Follow a model across sources and check missing observations.'),
      item('orgs-livebench',{board:'livebench'},'核对 LiveBench','Check LiveBench','比较分项和 LiveBench 自己的实测费用。','Compare subtests and native LiveBench prices.'),
      item('orgs-agent',{board:'arenaAgent'},'查看 Agent Arena','Open Agent Arena','核对真实会话的样本量和分数区间。','Check session counts and source intervals.')
    ])
};
export const GUIDE_PROFILE_ORDER = Object.freeze(Object.keys(GUIDE_TAB_META));

const term = (titleZh,titleEn,descZh,descEn)=>({titleZh,titleEn,descZh,descEn});
export const GUIDE_GLOSSARY = [
  term('散点图','Scatterplot','越往上分数越高，越往左价格越低或耗时越短。坐标是线性的。点击视野提示可查看全轴。','Higher is better for scores. Left means cheaper or faster. Both axes are linear. Use the range hint to show all points.'),
  term('帕累托前沿','Pareto frontier','如果没有另一项分数至少一样高且成本更低，或同成本但更高分，该点就在前沿。完全重合时线条选一个代表点。','A point is efficient if no other option improves score or cost without worsening the other. One point represents exact ties.'),
  term('中位参考区','Median region','浅色区域表示相对当前样本，分数高于中位数、费用或耗时低于中位数。','The shaded region combines above-median scores with below-median price or time for the selected pool.'),
  term('分数、百分位和并列','Scores, percentiles and ties','原分、正确率与百分位含义不同。并列名次按 1、1、3 处理。百分位用并列名次的中点，不能当作正确率。','Raw scores, accuracy and percentiles use different scales. Site ranks use 1, 1, 3. Percentiles use the mean position of ties.'),
  term('预算建议','Budget picks','未设预算时，在距最高分 5 分内选最低价。设定上限后优先预算内最高分，同分选低价。超出上限的进阶项会另作标记。','Without a cap, choose the cheapest within five points of the leader. With a cap, maximize score then minimize cost. An upgrade may exceed the cap and is labeled.'),
  term('按分数选型','Score floor','在选型助手切换到按分数，填写最低分数。达标项先比价格，同价选得分更高的。可同时设置预算上限。','Set a score floor in the shortlist. Find the lowest price at or above the floor, breaking cost ties by score. The budget cap still applies.'),
  term('找更省的','Cheaper options','锁定一个点，点选「找更省的」。选择不降分或允许最多低 2 分、5 分。只从当前条件内找更便宜的配置。','Pin a point to see cheaper options at no score loss or with up to two or five points of loss. Limits and current filters still apply.'),
  term('历史回看','History','按 UTC 日历查看站点快照。只用各期有价且可用的原始配置。换版与缺测时断线，涨跌只在同一连续区间计算。单个配置按来源 ID 追踪。','Review UTC snapshots for active, priced configurations. Each version or missing day breaks the series. Changes use contiguous observations. Single-model tracking follows the source ID.'),
  term('性价比权重 α','Value weight α','α = 0 只比价格，α = 1 为分数除以成本。默认 α = 3，分数从 50 到 55 时，可接受的成本乘以 1.1³。','At 0 only price matters. At 1 use score per dollar. At the default 3, going from 50 to 55 points justifies 1.1³ times the price.'),
  term('月费测算','Monthly estimates','预计费用 = 每单位费用 × 用量。月费只用作参照，不推断订阅能否使用某模型、配额或超过配额后的价格。分流按指定比例估算。','Multiply unit price by volume. The fee is a reference. Access, quotas and overages depend on your plan. Split costs follow the mix you set.'),
  term('推理档位和估价','Reasoning effort and pricing','同一模型的不同思考档位可能使用不同数量的计费 Token。输入和输出单价按百万 Token 标示，输出量需含计费推理部分。','Effort can change billable token counts. Rates are per million input and output tokens. Include billed reasoning tokens in your estimate.')
];
