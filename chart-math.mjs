// Shared by the renderer and regression checks. View domains use linear data units.
export function niceStep(span, count = 8) {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / count, power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].find(n => n * power >= raw) * power;
}

export function ticks(min, max, count = 8) {
  const step = niceStep(max - min, count), result = [];
  for (let n = Math.ceil((min - step * 1e-8) / step); n * step <= max + step * 1e-8; n++) {
    result.push(Number((n * step).toPrecision(12)));
    if (result.length > 100) break;
  }
  return result;
}

export function paretoFrontier(rows, xOf = d => d.cost) {
  let best = -Infinity;
  return [...rows]
    .filter(row => Number.isFinite(xOf(row)) && xOf(row) >= 0 && Number.isFinite(row.intelligenceIndex))
    .sort((a, b) => xOf(a) - xOf(b) || b.intelligenceIndex - a.intelligenceIndex ||
      (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
    .filter(row => {
      if (row.intelligenceIndex <= best) return false;
      best = row.intelligenceIndex;
      return true;
    });
}

export function paretoFrontiersByGroup(rows, groupOf = null, xOf = d => d.cost) {
  if (typeof groupOf !== 'function') {
    const single = paretoFrontier(rows, xOf);
    return single.length ? [{key: 'all', points: single}] : [];
  }
  const buckets = new Map();
  for (const row of rows) {
    const k = groupOf(row) || 'default';
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(row);
  }
  if (buckets.size <= 1) {
    const single = paretoFrontier(rows, xOf);
    return single.length ? [{key: [...buckets.keys()][0] || 'all', points: single}] : [];
  }
  const groups = [];
  for (const [key, list] of buckets.entries()) {
    const pts = paretoFrontier(list, xOf);
    if (pts.length) groups.push({key, points: pts});
  }
  return groups;
}

export function dataBounds(rows, xOf = d => d.cost) {
  const xs = rows.map(xOf).filter(v => Number.isFinite(v) && v >= 0);
  const rawMaxX = xs.length ? Math.max(...xs) : 1;
  const maxX = rawMaxX > 0 ? rawMaxX : 1;
  const maxY = Math.max(1, ...rows.map(d => d.intelligenceIndex));
  const minY = Math.min(0, ...rows.map(d => d.intelligenceIndex));
  const y = minY < 0 ? Math.floor(minY / 5) * 5 - 2 : 0;
  return {x: 0, y, width: maxX * 1.08, height: Math.ceil(maxY / 5) * 5 - y};
}

// Give high, tightly grouped results space without cutting off a single score.
// Full zero-based bounds remain available through Fit all and shared views.
export function focusedBounds(rows, bounds, width = bounds.width, xOf = row => row.cost) {
  // Prices, latencies and the cohort can change between releases. Treat the
  // preset as a starting point, never as a cutoff that hides most or all rows.
  const xs = rows.map(xOf).filter(v => Number.isFinite(v) && v >= 0).sort((a,b)=>a-b);
  const target = xs[Math.ceil(xs.length * .75) - 1] ?? 0;
  const span = Number.isFinite(width) && width > 0 ? Math.max(width,target * 1.04) : bounds.width;
  const min = Math.min(...rows.map(row => row.intelligenceIndex));
  const top = bounds.y + bounds.height;
  const floor = Math.floor((min - 4) / 5) * 5;
  const y = rows.length >= 3 && min > 32 && floor > top * 0.32
    ? Math.max(bounds.y, Math.min(floor, top - 20)) : bounds.y;
  return {...bounds, y, height: top - y, width:Math.min(bounds.width, span)};
}

export function effortTrajectories(rows, xOf = d => d.cost) {
  const groups = new Map();
  for (const row of rows) {
    const slug = row?.family?.slug;
    const xVal = xOf(row);
    if (!slug || !row?.effort || !Number.isFinite(xVal) || xVal < 0 || !Number.isFinite(row.intelligenceIndex)) continue;
    if (!groups.has(slug)) {
      groups.set(slug, {slug, name: row.family.name || slug, creator: row.creator, points: []});
    }
    groups.get(slug).points.push(row);
  }
  const trajectories = [];
  for (const group of groups.values()) {
    if (group.points.length < 2) continue;
    group.points.sort((a, b) => (a.effort.level - b.effort.level) || (xOf(a) - xOf(b)) || a.id.localeCompare(b.id));
    trajectories.push(group);
  }
  return trajectories;
}

export function clampView(view, bounds) {
  const width = Math.max(bounds.width / 300, Math.min(bounds.width * 1.15, view.width));
  const height = Math.max(bounds.height / 80, Math.min(bounds.height * 1.1, view.height));
  return {
    width,
    height,
    x: Math.max(0, Math.min(Math.max(0, bounds.width - width), view.x)),
    y: Math.max(bounds.y, Math.min(Math.max(bounds.y, bounds.y + bounds.height - height), view.y))
  };
}

export function pointerZoomView(view, bounds, axis, factor, anchorRatio = 0.5) {
  const ratio = Number.isFinite(anchorRatio) ? Math.max(0, Math.min(1, anchorRatio)) : 0.5;
  const next = {...view};
  if (axis === 'x' || axis === 'xy') {
    const anchorX = view.x + ratio * view.width;
    const width = Math.max(bounds.width / 300, Math.min(bounds.width * 1.15, view.width * factor));
    next.width = width;
    next.x = anchorX - ratio * width;
  }
  if (axis === 'y' || axis === 'xy') {
    const yRatio = axis === 'xy' && arguments.length > 5 && Number.isFinite(arguments[5])
      ? Math.max(0, Math.min(1, arguments[5]))
      : ratio;
    const anchorY = view.y + yRatio * view.height;
    const height = Math.max(bounds.height / 80, Math.min(bounds.height * 1.1, view.height * factor));
    next.height = height;
    next.y = anchorY - yRatio * height;
  }
  return clampView(next, bounds);
}

export function validRows(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('缺少有效图表数据 / Missing chart data');
  const ids = new Set();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || ids.has(row.id) || typeof row.name !== 'string' || !row.name.trim() || !Number.isFinite(row.cost) || row.cost < 0 || !Number.isFinite(row.intelligenceIndex)) {
      throw new Error('数据格式校验失败 / Invalid chart data');
    }
    ids.add(row.id);
  }
  return rows;
}

