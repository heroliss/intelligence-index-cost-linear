import {money} from './format.mjs?v=20261228-02';
import {costSteps, POINT_GAP, validCap} from './decision.mjs?v=20261228-02';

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

export function createBudgetPanel(root, {onSelect, onCompare, onCap}) {
  const get = sel => root.querySelector(sel);
  const field = get('#budgetAmount'), body = get('#budgetBody'), toggle = get('#budgetToggle');
  const choices = get('#budgetChoices'), compare = get('#budgetCompare');
  const summary = get('#budgetBrief'), tips = get('#budgetNote');
  let data = null, last = '', expanded = !compact.matches, currentCap = 0, lang;
  let t = (zh, en) => lang === 'en' ? en : zh;
  function show(open) {
    expanded = open;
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
      field.reportValidity();
      return;
    }
    field.setCustomValidity('');
    field.value = value ? amount(value) : '';
    if (value !== currentCap) onCap(value);
  }
  field.addEventListener('input', () => field.setCustomValidity(''));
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
    if (field.validity.badInput) return field.reportValidity();
    apply(field.value === '' ? 0 : Number(field.value));
  });
  get('#budgetPresets').addEventListener('click', event => {
    const btn = event.target.closest('[data-cap]');
    if (btn) apply(Number(btn.dataset.cap));
  });
  choices.addEventListener('click', event => {
    const id = event.target.closest('[data-select]')?.dataset.select;
    if (!id) return;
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
      near: t('接近最高分', 'Near the top'), best: t('预算内最高分', 'Best within budget'),
      save: t('更省钱', 'Lower cost'), next: t('下一级 · 超预算', 'Next step · over budget'),
      top: t('最高分', 'Highest score'), min: t('最低所需预算', 'Minimum budget')
    }[role];
    const line = el('span', 'budget-meta');
    line.append(el('span', '', label), el('span', 'budget-rank', '#' + rank));
    const name = el('span', 'budget-name', titleOf(row));
    const values = el('span', 'budget-values');
    values.append(el('b', '', score(row).toFixed(2)), el('span', 'budget-points', t('分', 'pts')),
      el('b', 'budget-cost', price(row.cost)));
    container.append(line, name, values);
    if (row.axisEvidence?.matchKind==='family') container.append(el('span','budget-diff', t('同系列价格参考','Family price reference')));
    if (primary && row !== primary) {
      const pointDelta = score(row) - score(primary);
      const costDelta = row.cost - primary.cost;
      const detail = el('span', 'budget-diff');
      const positive = costDelta > 0;
      const priceDelta = price(Math.abs(costDelta));
      const gap = Math.abs(pointDelta).toFixed(2);
      detail.textContent = positive
        ? t('多花 ' + priceDelta + '，提高 ' + gap + ' 分', '+' + priceDelta + ' for +' + gap + ' points')
        : t('省 ' + priceDelta + '，降低 ' + gap + ' 分', 'Save ' + priceDelta + ' for −' + gap + ' points');
      container.append(detail);
    }
    container.title = t('在散点图上定位 ', 'Locate on the chart · ') + row.name;
    return container;
  }

  function render({rows, cap, floor, language, key, presets, unit}) {
    // Zoom and pointer events do not change the shortlist.
    const signature = [key, language, cap, floor, unit, ...rows.map(r => r.id)].join('|');
    if (last === signature) return;
    last = signature;
    lang = language;
    currentCap = cap;
    data = costSteps(rows, {cap, floor});
    get('#budgetTitle').textContent = t('按预算选型', 'Budget shortlist');
    get('#budgetLabel').textContent = unit;
    field.placeholder = t('不限', 'No cap');
    if (document.activeElement !== field) field.value = cap ? amount(cap) : '';
    const group = get('#budgetPresets');
    group.setAttribute('aria-label', t('常用预算', 'Budget presets'));
    const focus = document.activeElement?.dataset?.cap;
    group.replaceChildren(...presets.map(value => {
      const btn = el('button', '', value ? '$' + value : t('不限', 'Any'));
      btn.type = 'button';
      btn.dataset.cap = String(value);
      btn.setAttribute('aria-pressed', String(cap === value));
      return btn;
    }));
    if (focus != null) group.querySelector('[data-cap="' + focus + '"]')?.focus({preventScroll: true});
    const first = data.choices[0]?.row;
    compare.hidden = data.choices.length < 2;
    compare.textContent = t('对比这 ' + data.choices.length + ' 个选项', 'Compare ' + data.choices.length + ' choices');
    summary.textContent = first ? price(first.cost) + ' · ' + titleOf(first)
      : t('暂无符合条件的选项', 'No eligible options');
    get('#budgetScope').textContent = cap ? t(data.within + ' 个符合预算', data.within + ' within budget')
      : t(data.count + ' 个候选', data.count + ' eligible');
    if (!first) {
      const text = data.minimum ? t('预算低于当前最低价格。', 'Budget is below the cheapest option.')
        : t('当前筛选下没有可用选项。请调整搜索条件或分数门槛。', 'No available options. Try a different filter or score floor.');
      choices.replaceChildren(el('p', 'budget-empty', text));
      if (data.minimum) choices.append(suggestion({...data.minimum, role: 'min'}, null));
      tips.textContent = '';
      return;
    }
    choices.replaceChildren(...data.choices.map(entry => suggestion(entry, first)));
    const gap = String(POINT_GAP);
    tips.textContent = cap
      ? t('按预算内最高分选取。省钱项最多低 ' + gap + ' 分，升级项是再提高分数的最低价。', 'Best affordable score. Save within ' + gap + ' points, or see the least expensive upgrade.')
      : t('首选与最高分相差 ' + gap + ' 分以内的最低价。省钱项再让出最多 ' + gap + ' 分。', 'Cheapest within ' + gap + ' points of the top. The saving option allows up to ' + gap + ' more points.');
  }
  return {render, reset() {last = '';}, ids: () => new Set((data?.choices || []).map(c => c.row.id))};
}
