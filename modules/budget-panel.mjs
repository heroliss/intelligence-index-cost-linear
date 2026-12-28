import {money} from './format.mjs?v=20261228-02';
import {costSteps, POINT_GAP, validCap, floorPresets} from './decision.mjs?v=20261228-02';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

const price = value => money(value, 2);
const amount = value => String(value);
const score = row => Number(row.intelligenceIndex.toFixed(2));
const titleOf = row => row.shortName || row.name;
const compact = matchMedia('(max-width: 1000px), (max-height: 570px)');

export function createBudgetPanel(root, {onSelect, onCompare, onCap, onFloor, onGoal, onHistory, onFocus}) {
  const get = sel => root.querySelector(sel);
  const field = get('#budgetAmount'), body = get('#budgetBody'), toggle = get('#budgetToggle');
  const choices = get('#budgetChoices'), compare = get('#budgetCompare');
  const summary = get('#budgetBrief'), tips = get('#budgetNote');
  const scoreField=get('#budgetScore'), secondary=get('#budgetLimit'), history=get('#budgetHistory');
  const byBudget=get('[data-goal="budget"]'), byScore=get('[data-goal="target"]');
  let priceFirst=false, currentFloor=0, targets=[], canFollow=false, highlighted=null;
  let data = null, last = '', expanded = !compact.matches, currentCap = 0, lang;
  let t = (zh, en) => lang === 'en' ? en : zh;
  function show(open) {
    expanded = open;
    if (!open) highlight(null);
    toggle.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    root.classList.toggle('is-open', open);
    root.classList.toggle('is-compact', compact.matches);
  }
  compact.addEventListener('change', () => show(!compact.matches));
  toggle.addEventListener('click', () => show(!expanded));
  root.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !expanded || !compact.matches) return;
    e.preventDefault();
    e.stopPropagation();
    show(false);
    toggle.focus();
  });
  function apply(value) {
    if (!validCap(value) || (value > 0 && value < 0.000001)) {
      field.setCustomValidity(t('请输入 0.000001 到 1,000,000 之间的金额，留空取消限制。', 'Enter 0.000001 to 1,000,000, or clear the field.'));
      return;
    }
    field.setCustomValidity('');
    field.value = value ? amount(value) : '';
    if (value !== currentCap) onCap(value);
  }
  const validation=get('#budgetValidation');
  for (const input of [scoreField,field]) {
    input.setAttribute('aria-describedby','budgetValidation');
    input.addEventListener('input',()=>{
      input.setCustomValidity('');
      validation.hidden=true;
    });
    input.addEventListener('blur',()=>{
      if (input.validity.valid) return;
      const isScore=input===scoreField;
      validation.textContent=isScore
        ? t('分数需为 0 至 '+input.max+' 的整数，已还原。','Use a whole number from 0 to '+input.max+'. Previous score restored.')
        : t('金额需在 0.000001 至 1,000,000 之间，已还原。','Use 0.000001 to 1,000,000. Previous budget restored.');
      validation.hidden=false;
      input.setCustomValidity('');
      input.value=(isScore?currentFloor:currentCap)||'';
    });
  }
  field.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      field.value = currentCap || '';
      field.setCustomValidity('');
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (field.checkValidity()) field.blur();
      else field.reportValidity();
    }
  });
  field.addEventListener('change', () => {
    if (field.validity.badInput) return;
    apply(field.value === '' ? 0 : Number(field.value));
  });
  byBudget.addEventListener('click',()=>{if (priceFirst) onGoal(false,currentFloor);});
  byScore.addEventListener('click',()=>{
    if (!priceFirst) onGoal(true,currentFloor || targets[Math.floor(targets.length/2)] || 0);
  });
  scoreField.addEventListener('keydown', e=>{
    if (e.key==='Escape') scoreField.value=currentFloor || '';
    if (e.key==='Enter') {
      e.preventDefault();
      if (scoreField.checkValidity()) scoreField.blur();
      else scoreField.reportValidity();
    }
  });
  scoreField.addEventListener('change',()=>{
    if (!scoreField.validity.valid) return;
    onFloor(scoreField.value==='' ? 0 : scoreField.valueAsNumber);
  });
  secondary.addEventListener('click',()=>priceFirst ? apply(0) : onFloor(0));
  history.addEventListener('click',()=>{
    if (!canFollow) return;
    if (compact.matches) show(false);
    onHistory(priceFirst ? {question:'target',target:currentFloor} : currentCap ?
      {question:'budget',budget:currentCap} : {question:'model',metric:'score',id:data.choices[0]?.row.id});
  });
  get('#budgetPresets').addEventListener('click', event => {
    const btn = event.target.closest('[data-cap],[data-score]');
    validation.hidden=true;
    if (btn?.hasAttribute('data-score')) onFloor(Number(btn.dataset.score));
    else if (btn) apply(Number(btn.dataset.cap));
  });
  function highlight(id) {
    if (highlighted===id) return;
    highlighted=id;
    onFocus();
  }
  for(const type of ['pointerover','focusin']) choices.addEventListener(type,e=>{
    if (!compact.matches) highlight(e.target.closest('[data-select]')?.dataset.select || null);
  });
  for(const type of ['pointerleave','focusout']) choices.addEventListener(type,()=>highlight(null));
  choices.addEventListener('click', event => {
    const id = event.target.closest('[data-select]')?.dataset.select;
    if (!id) return;
    highlight(null);
    if (compact.matches) show(false);
    onSelect(id);
  });
  compare.addEventListener('click', () => {
    if (compact.matches) show(false);
    onCompare(data.choices.map(item => item.row.id));
  });
  show(expanded);

  function suggestion(entry, primary) {
    const {row, role, rank} = entry;
    const container = el('button', 'budget-entry ' + role);
    container.type = 'button';
    container.dataset.select = row.id;
    const label = {
      lowest: floorLabel(), upgrade: t('最低加价升级','Cheapest upgrade'),
      near: t('距榜首 '+POINT_GAP+' 分内最低价', 'Cheapest within '+POINT_GAP+' pts'), best: t('预算内最高分', 'Best within budget'),
      save: t('更省钱', 'Lower cost'), next: t('下一级 · 超预算', 'Next step · over budget'),
      top: t('最高分', 'Highest score'), min: t('最低所需预算', 'Minimum budget')
    }[role];
    const line = el('span', 'budget-meta');
    const rankEl=el('span', 'budget-rank', t('得分 #','Rank #')+rank);
    rankEl.title=t('当前候选中按得分排名','Score rank among eligible entries');
    line.append(el('span', '', label),rankEl);
    const name = el('span', 'budget-name', titleOf(row));
    const values = el('span', 'budget-values');
    values.append(el('b', '', score(row).toFixed(2)), el('span', 'budget-points', t('分', 'pts')),
      el('b', 'budget-cost', price(row.cost)));
    container.append(line, name, values);
    if (row.axisEvidence?.matchKind==='family') container.append(el('span','budget-diff', t('同系列价格参考','Family price reference')));
    if (primary===row && role==='near' && row.cost<data.top.row.cost) {
      const saving=100*(1-row.cost/data.top.row.cost);
      const gap=(data.top.row.intelligenceIndex-row.intelligenceIndex).toFixed(2);
      const pct=saving<0.1?'<0.1%':(Math.floor(saving*10)/10).toFixed(1)+'%';
      container.append(el('span','budget-diff why-primary',
        t('比最高分低 '+gap+' 分，省 '+pct,gap+' pts below the top · save '+pct)));
    }
    if (primary && row !== primary) {
      const pointDelta = row.intelligenceIndex - primary.intelligenceIndex;
      const costDelta = row.cost - primary.cost;
      const detail = el('span', 'budget-diff');
      const positive = costDelta > 0;
      const priceDelta = price(Math.abs(costDelta));
      const gap = Math.abs(pointDelta)<0.01?'<0.01':Math.abs(pointDelta).toFixed(2);
      detail.textContent = positive
        ? t('多花 ' + priceDelta + '，提高 ' + gap + ' 分', '+' + priceDelta + ' for +' + gap + ' points')
        : t('省 ' + priceDelta + '，降低 ' + gap + ' 分', 'Save ' + priceDelta + ' for −' + gap + ' points');
      container.append(detail);
    }
    container.title = t('在散点图上定位 ', 'Locate on the chart · ') + row.name;
    return container;
  }

  function floorLabel() {
    return currentFloor ? t('达标最低价','Lowest qualifying cost') : t('最低价','Lowest price');
  }

  function render({rows, cap, floor, language, key, presets, unit, priceGoal=false, maxFloor, timeline=false}) {
    // Zoom and pointer events do not change the shortlist.
    const signature = [key, language, cap, floor, unit, priceGoal, maxFloor, timeline, ...rows.map(r => r.id)].join('|');
    if (last === signature) return;
    last = signature;
    lang = language;
    currentCap = cap;
    highlighted=null;
    validation.hidden=true;
    currentFloor=floor;
    priceFirst=priceGoal;
    targets=floorPresets(rows,maxFloor);
    data = costSteps(rows, {cap, floor,priceFirst});
    get('#budgetTitle').textContent = t('选型助手', 'Shortlist');
    get('#budgetGoal').setAttribute('aria-label',t('选型目标','Choose by'));
    byBudget.textContent=t('按预算','Budget');
    byScore.textContent=t('按分数','Score floor');
    byBudget.setAttribute('aria-pressed',String(!priceFirst));
    byScore.setAttribute('aria-pressed',String(priceFirst));
    get('#budgetCostInput').hidden=priceFirst;
    get('#budgetScoreInput').hidden=!priceFirst;
    get('#budgetScoreLabel').textContent=t('最低分数','Score at least');
    scoreField.placeholder=t('不限','Any');
    scoreField.max=maxFloor;
    if (document.activeElement!==scoreField) scoreField.value=floor?String(floor):'';
    secondary.hidden=!(priceFirst?cap:floor);
    secondary.textContent=(priceFirst?t('预算 ≤ $','Budget ≤ $')+cap:t('分数 ≥ ','Score ≥ ')+floor)+'   ×';
    secondary.title=t('移除此限制','Remove this limit');
    get('#budgetLabel').textContent = unit;
    field.title=unit;
    scoreField.title=t('最低分数','Minimum score');
    byScore.title=t('按分数找最低价','Find the lowest cost meeting a score');
    field.placeholder = t('不限', 'No cap');
    if (document.activeElement !== field) field.value = cap ? amount(cap) : '';
    const group = get('#budgetPresets');
    group.setAttribute('aria-label', priceFirst?t('分数预设','Score presets'):t('常用预算', 'Budget presets'));
    const attr=priceFirst?'score':'cap';
    const focus = document.activeElement?.dataset?.[attr];
    group.replaceChildren(...(priceFirst?targets:presets).map(value => {
      const btn = el('button', '', value ? (priceFirst?String(value):'$' + value) : t('不限', 'Any'));
      btn.type = 'button';
      btn.dataset[attr] = String(value);
      btn.setAttribute('aria-pressed', String((priceFirst?floor:cap) === value));
      return btn;
    }));
    if (focus != null) group.querySelector('[data-'+attr+'="' + focus + '"]')?.focus({preventScroll: true});
    const first = data.choices[0]?.row;
    canFollow=!!(timeline && (priceFirst?floor:cap || first));
    history.hidden=!canFollow;
    history.textContent=priceFirst?t('历史最低价','Past costs'):
      cap?t('历史最高分','Past scores'):t('回看首选','Track pick');
    history.title=priceFirst?t('全榜 ≥ '+floor+' 分的历史最低价','Past costs for ≥ '+floor+' pts on the full board'):
      cap?t('全榜 $'+cap+' 预算的历史最高分','Past scores at $'+cap+' on the full board'):
        t('回看首选配置','Track first pick');
    compare.hidden = data.choices.length < 2;
    compare.textContent = t('对比 ' + data.choices.length + ' 项', 'Compare ' + data.choices.length);
    summary.textContent = first ? price(first.cost) + ' · ' + score(first) + t(' 分',' pts') + ' · ' + titleOf(first)
      : t('暂无符合条件的选项', 'No eligible options');
    get('#budgetScope').textContent = cap || floor ? t(data.within + ' 个符合', data.within + ' eligible')
      : t(data.count + ' 个候选', data.count + ' eligible');
    if (!first) {
      const text = data.minimum ? t('超出预算 '+price(data.minimum.row.cost-cap)+'。下方是满足其他条件的最低报价。', 'The cheapest qualifying price exceeds the budget by '+price(data.minimum.row.cost-cap)+'.')
        : t('当前筛选下没有可用选项。请调整搜索条件或分数门槛。', 'No available options. Try a different filter or score floor.');
      choices.replaceChildren(el('p', 'budget-empty', text));
      if (data.minimum) choices.append(suggestion({...data.minimum, role: 'min'}, null));
      tips.textContent = '';
      return;
    }
    choices.replaceChildren(...data.choices.map(entry => suggestion(entry, first)));
    const gap = String(POINT_GAP);
    tips.textContent = priceFirst
      ? t('在满足条件的配置中取最低价，同价取更高分。','Lowest qualifying cost, breaking ties by score.')
      : cap
      ? t('按预算内最高分选取。省钱项最多低 ' + gap + ' 分，升级项是再提高分数的最低价。', 'Best affordable score. Save within ' + gap + ' points, or see the least expensive upgrade.')
      : t('首选与最高分相差 ' + gap + ' 分以内的最低价。省钱项再让出最多 ' + gap + ' 分。', 'Cheapest within ' + gap + ' points of the top. The saving option allows up to ' + gap + ' more points.');
  }
  return {render, reset() {last = '';},
    primary:()=>data?.choices[0]?.row.id, highlight:()=>highlighted, ids: () => new Set((data?.choices || []).map(c => c.row.id))};
}
