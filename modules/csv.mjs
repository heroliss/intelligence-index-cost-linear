import {agentCosts} from './coding-index.mjs?v=20261228-02';
import {breakEvenTasks, subscriptionVerdict, valuePerDollar} from '../chart-math.mjs?v=20261228-02';
import {DECISION_COMPONENTS} from './decision-index.mjs?v=20261228-02';
import {FRONTIER_SUITES, rankScores} from './benchmarks.mjs?v=20261228-02';
import {costProfilesFor, supportsScenarios} from './workload.mjs?v=20261228-02';
import {available} from './decision.mjs?v=20261228-02';

export function escapeCsv(value) {
  if (value == null || typeof value === 'number' && !Number.isFinite(value)) return '';
  let str = String(value);
  // Third-party model names and creator fields are untrusted spreadsheet text.
  // Quoting alone does not stop a spreadsheet interpreting a formula.
  if (typeof value === 'string' && !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(str)
    && /^(?:[\p{White_Space}\p{Cc}\p{Cf}]*[+=@＝＋－＠-]|[\t\r\n])/u.test(str)) str = "'" + str;
  return /[",\n\r]/.test(str) ? '"' + str.replaceAll('"', '""') + '"' : str;
}

function evidence(key, row) {
  switch (key) {
    case 'models':
      return {
        MMMU_Pro_Pct:row.subscores?.mmmuPro, MLCR_LongCtx_Pct:row.subscores?.mlcr,
        Omniscience_Acc_Pct:row.subscores?.omniscience, Omniscience_Hallucination_Pct:row.subscores?.hallucination,
        LiveBench2_Overall:row.livebench?.overall, LiveBench2_CostUSD:row.livebench?.lbCost,
        LiveBenchMatch:row.livebench?.matchKind
      };
    case 'frontier':
      return {
        AA_OverallIndex:row.aaIndex, HardRankDelta:row.rankDelta,
        ...Object.fromEntries(FRONTIER_SUITES.map(s => [s.name + '_Pct',row.frontierScores?.[s.key]])),
        MLCR_Pct:row.frontierScores?.mlcr, IT_Bench_SRE_Pct:row.frontierScores?.itBenchSre,
        LiveBench2_Overall:row.livebench?.overall, LiveBenchMatch:row.livebench?.matchKind
      };
    case 'human-arena': {
      const a = row.arenaRaw || {};
      return {
        ArenaAI_ChatElo:a.chatElo, ChatVotes:a.chatVotes, ArenaAI_WebDevElo:a.webdevElo, WebDevVotes:a.webdevVotes,
        ArenaAI_DocElo:a.docElo, DocVotes:a.docVotes, DesignArena_WebElo:a.designWebElo, DesignVotes:a.designWebBattles,
        CoverageFraction:a.coverage, FamilyLevelMatches:a.familyMatches?.join(' | '),
        AA_GDPvalElo:a.gdpvalElo, AntiSlop_100MinusPercentile:row.humanScores?.antiSlop, AA3D_Elo:a.aa3dElo, Code2Video_Elo:a.code2videoElo
      };
    }
    case 'coding-agents': {
      const c = agentCosts(row);
      return {
        AgentHarness:row.agentName, BaseModel:row.modelName, BenchmarkMeanCostUSD:c.mean,
        CostP05_USD:c.p05, CostP25_USD:c.p25, CostP50_USD:c.p50, CostP75_USD:c.p75, CostP95_USD:c.p95,
        CacheHit_Pct:row.agentStats?.cacheHitRate
      };
    }
    case 'decisions':
      return {
        DecisionTask:row.decisionTask || 'overall', Provider:row.provider, Brier_Overall:row.brier,
        ...Object.fromEntries(DECISION_COMPONENTS.flatMap(({id}) => [
          [id + '_score',row.decisions?.[id]?.score], [id + '_USDper1k',row.decisions?.[id]?.cost],
          [id + '_seconds',row.decisions?.[id]?.timeSec]
        ]))
      };
    case 'cyber': return {SafetyRefusalPct:row.refusalRate};
    case 'media': {
      const task = row.mediaTask, stats = row.mediaStats?.[task];
      return {
        MediaTrack:row.mediaKind, Task:task, Elo:row.mediaRaw?.[task + 'Elo'], Elo_CI_Delta:stats?.ci,
        SourceRank:stats?.rank, SourceCount:stats?.count, Appearances:stats?.votes,
        RankLow:stats?.range?.[0], RankHigh:stats?.range?.[1]
      };
    }
    default: return {};
  }
}

export function chartCsv({key, rows, pool, state, snapshot, isStarred, rankMap, qualifiedCount, cutoff}) {
  const version = {
    models:snapshot.modelIndexVersion, frontier:snapshot.frontierVersion, 'human-arena':snapshot.preferenceVersion,
    'coding-agents':snapshot.codingAgentIndexVersion, decisions:snapshot.decisionVersion, media:snapshot.mediaVersion
  }[key];
  const profile = state.costProfile || 'benchmark';
  const tokens = profile === 'custom' ? state.tokens : costProfilesFor(key).find(p => p.id === profile);
  const tokenMode = supportsScenarios(key) && profile !== 'benchmark';
  const unit = key === 'media' ? {image:'image', video:'5 s clip', tts:'1000 characters'}[state.mediaTrack]
    : key === 'decisions' ? '1000 decisions' : tokenMode ? 'token request' : 'benchmark task';
  const scores = rankScores(pool.filter(available));
  function record(row) {
    const {valueWeight, minScore, maxCost, subFee, monthlyTasks} = state;
    const bill = subscriptionVerdict(row.cost, monthlyTasks, subFee);
    return {
      Name:row.name, Creator:row.creator?.name, Starred:isStarred(row) ? 'Yes' : '',
      Weights:row.isOpenWeights ? 'Open weights' : 'Not marked open', Effort:row.effort?.label,
      ReleaseDate:row.releaseDate, Available:available(row), ModelID:row.id,
      SnapshotUTC:snapshot.updatedAt, Chart:key, Version:version, ReleaseCutoff:cutoff,
      Axis:state.yLens || 'overall', Scenario:state.scenarioId || 'default',
      ScenarioWeights:state.scenarioWeights ? JSON.stringify(state.scenarioWeights) : '',
      Score_0_100:row.intelligenceIndex, ScoreRank:scores.get(row.id)?.rank, ScorePool:scores.size,
      CostPerUnitUSD:row.cost, CostUnit:unit, CostProfile:profile, TimeSec:row.timeSec, TimeStatistic:row.timeSec == null ? '' : row.mediaKind === 'tts' ? 'median' : 'mean',
      ...(supportsScenarios(key) ? {
        BenchmarkMeanCostUSD:row._baseCost ?? row.cost, InputUSDper1M:row.tokenRates?.input,
        OutputUSDper1M:row.tokenRates?.output, ContextLimit:row.tokenRates?.context,
        InputTokens:tokenMode ? tokens?.input : '', OutputTokens:tokenMode ? tokens?.output : ''
      } : {}),
      ReferenceName:row.axisEvidence?.rawName, ReferenceRank:row.axisEvidence?.rank, ReferenceCount:row.axisEvidence?.count,
      ReferenceScore:row.axisEvidence?.score ?? row.axisEvidence?.overall, ReferenceMatch:row.axisEvidence?.matchKind,
      ReferenceObservations:row.axisEvidence?.sessions ?? row.axisEvidence?.votes,
      ReferenceLower:row.axisEvidence?.interval?.[0], ReferenceUpper:row.axisEvidence?.interval?.[1],
      ...evidence(key,row),
      MinScore:minScore || '', BudgetUSD:maxCost || '', Weight:valueWeight,
      WeightedValue:valuePerDollar(row, valueWeight, minScore, maxCost),
      ValueRank:rankMap.get(row.id)?.rank, ValuePool:qualifiedCount, MonthlyFeeUSD:subFee, MonthlyUnits:monthlyTasks,
      BreakEvenUnits:breakEvenTasks(row.cost, subFee), EstMonthlyApiUSD:bill?.apiBill, SpendVsMonthlyFee:bill?.status
    };
  }
  const columns = Object.keys(record(rows[0] || {}));
  return [columns.map(escapeCsv).join(','), ...rows.map(row => {
    const values = record(row);
    return columns.map(column => escapeCsv(values[column])).join(',');
  })];
}