const tableCollator = new Intl.Collator('zh-CN', {numeric: true, sensitivity: 'base'});

// Constant elasticity preference. A relative gain g justifies (1+g)^α times
// the price. This is a user setting, independent of success probabilities.
export const VALUE_WEIGHT = Object.freeze({
  min: 0,
  max: 25,
  step: 0.1,
  default: 3,
  anchor: 50
});

export const MIN_SCORE = Object.freeze({
  min: 0,
  max: 95,
  step: 1,
  default: 0
});

export const MAX_COST_PRESETS = Object.freeze([0, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]);

export const VALUE_PRESETS = Object.freeze([
  Object.freeze({value: 0, id: 'cost', zh: '纯成本', en: 'Cost only'}),
  Object.freeze({value: 1, id: 'linear', zh: '线性', en: 'Linear'}),
  Object.freeze({value: 3, id: 'balanced', zh: '常用', en: 'Default'}),
  Object.freeze({value: 6, id: 'mainstream', zh: '重分数', en: 'Quality'}),
  Object.freeze({value: 10, id: 'flagship', zh: '高权重', en: 'High'}),
  Object.freeze({value: 22, id: 'sota', zh: '极高', en: 'Very high'})
]);

export const SUBSCRIPTION_TIERS = Object.freeze([
  Object.freeze({price: 20, id: 'pro', zh: '$20', en: '$20'}),
  Object.freeze({price: 100, id: 'max', zh: '$100', en: '$100'}),
  Object.freeze({price: 200, id: 'ultra', zh: '$200', en: '$200'})
]);

export const MONTHLY_USAGE = Object.freeze({
  minTasks: 1,
  maxTasks: 1000,
  defaultModelTasks: 60,
  defaultAgentTasks: 30,
  minFee: 0.01,
  maxFee: 1000,
  defaultFee: 20
});

export const TASK_VOLUME_PRESETS = Object.freeze([
  Object.freeze({tasks: 15, zh: '轻度 15', en: 'Light 15'}),
  Object.freeze({tasks: 60, zh: '日常 60', en: 'Daily 60'}),
  Object.freeze({tasks: 180, zh: '高频 180', en: 'Heavy 180'}),
  Object.freeze({tasks: 450, zh: '重度 450', en: 'Intense 450'})
]);

