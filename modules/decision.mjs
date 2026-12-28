import {nearestAffordable} from './task-scores.mjs?v=20261228-02';
import {paretoFrontier, valuePerDollar, sortRows} from '../chart-math.mjs?v=20261228-02';
import {rankScores} from './benchmarks.mjs?v=20261228-02';

export const POINT_GAP = 5;
export const validCap = value => Number.isFinite(value) && value >= 0 && value <= 1e6;
export const available = row => !row.deprecated && !row.isUnavailable;

// A frontier contains one lowest-cost representative of each useful step.
// In a tie prefer a stable ID, never the order a source happened to return.
export function floorPresets(rows, maxFloor) {
  const high = Math.max(0,...rows.filter(available).map(r=>Math.floor(r.intelligenceIndex)));
  const max = Math.min(high,maxFloor);
  if (!max) return [];
  const step = max >= 30 ? 5 : max >= 15 ? 2 : 1;
  const end = Math.floor(max/step)*step;
  return Array.from({length:5}, (_,i)=>end-step*(4-i)).filter(v=>v>0);
}

export function costSteps(rows, {cap = 0, floor = 0, priceFirst = false} = {}) {
  if (!validCap(cap) || !Number.isFinite(floor)) throw new RangeError('Invalid budget or score limit');
  const pool = rows.filter(row => available(row) && Number.isFinite(row.cost) && row.cost > 0
    && Number.isFinite(row.intelligenceIndex) && row.intelligenceIndex >= floor);
  const steps = paretoFrontier(pool);
  const ranks = rankScores(pool);
  const top = steps.at(-1);
  const affordable = cap ? steps.filter(row => row.cost <= cap) : steps;
  const best = affordable.at(-1);
  const wrap = row => row ? {row, rank: ranks.get(row.id).rank} : null;
  if (!best) return {count: pool.length, within: 0, minimum: wrap(steps[0]), choices: []};
  if (priceFirst) {
    const primary=affordable[0];
    const choices=[{...wrap(primary),role:'lowest'}];
    // The first strictly stronger frontier step is the cheapest upgrade.
    // It can exceed the cap and is explicitly marked as such.
    const next=steps[1];
    if (next) choices.push({...wrap(next),role:cap && next.cost>cap?'next':'upgrade'});
    if (best!==next && best!==primary) choices.push({...wrap(best),role:cap?'best':'top'});
    return {
      count:pool.length, within:cap?pool.filter(row=>row.cost<=cap).length:pool.length,
      minimum:wrap(steps[0]),top:wrap(top),choices
    };
  }
  // With no budget, show the cheapest option within five points of the top.
  // With a limit, lead with the best affordable score. Always show actual
  // differences in cost and score, including a possible OVER-budget upgrade.
  const primary = cap ? best : nearestAffordable(steps, top, POINT_GAP);
  const cheaper = nearestAffordable(affordable, primary, POINT_GAP);
  const upgrade = cap ? steps.find(row => row.intelligenceIndex > primary.intelligenceIndex) : top;
  const choices = [{...wrap(primary), role: cap ? 'best' : 'near'}];
  if (cheaper && cheaper.cost < primary.cost) choices.push({...wrap(cheaper), role: 'save'});
  if (upgrade && upgrade.cost > primary.cost) choices.push({...wrap(upgrade), role: cap ? 'next' : 'top'});
  return {
    count: pool.length,
    within: cap ? pool.filter(row => row.cost <= cap).length : pool.length,
    minimum: wrap(steps[0]), top: wrap(top), choices
  };
}

// Feasibility is shared by table, pinned details, CSV and value curves.
// Tie order is deterministic but does not turn equal utilities into distinct ranks.
export function rankValue(rows, weight, floor, cap) {
  const eligible = rows.filter(available);
  const ranked = sortRows(eligible, 'valuePerDollar', 'desc', weight, floor, cap);
  const rankMap = new Map();
  let qualifiedCount = 0, champion = null, championValue = null, previous, rank;
  for (const row of ranked) {
    const value = valuePerDollar(row, weight, floor, cap);
    if (value === null) continue;
    qualifiedCount++;
    if (previous !== value) rank = qualifiedCount;
    previous = value;
    rankMap.set(row.id, {rank, value});
    if (!champion) { champion = row; championValue = value; }
  }
  return {rankMap, qualifiedCount, champion, championValue};
}

// Automatic selections respect the same visible cohort, score floor and API
// budget as the value table. User-selected rows may still span that boundary.
export function comparisonPool(rows, {minScore = 0, maxCost = 0} = {}) {
  return rows.filter(row => available(row) && row.intelligenceIndex >= minScore && (!maxCost || row.cost <= maxCost));
}

export function defaultCompareIds(rows, options = {}) {
  const pool = comparisonPool(rows, options);
  const byScore = sortRows(pool, 'intelligenceIndex', 'desc');
  if (!byScore.length) return [];
  const frontier = paretoFrontier(pool);
  const strong = byScore[0];
  const family = r => r.family?.slug || r.id;
  const picks = new Map();
  function add(row) {
    if (row && picks.size < 4) picks.set(row.id, row);
  }
  add(strong);
  add(nearestAffordable(frontier, strong, POINT_GAP));
  add(sortRows(pool, 'valuePerDollar', 'desc', options.valueWeight)[0]);
  add(byScore.find(r => r.isOpenWeights));
  for (const row of byScore) {
    if (![...picks.values()].some(p => family(p) === family(row))) add(row);
    if (picks.size === 4) break;
  }
  for (const row of byScore) {
    if (picks.size === 4) break;
    add(row);
  }
  return [...picks.keys()];
}

// The frontier may contain fewer entries than the cap. Do not fill the
// remaining slots with dominated entries while labeling them as efficient.
export function frontierCompareIds(rows, limit = 8, options = {}) {
  const frontier = paretoFrontier(comparisonPool(rows, options)).reverse();
  if (limit <= 1) return limit === 1 && frontier.length ? [frontier[0].id] : [];
  if (frontier.length <= limit) return frontier.map(r => r.id);
  return Array.from({length:limit}, (_,i) => frontier[Math.round(i * (frontier.length - 1) / (limit - 1))].id);
}
