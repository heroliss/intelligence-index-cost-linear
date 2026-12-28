import {RECOMMEND_USE_CASES, RECOMMEND_BILLING, RECOMMEND_LICENSES, recommendModels, supportsFamilyPrices} from './recommend.mjs?v=20261228-02';
import {validCap} from './decision.mjs?v=20261228-02';

export function pickerForChart(state, previous) {
  const task = RECOMMEND_USE_CASES.find(uc => uc.tab === state.benchKey && uc.yLens === state.yLens)
    || RECOMMEND_USE_CASES.find(uc => uc.tab === state.benchKey && (!uc.mediaTrack || uc.mediaTrack === state.mediaTrack));
  if (!task || state.mode === 'orgs') return previous;
  return {
    ...previous, useCase: task.id, license: state.license,
    ...(state.extraFilter === 'src:direct' ? {includeFamily:false} : {}),
    cap: state.costProfile === 'benchmark' && validCap(state.maxCost) ? state.maxCost : 0
  };
}

export function renderShortlist(root, snapshot, choice, {t, html, color, money, apply, divergence}) {
  const el = html;
  const steps = el('div', null, 'picker-steps');
  const first = el('div', null, 'pick-fields');
  const body = el('div', null, 'pick-output');
  const dropdown = el('select');
  dropdown.id = 'pickTask';
  const taskLabel = el('label', t('用途', 'Task'));
  taskLabel.append(dropdown);
  for (const [kinds, zh, en] of [
    [['models', 'frontier', 'coding-agents', 'decisions'], '能力与任务', 'Models and agents'],
    [['human-arena'], '人类偏好', 'Human preference'],
    [['media'], '媒体生成与编辑', 'Media generation and editing']
  ]) {
    const group = el('optgroup');
    group.label = t(zh, en);
    for (const uc of RECOMMEND_USE_CASES.filter(x => kinds.includes(x.tab))) {
      const option = el('option', t(uc.zh, uc.en));
      option.value = uc.id;
      group.append(option);
    }
    dropdown.append(group);
  }
  dropdown.value = choice.useCase;
  const task = () => RECOMMEND_USE_CASES.find(x => x.id === choice.useCase);
  const capLabel = el('label');
  const caption = el('span');
  const cap = el('input');
  cap.id = 'pickCap';
  cap.type = 'number';
  cap.inputMode = 'decimal';
  cap.min = '0';
  cap.max = '1000000';
  cap.step = 'any';
  cap.placeholder = t('不限', 'No limit');
  cap.value = choice.cap || '';
  capLabel.append(caption, cap);
  first.append(taskLabel, capLabel);
  const options = el('div', null, 'picker-step-row');
  function buttonGroup(key, label, items) {
    const box = el('div', null, 'picker-step');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', label);
    const list = el('div', null, 'picker-chips');
    const update = () => {
      for (const button of list.children) button.setAttribute('aria-pressed', String(button.dataset.option === choice[key]));
    };
    for (const item of items) {
      const button = el('button', t(item.zh, item.en), 'picker-chip');
      button.type = 'button';
      button.dataset.option = item.id;
      button.addEventListener('click', () => { choice[key] = item.id; update(); refresh(); });
      list.append(button);
    }
    update();
    box.append(el('div', label, 'picker-step-label'), list);
    options.append(box);
  }
  buttonGroup('billing', t('首选与最高分的差距', 'Score allowance'), RECOMMEND_BILLING);
  buttonGroup('license', t('权重发布状态', 'Weights'), RECOMMEND_LICENSES);
  const family = el('label', null, 'pick-family');
  const checkbox = el('input');
  checkbox.type = 'checkbox';
  checkbox.id = 'pickIncludeFamily';
  checkbox.checked = !!choice.includeFamily;
  const hint = el('span');
  family.append(checkbox,hint);
  checkbox.addEventListener('change', () => {choice.includeFamily = checkbox.checked; refresh();});
  steps.append(first, options, family);
  root.append(steps, body);
  dropdown.addEventListener('change', () => {
    const unit = task().unit;
    choice.useCase = dropdown.value;
    if (unit !== task().unit) cap.value = '';
    refresh();
  });
  cap.addEventListener('input', refresh);
  cap.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (cap.checkValidity()) cap.blur();
      else cap.reportValidity();
    }
  });

  function refresh() {
    caption.textContent = t('预算上限 · 美元 / ' + task().unitZh, 'Limit · USD / ' + task().unitEn);
    body.replaceChildren();
    const value = cap.value === '' ? 0 : cap.valueAsNumber;
    if (cap.validity.badInput || !validCap(value) || (value && value < 1e-6)) {
      const message = t('输入 0.000001 到 1,000,000 的金额，或留空。', 'Enter 0.000001 to 1,000,000 or leave blank.');
      cap.setCustomValidity(message);
      const warning = el('p', message);
      warning.setAttribute('role', 'alert');
      body.append(warning);
      return;
    }
    cap.setCustomValidity('');
    choice.cap = value;
    const rec = recommendModels(snapshot, choice);
    const uc = rec.useCase;
    family.hidden = !supportsFamilyPrices(uc);
    hint.textContent = t('包含同系列参考价格（' + rec.familyCount + ' 项档位未确认）',
      'Include family prices (' + rec.familyCount + ' with unverified effort)');
    const head = el('div', null, 'guide-sec-head');
    const heading = el('h3', t(rec.totalPool + ' 个候选 · ' + rec.picks.length + ' 项入选', rec.picks.length + ' picks from ' + rec.totalPool));
    heading.dataset.candidates = String(rec.totalPool);
    heading.setAttribute('aria-live', 'polite');
    head.append(heading, el('span', t(uc.descZh, uc.descEn)));
    body.append(head);
    if (!rec.picks.length) {
      body.append(el('p', rec.minimumCost != null
        ? t('预算不足，当前范围内最低价格为 ' + money(rec.minimumCost) + '。', 'The lowest available price is ' + money(rec.minimumCost) + '.')
        : t('暂无符合条件的成绩与报价。可以放宽筛选或切换任务。', 'No rated and priced options. Try broader filters or a different task.'), 'pick-empty'));
      return;
    }
    const grid = el('div', null, 'picker-results');
    grid.style.setProperty('--choices', rec.picks.length);
    for (const pick of rec.picks) {
      const {row} = pick;
      const card = el('article', null, 'picker-card is-' + pick.slot);
      card.dataset.model = row.id;
      const top = el('div', null, 'picker-card-top');
      top.append(el('strong', t(pick.badgeZh, pick.badgeEn), 'picker-role'),
        el('span', row.isOpenWeights ? t('开放权重', 'Open weights') : t('未标开放', 'Unlisted as open'), 'picker-meta'));
      const name = el('div', null, 'picker-model');
      const dot = el('i', null, 'creator-dot');
      dot.style.background = color(row.creator?.color);
      dot.setAttribute('aria-hidden', 'true');
      const title = el('strong', row.shortName || row.name);
      title.title = row.name;
      name.append(dot, title);
      const metrics = el('div', null, 'picker-metrics');
      const score = el('div'), cost = el('div');
      score.append(el('span', t(pick.scoreLabelZh, pick.scoreLabelEn)), el('b', pick.score.toFixed(2)));
      cost.append(el('span', t('每' + uc.unitZh, 'Per ' + uc.unitEn)), el('b', money(row.cost)));
      metrics.append(score, cost);
      const signals = el('div', null, 'picker-signals');
      for (const proof of pick.proofs) signals.append(el('span', t(proof.zh, proof.en), 'picker-sig is-proof'));
      for (const note of pick.caveats) signals.append(el('span', t(note.zh, note.en), 'picker-sig is-warn'));
      const button = el('button', t('图中定位 →', 'Locate →'), 'org-mini-btn');
      button.setAttribute('aria-label', t('图中定位 ', 'Locate ') + title.textContent);
      button.type = 'button';
      button.addEventListener('click', () => apply(rec, {targetRow: row}));
      card.append(top, name, metrics, signals, el('p', t(pick.reason.zh, pick.reason.en), 'picker-reason'), button);
      grid.append(card);
    }
    body.append(grid);
    const foot = el('div', null, 'picker-footer-acts');
    const action = (label, onClick, cls = 'org-mini-btn') => {
      const button = el('button', label, cls);
      button.type = 'button';
      button.addEventListener('click', onClick);
      foot.append(button);
    };
    if (divergence && uc.unit === 'model') action(t('跨榜分歧', 'Rank gaps'), divergence);
    action(t('查看散点图', 'Open chart'), () => apply(rec));
    if (rec.picks.length > 1) {
      action(t('对比这 ' + rec.picks.length + ' 款 →', 'Compare ' + rec.picks.length + ' picks →'), () => apply(rec, {toCompare: true}), 'guide-try-btn');
    }
    body.append(foot, el('p', t(
      '只展示成本前沿。达到所选分数要求时优先低价，另列较省钱的其他系列和最高分配置。开放权重的使用条件以原许可证为准。',
      'Only cost-frontier options are shown. The least expensive qualifying option leads. Other families and the highest score provide comparisons. Check licenses for usage terms.'
    ), 'picker-disclaimer'));
  }
  refresh();
}
