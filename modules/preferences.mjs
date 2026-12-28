// Site-defined preference index. Only human preference tables contribute.
// The source population, including entries without an AA price, is the reference.
export const PREFERENCE_VERSION = '2.0';
export const PREFERENCE_WEIGHTS = Object.freeze({chatVibe: 0.4, webdev: 0.3, pureVisual: 0.3});
export const DESIGN_WEIGHTS = Object.freeze({website: 0.5, uicomponent: 0.2, dataviz: 0.1, gamedev: 0.1, svg: 0.1});
export const SAMPLE_PRIOR = 100;

// An editorial small-sample adjustment, not a statistical confidence interval.
export function sampleAdjusted(percentile, count) {
  if (!Number.isFinite(percentile) || !Number.isFinite(count) || count <= 0) return null;
  return Number((50 + (percentile - 50) * count / (count + SAMPLE_PRIOR)).toFixed(2));
}

export function weightedMean(scores, weights) {
  let total = 0, coverage = 0;
  for (const [key, weight] of Object.entries(weights)) {
    const score = scores[key];
    if (!Number.isFinite(score)) continue;
    if (score < 0 || score > 100) throw new Error('Invalid percentage for ' + key);
    total += weight * score;
    coverage += weight;
  }
  return {value: coverage ? Number((total / coverage).toFixed(2)) : null, coverage: Number(coverage.toFixed(4))};
}

export function preferenceScore(scores) {
  const {value, coverage} = weightedMean(scores, PREFERENCE_WEIGHTS);
  return {
    value: coverage ? Number((50 + coverage * (value - 50)).toFixed(2)) : null,
    coverage
  };
}
