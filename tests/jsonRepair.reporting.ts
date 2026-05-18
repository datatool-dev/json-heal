import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { type JsonRepairCase } from "./jsonRepair.types.ts";

export type EngineName = "ours" | "jsonrepair";

export type Evaluation = {
  engine: EngineName;
  parsed: boolean;
  matchesExpected: boolean;
  score: number;
  unsafeRepair: boolean;
  invalidOutput: boolean;
  semanticMismatch: boolean;
  safeFailure: boolean;
  summary: string;
};

export type EvaluatedCase = {
  testCase: JsonRepairCase;
  ours: Evaluation;
  baseline: Evaluation;
};

export type Aggregate = {
  totalCases: number;
  correct: number;
  totalScore: number;
  llmScore: number;
  llmTotal: number;
  unsafeRepairs: number;
  invalidOutputs: number;
  semanticMismatches: number;
  safeFailures: number;
  regressionCount: number;
  fixtureCases: number;
  generatedCases: number;
  realWorldCases: number;
  syntheticCases: number;
  realWorldCorrect: number;
  realWorldTotal: number;
  llmCorrect: number;
  validJsonTotal: number;
};

type BenchmarkArtifacts = {
  historyEntry: Record<string, unknown>;
  currentRun: Record<string, unknown>;
  marketingSummary: string;
};

const ARTIFACT_ROOT = new URL("../artifacts/json-repair/", import.meta.url);

function ratio(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return Number((numerator / denominator).toFixed(4));
}

function asPercent(value: number | null): string {
  if (value === null) return "n/a";
  return `${(value * 100).toFixed(1)}%`;
}

function getGitCommit(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8"
    }).trim();
  } catch {
    return "unknown";
  }
}

function groupWinningCategories(results: EvaluatedCase[]): { wins: string[]; losses: string[] } {
  const categoryScores = new Map<string, { ours: number; baseline: number }>();

  for (const result of results) {
    const current = categoryScores.get(result.testCase.category) ?? { ours: 0, baseline: 0 };
    current.ours += result.ours.score;
    current.baseline += result.baseline.score;
    categoryScores.set(result.testCase.category, current);
  }

  const wins: string[] = [];
  const losses: string[] = [];

  for (const [category, score] of categoryScores.entries()) {
    if (score.ours > score.baseline) wins.push(category);
    if (score.ours < score.baseline) losses.push(category);
  }

  return { wins: wins.sort(), losses: losses.sort() };
}