function validateValueWeight(weight) {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < VALUE_WEIGHT.min || weight > VALUE_WEIGHT.max) {
    throw new RangeError(`Value weight must be a finite number between ${VALUE_WEIGHT.min} and ${VALUE_WEIGHT.max}`);
  }
}

function validateMinScore(minScore) {
  if (typeof minScore !== 'number' || !Number.isFinite(minScore) || minScore < MIN_SCORE.min || minScore > MIN_SCORE.max) {
    throw new RangeError(`Minimum score must be a finite number between ${MIN_SCORE.min} and ${MIN_SCORE.max}`);
  }
}

function validateMaxCost(maxCost) {
  if (typeof maxCost !== 'number' || !Number.isFinite(maxCost) || maxCost < 0) {
    throw new RangeError('Maximum cost cap must be a non-negative finite number');
  }
}

export function capabilityUtility(score, weight = VALUE_WEIGHT.default) {
  validateValueWeight(weight);
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) return null;
  if (weight === 0) return VALUE_WEIGHT.anchor;
  if (weight === 1) return score || 0;
  if (score === 0) return 0;
  const utility = VALUE_WEIGHT.anchor * (score / VALUE_WEIGHT.anchor) ** weight;
  return Number.isFinite(utility) ? utility : null;
}

export function valuePerDollar(row, weight = VALUE_WEIGHT.default, minScore = MIN_SCORE.default, maxCost = 0) {
  validateValueWeight(weight);
  validateMinScore(minScore);
  validateMaxCost(maxCost);
  if (row?.isUnavailable || row?.deprecated) return null;
  const score = row?.intelligenceIndex, cost = row?.cost;
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || typeof cost !== 'number' || !Number.isFinite(cost) || cost <= 0) return null;
  if (minScore > 0 && score < minScore) return null;
  if (maxCost > 0 && cost > maxCost) return null;
  if (score === 0 && weight !== 0) return 0;
  // Preserve the original ratio bit-for-bit at weight 1.
  if (weight === 1) {
    const linear = score / cost;
    return Number.isFinite(linear) ? (linear === 0 ? 0 : linear) : null;
  }
  const utility = capabilityUtility(score, weight);
  if (utility === null) return null;
  const value = utility / cost;
  return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
}

export function isoValueCost(score, targetValue, weight = VALUE_WEIGHT.default) {
  validateValueWeight(weight);
  if (typeof targetValue !== 'number' || !Number.isFinite(targetValue) || targetValue <= 0) return null;
  const utility = capabilityUtility(score, weight);
  if (utility === null) return null;
  const cost = utility / targetValue;
  return Number.isFinite(cost) ? cost : null;
}

export function breakEvenTasks(costPerTask, monthlyFee = MONTHLY_USAGE.defaultFee) {
  if (typeof monthlyFee !== 'number' || !Number.isFinite(monthlyFee) || monthlyFee <= 0) {
    throw new RangeError('Monthly subscription fee must be a positive finite number');
  }
  if (typeof costPerTask !== 'number' || !Number.isFinite(costPerTask) || costPerTask <= 0) return null;
  const tasks = monthlyFee / costPerTask;
  return Number.isFinite(tasks) ? tasks : null;
}

export function monthlyApiBill(costPerTask, monthlyTasks) {
  if (typeof monthlyTasks !== 'number' || !Number.isFinite(monthlyTasks) || monthlyTasks < 0) {
    throw new RangeError('Monthly task count must be a non-negative finite number');
  }
  if (typeof costPerTask !== 'number' || !Number.isFinite(costPerTask) || costPerTask < 0) return null;
  const bill = costPerTask * monthlyTasks;
  return Number.isFinite(bill) ? (bill === 0 ? 0 : bill) : null;
}

export function subscriptionVerdict(costPerTask, monthlyTasks, monthlyFee = MONTHLY_USAGE.defaultFee) {
  const apiBill = monthlyApiBill(costPerTask, monthlyTasks);
  const breakeven = breakEvenTasks(costPerTask, monthlyFee);
  if (apiBill === null || breakeven === null) return null;
  const delta = apiBill - monthlyFee;
  const ratio = apiBill / monthlyFee;
  const status = ratio < 0.95 ? 'below-fee' : ratio > 1.05 ? 'above-fee' : 'near-fee';
  return {apiBill, monthlyFee, breakeven, delta, ratio, status};
}

