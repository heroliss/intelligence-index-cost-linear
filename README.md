# AI 能力与成本

[打开网站](https://heroliss.github.io/intelligence-index-cost-linear/) · [数据快照](data/current.json) · [更新记录](https://github.com/heroliss/intelligence-index-cost-linear/actions/workflows/update-and-deploy.yml) · [作品介绍](https://heroliss.github.io/liss-works/projects/intelligence-index-cost-linear/)

按实际任务、预算和耗时选择 AI 模型。网页在浏览器里读取一份带版本的静态快照。搜索、收藏、预算与场景测算在本地完成，不需要 API 密钥。右上角的「数据与方法」可查当期来源、原始数量、同档匹配、系列参考、缺价记录、计算方法和回退状态。

## 从一个问题开始

| 想了解什么 | 操作 |
| --- | --- |
| 达到目标分数最低多少钱 | 在[选型助手](https://heroliss.github.io/intelligence-index-cost-linear/#models&goal=target&min=55)选「按分数」。可以同时设定预算和分数，冲突时提示所需金额。 |
| 一个月前能买到什么 | [综合智能的两美元预算](https://heroliss.github.io/intelligence-index-cost-linear/#models&view=trend&question=budget&budget=2)和[编程 50 分的最低成本](https://heroliss.github.io/intelligence-index-cost-linear/#coding-agents&view=trend&question=target&target=50)按当期快照重算。 |
| 手头的配置能否换成更便宜的 | 点选散点图上的配置，使用「找更省的」设定 0、2、5 分的容许降幅，一键对比。 |
| 预算内哪款模型分数最高 | 在[综合智能](https://heroliss.github.io/intelligence-index-cost-linear/#models)填写单任务美元上限。选中建议可在图中定位，或将不同价格档加入对比。 |
| 大量分类、抽取或工具判断该怎么选 | 在[决策任务](https://heroliss.github.io/intelligence-index-cost-linear/#decisions)切换分项。价格按千次，时间按单次。 |
| 在线客服或长文工作流要花多少钱 | 在「图层与视图」选择负载，或输入自己的输入和计费输出 Token 数。切换到月费测算，按预计用量比较。 |
| 能力、用户偏好和实际执行是否一致 | 在[机构分榜](https://heroliss.github.io/intelligence-index-cost-linear/#orgs)检查原分、样本数和档位。打开[分歧视图](https://heroliss.github.io/intelligence-index-cost-linear/#orgs&org=divergence)比较共同参评的系列。 |
| 图片编辑和生成谁更好 | 在[图像编辑](https://heroliss.github.io/intelligence-index-cost-linear/#media&track=image&ylens=imgEdit)单独比较编辑质量和编辑价。每个媒体任务独立排名。 |

「选型参考」有 17 种用途。「如何读榜」提供可直接应用的示例。按 `Ctrl+K` 搜索，`?` 打开指南。图上的点支持方向键移动和回车锁定。横轴保持线性。默认视野随当期价格或耗时扩大，至少覆盖未筛选样本的四分之三。视野提示说明被裁掉的范围并可恢复全图。手机可展开底部预算栏。分享链接保存当前图表参数，打开时使用当时可用的最新快照。需要复现某次结论时，请同时保留带时间戳的 CSV 或对应提交里的 JSON。

## 历史回看

综合智能、编程智能体和决策任务支持「历史回看」。可按预算选当日最高分，按最低分找当日最低价，或以同一个来源 ID 跟踪分数、价格和得分名次。决策费用按千次计算，其他两榜按一次基准任务计算。用方向键、图表或每日记录选日期。按 `6` 进入支持的历史视图，可导出明细 CSV。

- 按各期全榜原始分数和基准均价计算，仅收录当时可用、有报价、版本明确的配置。按原始精度比较，最高分并列选低价，最低价并列选高分。名次以当日符合收录条件的整个榜单计算，并列按 1、1、3 排列。榜单增减也会影响名次。
- [归档](data/history.json)仅在打开历史页时读取。保留当前数据日期之前 180 个 UTC 日内、每天最后一次已提交的快照，当前日用站点正在展示的快照。只记录站点实际保存的数据，不推测没有快照的日期，不使用回退的来源。版本切换、缺测、无符合项时断线，变化从选定区间内的连续同版起点计算。
- 早期使用仓库中带版本的已提交数据，个别榜单上线较晚。每日记录可打开产生对应历史数据的 Git 提交。本期的链接指向会随刷新变化的当前 JSON。单个配置更换来源 ID 后视为新记录。
- 图表中的「发布进度」按发布时间筛选**本期**分数和价格。历史回看使用**当期**记录，独立于场景、用量、耗时、分位费用及其他筛选。

## 读懂数据

来源会持续换题和调整版本。界面和数据文件记录实际版本，下面说明各项用途及限制。

| 视图 | 成绩和用途 | 成本口径 |
| --- | --- | --- |
| 综合智能 | [Artificial Analysis Intelligence Index](https://artificialanalysis.ai/methodology/intelligence-benchmarking) 官方总分，子项可独立查看。保留缺价清单。 | AA 基准平均美元成本和平均耗时 |
| 前沿能力 | 本站选择文档、软件工程、终端、物理、科学计算和跨学科推理六项。各分项有不同的分数分布。 | 关联同配置的 AA 任务均价 |
| 人类偏好 | 站内合成聊天、网页开发与视觉设计偏好。单看 Elo 时限于对应榜单。 | AA 任务均价，标注系列匹配 |
| 编程智能体 | [AA Coding Agent Index](https://artificialanalysis.ai/methodology/coding-agents-benchmarking) 按工具、底模和推理档位区分。v2.1 对 FrontierCode-AA 2.0、Terminal-Bench 4.1 与 SWE-Atlas-QnA 等权。 | 整套任务的均价或实测单任务 P50、P75、P95 |
| 决策任务 | [AA Decision Index](https://artificialanalysis.ai/methodology/decision-index) v2.1 由五项决策与信心校准评测和一项改写一致性评测组成。切换任务时同步更换分数、成本和时间。 | 每千次决策的美元成本，单次平均秒数 |
| 网络安全 | [AA Cyber Index](https://artificialanalysis.ai/cyber) 的公开成绩。拒答率独立展示，不从中推断安全性。 | 原评测的任务成本 |
| 多模态生成 | [图像](https://artificialanalysis.ai/methodology/image)、[视频](https://artificialanalysis.ai/methodology/video)、[语音](https://artificialanalysis.ai/methodology/text-to-speech) 按六项独立任务的 Elo 百分位比较。 | 每张图、每 5 秒视频或每千字符。语音生成耗时为中位数，首包延迟另列。 |
| 机构分榜 | 以来源为单位查看原始分数、价格匹配和排名轨迹。AA 综合与 GDPval-AA 子榜在本站有价格的样本中排名。 | 保留各榜原有信息，跨榜散点使用 AA 均价或选定的 Token 估计 |

外部榜单与补充信息

- [LiveBench](https://livebench.ai/) 按公开批次读取成绩、分类和成本表，先计算分类均值，再采用该批次权重。当前长程智能体为 2，编程与设计各 1.5，其他四项各 1。原榜自测单价按同批总费用除以题数，缺项留空。
- [Arena.ai 官方数据集](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset) 提供聊天、网页开发、文档与 [Agent Arena](https://arena.ai/blog/introducing-the-agent-arena-index) 数据。Agent Arena 使用会话信号，独立于偏好综合分。原始数据按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 署名，本站做了筛选、名称匹配、百分位和样本量调整。[Design Arena](https://intelligence.ai/leaderboard/code/website) 提供网站、组件、图表、游戏和 SVG 偏好。
- [GDPval-AA](https://artificialanalysis.ai/evaluations/gdpval-aa) 的任务由行业专家设计，交付物由评审模型匿名成对比较。它与 Briefcase 各自展示 Elo，办公交付参考值是可用百分位的均值。[Slop](https://artificialanalysis.ai/evaluations/aa-personalitybench/indexes/slop/) 反向指标用 100 减套话指数百分位。以上均不加入偏好总分。
- [AA-Omniscience](https://artificialanalysis.ai/evaluations/omniscience) 的条件幻觉率为错答数除以错答、部分作答及未作答三类总数。全题错答占比为据此与正确率推算的近似值。

## 排名与推荐

1. **区分样本**。同一底模的推理档位、版本或智能体工具不同，分别记录。同名无法确认档位时标为系列参考，未知价格留空。关联外部评分的选型默认仅用同档匹配，可手动包含系列参考。跨榜图中的 AA 价格不代表一次外部评测的真实开销。
2. **分数并列**。本站名次按 `1, 1, 3` 处理。若某组并列的首末名次为 `a`、`b`，参评数为 `N`，百分位为 `100 × (N − (a+b)/2) / (N−1)`。单个样本取 50。外部百分位以各自完整原榜为分母，部分官方分榜只保留可配价样本时另作标注。搜索、缩放不会改写外部百分位。
3. **前沿能力**。本站将 GDP.pdf 1.1 和 HLE-Diamond 各计 25%，FrontierCode-AA 2.0、Terminal-Bench 4.1、FrontierPhysics、Terminal-Bench-Science 各计 12.5%。任一必需项缺测即退出该榜。相对 AA 的名次变化使用同一批记录。编程 API 场景将代码与终端各计一半，资料分析按文档 40%、HLE 30%、科学计算 30%。
4. **人类偏好**。原榜百分位 `p` 按样本量 `n` 调整为 `50 + (p−50) × n/(n+100)`。聊天 40%、网页开发 30%、视觉设计 30%，缺少的大类按中性值 50 计，至少有一个大类实测才入榜。设计分项权重按网站、组件、图表、游戏、SVG 排列为 50%、20%、10%、10%、10%，在已测项内归一化。100 为本站选择的小样本调整参数。「图层与视图」可按原始百分位达到 90 筛选。聊天与网站设计取各自原榜，GDPval-AA 取本站有价格的样本。区间直接取来源，分差很小时应核对覆盖范围和原始区间。
5. **同批比较**。分歧视图每个系列保留一个最可比档位，每对自动测评与偏好榜至少有 5 个同档重合系列才单独计算两边百分位。对可比的配对取均值，偏好减自动测评得到分差。绝对值达到 8 个百分点会单列。这个阈值用于阅读，不是显著性检验。
6. **预算与性价比**。先排除已退役、不可用和不符合限制的记录。预算栏无上限时选择距最高分 5 分内的最低价，有上限时选择预算内最高分，超预算升级项单独标明。选型工具提供 0、5、10 分的容许差距，在预算内保留最高分配置，并尽量给出其他系列中更便宜的方案。只选成本与得分的帕累托前沿。可调性价比为 `50 × (得分 / 50)^α ÷ 美元成本`，α 为 0 只按价格，1 为分数除以成本，默认 3。权重表达个人取舍。
7. **工作负载**。自选场景先将硬任务分别换算成有价样本百分位，再同偏好调整分按权重组合。缺少所需指标的模型不参加该场景。Token 价格只按[模型 ID](https://artificialanalysis.ai/leaderboards/models)精确关联。美元估价为 `(输入量 × 输入单价 + 计费输出量 × 输出单价) / 1,000,000`，超过已知上下文上限时排除。计费输出包含推理 Token。缓存折扣、动态阶梯、税费和订阅权益需另行核实。
8. **按分位数测算**。编程智能体模式下，P95 指约 95% 的实测任务开销不高于这个金额。在月费页选择 P95 会按每次都花费该单价乘以用量。整月账单的分位数需要另行计算。对比图中的菱形与 CSV 的 `BenchmarkMeanCostUSD` 始终保留实测均价，缺失区间不作零值补全。
9. **查看演进**。选择日期只显示当日已发布且目前可用、有发布日期的配置，使用当前快照的分数和价格。它无法复原当天的历史报价或已下架模型。动态面板保留最近的代表性变化，同一模型、任务和版本比较，历史记录值与当前详情分开展示。

完整的计算规则分别在 [benchmarks.mjs](modules/benchmarks.mjs)、[preferences.mjs](modules/preferences.mjs)、[divergence.mjs](modules/divergence.mjs)、[decision.mjs](modules/decision.mjs)、[recommend.mjs](modules/recommend.mjs) 和 [workload.mjs](modules/workload.mjs)。权重和差距阈值属于本站设计。使用具体模型前请核对服务是否仍可用及其许可证。

## 本地运行与验证

使用 Node.js 24 或更高版本。网站运行时无需 npm 依赖。测试使用锁文件中的 Oxlint 和 Playwright Core 以及本机 Chrome 或 Edge，可通过环境变量 `BROWSER_PATH` 指向其他兼容的浏览器可执行文件。

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run check
python -m http.server 8765 --bind 127.0.0.1 --directory _site
```

打开 [本地预览](http://127.0.0.1:8765/)。`npm run check` 依次做静态检查、Node 测试、静态构建和浏览器回归。可单独运行以下操作。

| 命令 | 用途 |
| --- | --- |
| `npm run refresh` | 联网刷新。默认以 `data/current.json` 为旧快照，写同一位置。设置 `DATA_OUTPUT` 可指定核验副本，测试回退时先把现有 JSON 复制到该位置。 |
| `npm test` | 检查数据格式、版本、重算结果、口径、排序、故障和导出，无需访问上游。 |
| `node scripts/record-history.cjs --seed` | 仅用于完整检出后按 Git 记录重建归档。日常刷新由 `npm run refresh` 或工作流自动增量归档，单独设置 `DATA_OUTPUT` 的核验副本不会更改归档。 |
| `npm run build` | 从明确的文件清单生成 `_site`，为完整模块图设置统一版本，并生成 `publication.json`。 |
| `npm run test:browser -- --root=_site --smoke` | 快速核对发布包。去掉 `--smoke` 执行完整测试。设置 `QA_OUT` 可保存截图、下载与结果。 |
| `npm run verify:live` | 按本地最近构建核对公开站点的页面、脚本、字体和数据等文件。可用 `PAGES_URL` 指定其他站点。 |

## 数据更新与恢复

- 主触发器为已有的外部 Cloudflare Worker，按 UTC `17 */2 * * *` 请求 [GitHub Actions](.github/workflows/update-and-deploy.yml)。UTC 每天 02:47 另有 GitHub 兜底。调度时间不等于各机构的数据发布时间。仓库不包含 Worker 令牌。
- 推送站点文件到 `main` 使用随提交提供的快照。定时及手工触发会先抓取来源。上游主榜无效、关键指标大量缺失或同版本记录异常缩减会中止发布。可独立恢复的表沿用经过校验的旧记录并重建关联，`sourceHealth.cached` 与 `retainedAt` 列出受影响来源及沿用时间。
- [抓取器](scripts/fetch_data.cjs) 在同目录先写临时文件，校验通过才替换。跳过纯时间戳、样本计数噪声和计时小幅抖动。实质价格和成绩变化、明显延迟变化或来源恢复会生成新快照。超过 48 小时未变化会显示检查提示。
- [共享校验器](modules/snapshot.mjs) 同时用于发布和读取。浏览器只保存通过校验的数据。网络或 JSON 异常时可显示该浏览器最近一次成功的副本和重试入口。首次访问仍需要网络加载静态文件。
- 数据刷新成功并发生变化时，在测试前读取 HEAD 内的上期快照，跨 UTC 日才归档。发布提交将当前数据和历史文件一起保存。归档结构损坏或日期倒退会阻止发布。
- 部署前先过静态、单元和 Chrome 检查，再确认主分支未被更新，上传发布包并提交新数据。发布后比对线上关键文件。若上次提交成功但部署中断，下次检查发现发布清单不一致时会补发。探测超时会给出警告。
- 排障先看 Actions 日志和数据与方法中的来源时间。拆分或更名时先更新对应来源适配器，补充固定样例，再运行全量刷新验证。方法实质变化应更新版本并隔离历史差分。要重新发布当前代码和最新数据，可手工执行工作流并取消 `skip_deploy_if_unchanged`。需要回滚时用 `git revert` 一起恢复兼容的前端、快照和校验器，保留主分支历史。

站点字体 IBM Plex Sans 随附 [OFL 授权](assets/fonts/LICENSE)。外部评测及商标的权利归相应提供方，使用时请核对各来源条款。
