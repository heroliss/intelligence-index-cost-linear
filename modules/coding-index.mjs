// AA v2.1 labels the terminal dataset "Terminal-Bench v4" in its table.
// A newer component or an index revision requires an explicit adapter update.
const SUITES = [/^frontiercode(?:-aa)?\s+v?2\.0$/i, /^swe-atlas-qna$/i, /^terminal-bench\s+v?4(?:\.1)?$/i];

export function validateCodingScores(rows, version) {
  if (version !== '2.1') throw new Error('Unverified Coding Agent Index v' + version);
  for (const row of rows) {
    const parts = row.evalScores;
    if (!Array.isArray(parts) || parts.length !== SUITES.length ||
        !SUITES.every(suite => parts.some(p => suite.test(p?.name))) ||
        !parts.every(e => Number.isFinite(e.score) && e.score >= 0 && e.score <= 100)) {
      throw Error('Incomplete Coding Agent v2.1 components for ' + row.name);
    }
    const mean = parts.reduce((sum,e)=>sum + e.score / SUITES.length,0);
    if (!Number.isFinite(row.intelligenceIndex) || Math.abs(row.intelligenceIndex - mean) > .01) {
      throw Error('Coding Agent score mismatch for ' + row.name);
    }
  }
}