function createArtifacts(results: EvaluatedCase[], ours: Aggregate, baseline: Aggregate): BenchmarkArtifacts {
  const timestamp = new Date().toISOString();
  const commit = getGitCommit();
  const headToHeadWins = results.filter((result) => result.ours.score > result.baseline.score);
  const headToHeadLosses = results.filter((result) => result.ours.score < result.baseline.score);
  const llmCases = results.filter((result) => result.testCase.llmStyle);
  const realWorldCases = results.filter((result) => result.testCase.fixturePath?.startsWith("real-world/"));
  const safeFailureCases = results.filter((result) => result.testCase.expectFailure);
  const categorySplit = groupWinningCategories(results);

  const repairAccuracyRate = ratio(ours.correct, ours.totalCases);
  const safeFailureRate = ratio(ours.safeFailures, safeFailureCases.length);
  const unsafeRepairRate = ratio(ours.unsafeRepairs, ours.totalCases);
  const llmSuccessRate = ratio(ours.llmCorrect, ours.llmTotal);
  const realWorldSuccessRate = ratio(ours.realWorldCorrect, ours.realWorldTotal);
  const baselineDelta = ours.totalScore - baseline.totalScore;

  const historyEntry = {
    timestamp,
    commit,
    corpus: {
      totalCases: ours.totalCases,
      fixtureCases: ours.fixtureCases,
      generatedCases: ours.generatedCases,
      realWorldCases: ours.realWorldCases,
      syntheticCases: ours.syntheticCases,
      llmCases: ours.llmTotal,
      safeFailureCases: safeFailureCases.length
    },
    ours: {
      correctRepairs: ours.correct - ours.safeFailures,
      correctTotal: ours.correct,
      correctSafeFailures: ours.safeFailures,
      totalScore: ours.totalScore,
      llmScore: ours.llmScore,
      llmTotal: ours.llmTotal,
      unsafeRepairs: ours.unsafeRepairs,
      validButWrong: ours.semanticMismatches,
      invalidOutputs: ours.invalidOutputs,
      regressions: ours.regressionCount
    },
    jsonrepair: {
      correctRepairs: baseline.correct - baseline.safeFailures,
      correctTotal: baseline.correct,
      correctSafeFailures: baseline.safeFailures,
      totalScore: baseline.totalScore,
      llmScore: baseline.llmScore,
      llmTotal: baseline.llmTotal,
      unsafeRepairs: baseline.unsafeRepairs,
      validButWrong: baseline.semanticMismatches,
      invalidOutputs: baseline.invalidOutputs
    },
    headToHead: {
      wins: headToHeadWins.length,
      losses: headToHeadLosses.length,
      winCaseIds: headToHeadWins.map((result) => result.testCase.id),
      lossCaseIds: headToHeadLosses.map((result) => result.testCase.id),
      wonCategories: categorySplit.wins,
      lostCategories: categorySplit.losses
    },
    reporting: {
      repairAccuracyRate,
      safeFailureRate,
      unsafeRepairRate,
      llmSuccessRate,
      realWorldSuccessRate,
      baselineDelta
    }
  };

  const currentRun = {
    ...historyEntry,
    marketing: {
      claims: [
        `${ours.correct}/${ours.totalCases} correct outcomes on the current benchmark corpus`,
        `${asPercent(llmSuccessRate)} LLM-style success rate on benchmark cases`,
        `${asPercent(realWorldSuccessRate)} success rate on real-world fixture cases`,
        `${ours.unsafeRepairs} unsafe repairs on the current corpus`,
        `${ours.regressionCount} regressions on already-valid JSON`,
        `Outscored jsonrepair by ${baselineDelta} points on this corpus`
      ]
    }
  };

  const marketingSummary = [
    "# JSON Repair Benchmark Summary",
    "",
    `Generated: ${timestamp}`,
    `Commit: ${commit}`,
    "",
    "## Headline Metrics",
    "",
    `- Correct outcomes: ${ours.correct}/${ours.totalCases}`,
    `- LLM-style success rate: ${asPercent(llmSuccessRate)} (${ours.llmCorrect}/${ours.llmTotal})`,
    `- Real-world success rate: ${asPercent(realWorldSuccessRate)} (${ours.realWorldCorrect}/${ours.realWorldTotal})`,
    `- Unsafe repairs: ${ours.unsafeRepairs}`,
    `- Valid JSON regressions: ${ours.regressionCount}`,
    `- Score delta vs jsonrepair: ${baselineDelta > 0 ? "+" : ""}${baselineDelta}`,
    "",
    "## Defensible Claims",
    "",
    `- The current engine produced ${ours.correct} correct outcomes on a ${ours.totalCases}-case benchmark corpus.`,
    `- The current engine recorded ${ours.unsafeRepairs} unsafe repairs and ${ours.regressionCount} valid-JSON regressions on this corpus.`,
    `- On LLM-style cases, the engine achieved ${ours.llmCorrect}/${ours.llmTotal} correct outcomes.`,
    `- On real-world fixture cases, the engine achieved ${ours.realWorldCorrect}/${ours.realWorldTotal} correct outcomes.`,
    `- The benchmark score was ${ours.totalScore} for our engine versus ${baseline.totalScore} for jsonrepair.`,
    "",
    "## Categories Won vs jsonrepair",
    "",
    ...categorySplit.wins.map((category) => `- ${category}`),
    "",
    "## Remaining Gaps",
    "",
    ...categorySplit.losses.map((category) => `- ${category}`)
  ].join("\n");

  return { historyEntry, currentRun, marketingSummary };
}

export function writeBenchmarkArtifacts(results: EvaluatedCase[], ours: Aggregate, baseline: Aggregate): void {
  mkdirSync(ARTIFACT_ROOT, { recursive: true });
  const artifacts = createArtifacts(results, ours, baseline);

  writeFileSync(
    new URL("latest.json", ARTIFACT_ROOT),
    `${JSON.stringify(artifacts.currentRun, null, 2)}\n`,
    "utf8"
  );
  appendFileSync(
    new URL("history.jsonl", ARTIFACT_ROOT),
    `${JSON.stringify(artifacts.historyEntry)}\n`,
    "utf8"
  );
  writeFileSync(new URL("MARKETING_SUMMARY.md", ARTIFACT_ROOT), `${artifacts.marketingSummary}\n`, "utf8");
}