export function validRelease(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const ms = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date;
}

export function shiftMonthsIso(date, months) {
  if (!validRelease(date) || !Number.isSafeInteger(months)) return null;
  const [year, month, day] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  const shifted = new Date(Date.UTC(year, month + months - 1, Math.min(day, lastDay)));
  return Number.isFinite(shifted.getTime()) ? shifted.toISOString().slice(0, 10) : null;
}

// Both cohorts use today's snapshot. Missing release dates cannot be assigned to either cohort.
export function releaseCohortSummary(rows, cutoffDate) {
  if (!validRelease(cutoffDate)) return null;
  const dated = rows.filter(row => validRelease(row.releaseDate) && Number.isFinite(row.intelligenceIndex)
    && Number.isFinite(row.cost) && row.cost > 0 && !row.deprecated && !row.isUnavailable);
  const past = dated.filter(row => row.releaseDate <= cutoffDate);
  const pastFrontier = paretoFrontier(past);
  const currentFrontier = paretoFrontier(dated);
  const pastMaxScore = pastFrontier.at(-1)?.intelligenceIndex ?? null;
  const milestone = pastMaxScore == null ? null : Math.floor(pastMaxScore / 5) * 5;
  const minimum = frontier => milestone == null ? null
    : frontier.find(row => row.intelligenceIndex >= milestone)?.cost ?? null;
  return {
    cutoffDate, pastCount: past.length, totalCount: dated.length,
    pastFrontier, currentFrontier, pastMaxScore, milestone,
    currentMaxScore: currentFrontier.at(-1)?.intelligenceIndex ?? null,
    pastMinCost: minimum(pastFrontier), currentMinCost: minimum(currentFrontier)
  };
}

export function cascadingRouteSummary(fastRow, strongRow, fastShare = 0.8, monthlyTasks = MONTHLY_USAGE.defaultModelTasks) {
  if (typeof fastShare !== 'number' || !Number.isFinite(fastShare) || fastShare < 0 || fastShare > 1) {
    throw new RangeError('Fast model share must be between 0 and 1');
  }
  if (typeof monthlyTasks !== 'number' || !Number.isFinite(monthlyTasks) || monthlyTasks < 0) {
    throw new RangeError('Monthly task count must be non-negative');
  }
  if (!fastRow || !strongRow || !Number.isFinite(fastRow.cost) || fastRow.cost < 0 || !Number.isFinite(strongRow.cost) || strongRow.cost < 0) {
    return null;
  }
  const strongShare = 1 - fastShare;
  const blendedCost = fastRow.cost * fastShare + strongRow.cost * strongShare;
  const blendedScore = fastRow.intelligenceIndex * fastShare + strongRow.intelligenceIndex * strongShare;
  const savingsVsStrong = strongRow.cost > 0 ? (strongRow.cost - blendedCost) / strongRow.cost : 0;
  return {
    fastShare,
    strongShare,
    blendedCost,
    blendedScore,
    savingsVsStrong,
    monthlyBlendedBill: blendedCost * monthlyTasks,
    monthlyStrongBill: strongRow.cost * monthlyTasks
  };
}

export function zoomedAxisScale(values, {minSpan = 5, padRatio = 0.14, clampMin = 0, clampMax = 100} = {}) {
  const finite = (Array.isArray(values) ? values : []).filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!finite.length) {
    return {min: clampMin, max: clampMax, span: Math.max(1, clampMax - clampMin), minVal: null, maxVal: null, leaderGap: null};
  }
  const sorted = [...finite].sort((a, b) => a - b);
  const minVal = sorted[0], maxVal = sorted.at(-1);
  const leaderGap = sorted.length >= 2 ? sorted.at(-1) - sorted.at(-2) : null;
  const effSpan = Math.max(minSpan, maxVal - minVal);
  const totalSpan = Math.min(clampMax - clampMin, effSpan * (1 + padRatio * 2));
  const mid = (minVal + maxVal) / 2;
  let lo = mid - totalSpan / 2, hi = mid + totalSpan / 2;
  if (lo < clampMin) {
    hi = Math.min(clampMax, hi + (clampMin - lo));
    lo = clampMin;
  }
  if (hi > clampMax) {
    lo = Math.max(clampMin, lo - (hi - clampMax));
    hi = clampMax;
  }
  return {min: lo, max: hi, span: Math.max(1e-6, hi - lo), minVal, maxVal, leaderGap};
}

