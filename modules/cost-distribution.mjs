import {COST_QUANTILES, agentCosts} from './coding-index.mjs?v=20261228-02';
import {money} from './format.mjs?v=20261228-02';
import {ticks} from '../chart-math.mjs?v=20261228-02';

export function renderAgentCosts(container, selectedRows, {node, html, t, compareColor, compactMoney}) {
  const distributions = selectedRows.map(agentCosts);
  const maxDollar = Math.max(...distributions.flatMap(c => Object.values(c).filter(Number.isFinite)), 1e-9) * 1.06;
  const rowStep = selectedRows.length > 5 ? 32 : 38;
  const svgH = 30 + selectedRows.length * rowStep;
  const x0 = 166, x1 = 448;
  const mapX = v => x0 + (Math.max(0, v) / maxDollar) * (x1 - x0);
  const wSvg = node('svg', {class: 'whisker-svg', viewBox: `0 0 460 ${svgH}`, role: 'img', 'aria-label': t('单任务成本分位数箱线图', 'Cost percentiles box-and-whisker chart')});

  for (const tk of ticks(0, maxDollar, 5)) {
    const tx = mapX(tk);
    wSvg.append(
      node('line', {x1: tx, x2: tx, y1: 6, y2: svgH - 20, stroke: 'var(--grid)', 'stroke-width': 1}),
      node('text', {x: tx, y: svgH - 5, 'text-anchor': 'middle', fill: 'var(--muted)', 'font-size': '11'}, compactMoney(tk))
    );
  }

  selectedRows.forEach((row, idx) => {
    const sc = compareColor(idx);
    const cy = 20 + idx * rowStep;
    const rawName = (row.shortName || row.name)
      .replace(/^Antigravity CLI\s*-\s*/i, 'Antigravity · ')
      .replace(/^Kimi Code CLI\s*-\s*/i, 'Kimi CLI · ')
      .replace(/^Devin Fusion CLI\s*-\s*/i, 'Devin CLI · ')
      .replace(/^DeepSeek Harness\s*-\s*/i, 'DS Harness · ')
      .replace(/\s+-\s+/, ' · ');
    const short = rawName.length > 24 ? `${rawName.slice(0, 23).trimEnd()}…` : rawName;
    const g = node('g');
    g.append(node('text', {x: x0 - 8, y: cy + 4, 'text-anchor': 'end', fill: 'var(--ink)', 'font-size': '11'}, short));
    const c = distributions[idx];
    const label = [row.name, t('平均成本 ', 'Mean ') + money(c.mean),
      ...COST_QUANTILES.map(key => key.toUpperCase() + ' ' + money(c[key]))].join(' · ');
    g.append(node('title', {}, label));
    if (c.p05 != null && c.p95 != null) {
      for (const x of [mapX(c.p05), mapX(c.p95)]) {
        g.append(node('line', {x1:x,x2:x,y1:cy - 5,y2:cy + 5,stroke:sc,'stroke-width':1.5}));
      }
      g.append(node('line', {x1:mapX(c.p05), x2:mapX(c.p95), y1:cy, y2:cy, stroke:sc,'stroke-width':1.5}));
    }
    if (c.p25 != null && c.p75 != null) {
      g.append(node('rect', {x:mapX(c.p25), y:cy - 8, width:Math.max(1,mapX(c.p75) - mapX(c.p25)), height:16,
        rx:3, fill:sc, 'fill-opacity':0.24, stroke:sc, 'stroke-width':1.5}));
    }
    if (c.p50 != null) {
      g.append(node('line', {x1:mapX(c.p50), x2:mapX(c.p50), y1:cy - 8, y2:cy + 8, stroke:sc,'stroke-width':2.5}));
    }
    const xm = mapX(c.mean);
    g.append(node('polygon', {
      points: `${xm},${cy - 5} ${xm + 5},${cy} ${xm},${cy + 5} ${xm - 5},${cy}`,
      fill: 'var(--ink)',
      stroke: sc,
      'stroke-width': 1.4
    }));
    wSvg.append(g);
  });
  container.append(
    wSvg,
    html('p', t('◆ 为实测均价，竖线为中位数，方框为 P25–P75，须线为 P05–P95。缺失的区间留空。', '◆ Mean · Line P50 · Box P25–P75 · Whiskers P05–P95. Missing ranges are omitted.'), 'anatomy-note')
  );
}