export function zoomedRadarBounds(values) {
  const finite = (Array.isArray(values) ? values : []).filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!finite.length) return {scaleMin: 0, scaleMax: 100, innerRatio: 0};
  const sorted = [...finite].sort((a, b) => a - b);
  const maxV = sorted.at(-1);
  const qIdx = Math.floor(sorted.length * 0.18);
  const focusRawMin = sorted.length >= 8 && (sorted[qIdx] - sorted[0]) > 16 ? sorted[qIdx] : sorted[0];
  const scaleMax = Math.min(100, Math.max(25, Math.ceil((maxV + 2) / 5) * 5));
  const pad = Math.max(3, (maxV - focusRawMin) * 0.18);
  const rawFloor = Math.floor((focusRawMin - pad) / 5) * 5;
  const scaleMin = Math.max(0, Math.min(scaleMax - 10, rawFloor));
  if (scaleMin < 15) {
    return {scaleMin: 0, scaleMax: Math.min(100, Math.max(60, Math.ceil(Math.max(40, maxV) / 20) * 20)), innerRatio: 0};
  }
  return {scaleMin, scaleMax, innerRatio: 0.18};
}

export function radarRadiusRatio(val, scaleMin = 0, scaleMax = 100, innerRatio = 0) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  if (scaleMin <= 0 || innerRatio <= 0) return Math.max(0, Math.min(1, val / Math.max(1e-6, scaleMax)));
  if (val >= scaleMin) {
    return innerRatio + (1 - innerRatio) * Math.min(1, (val - scaleMin) / Math.max(1e-6, scaleMax - scaleMin));
  }
  return 0.04 + (innerRatio - 0.04) * Math.max(0, val / scaleMin);
}

export {
  SCENARIO_PILLARS, SCENARIO_PRESETS, COST_PROFILES, computeScenarioScore, simulateWorkloadCost
} from './modules/workload.mjs?v=20261228-02';

export function sortRows(rows, key, direction = 'asc', weight = VALUE_WEIGHT.default, minScore = MIN_SCORE.default, maxCost = 0) {
  validateValueWeight(weight);
  validateMinScore(minScore);
  validateMaxCost(maxCost);
  if (!['name', 'creator', 'intelligenceIndex', 'cost', 'timeSec', 'valuePerDollar'].includes(key)) throw new RangeError(`Unknown table sort key: ${key}`);
  if (direction !== 'asc' && direction !== 'desc') throw new RangeError(`Unknown table sort direction: ${direction}`);
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let primary;
    if (key === 'valuePerDollar') {
      const aValue = valuePerDollar(a, weight, minScore, maxCost), bValue = valuePerDollar(b, weight, minScore, maxCost);
      // Disqualified or missing ratios are not infinite bargains; keep them last in either direction.
      if ((aValue === null) !== (bValue === null)) return aValue === null ? 1 : -1;
      primary = aValue === null ? 0 : aValue - bValue;
      if (primary === 0 && aValue !== null && a.intelligenceIndex !== b.intelligenceIndex) {
        return b.intelligenceIndex - a.intelligenceIndex;
      }
    } else if (key === 'timeSec') {
      const aTime = typeof a.timeSec === 'number' && Number.isFinite(a.timeSec) && a.timeSec > 0 ? a.timeSec : null;
      const bTime = typeof b.timeSec === 'number' && Number.isFinite(b.timeSec) && b.timeSec > 0 ? b.timeSec : null;
      if ((aTime === null) !== (bTime === null)) return aTime === null ? 1 : -1;
      primary = aTime === null ? 0 : aTime - bTime;
    } else {
      primary = key === 'cost' || key === 'intelligenceIndex'
        ? a[key] - b[key]
        : tableCollator.compare(key === 'creator' ? a.creator?.name || 'Other' : a.name, key === 'creator' ? b.creator?.name || 'Other' : b.name);
    }
    const byName = tableCollator.compare(a.name, b.name);
    const aId = String(a.id), bId = String(b.id);
    // Tie ordering stays ascending when the primary direction is reversed.
    return primary * sign || byName || (aId < bId ? -1 : aId > bId ? 1 : 0);
  });
}
