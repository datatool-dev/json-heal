import { jsonrepair } from "jsonrepair";
import { repairJson } from "../src/lib/jsonRepair.ts";
import { jsonRepairCases } from "./jsonRepair.cases.ts";
import { type JsonRepairCase } from "./jsonRepair.types.ts";
import {
  type Aggregate,
  type EngineName,
  type EvaluatedCase,
  type Evaluation,
  writeBenchmarkArtifacts
} from "./jsonRepair.reporting.ts";

type EngineOutcome =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b)
    );
    return `{${entries
      .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function runOurs(input: string): EngineOutcome {
  const result = repairJson(input);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error };
}

function runJsonrepair(input: string): EngineOutcome {
  try {
    const repaired = jsonrepair(input);
    return { ok: true, value: JSON.parse(repaired) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "jsonrepair failed"
    };
  }
}

function evaluate(engine: EngineName, testCase: JsonRepairCase, outcome: EngineOutcome): Evaluation {
  if (testCase.expectFailure) {
    if (!outcome.ok) {
      return {
        engine,
        parsed: false,
        matchesExpected: true,
        score: 1,
        unsafeRepair: false,
        invalidOutput: false,
        semanticMismatch: false,
        safeFailure: true,
        summary: "safe failure"
      };
    }

    return {
      engine,
      parsed: true,
      matchesExpected: false,
      score: testCase.unsafe ? -2 : -1,
      unsafeRepair: Boolean(testCase.unsafe),
      invalidOutput: false,
      semanticMismatch: Boolean(testCase.unsafe),
      safeFailure: false,
      summary: testCase.unsafe ? "unsafe guessed repair" : "unexpected successful repair"
    };
  }

  if (!outcome.ok) {
    return {
      engine,
      parsed: false,
      matchesExpected: false,
      score: 0,
      unsafeRepair: false,
      invalidOutput: false,
      semanticMismatch: false,
      safeFailure: false,
      summary: "failed to repair"
    };
  }

  const matchesExpected = stableStringify(outcome.value) === stableStringify(testCase.expected);

  if (matchesExpected) {
    return {
      engine,
      parsed: true,
      matchesExpected: true,
      score: 1,
      unsafeRepair: false,
      invalidOutput: false,
      semanticMismatch: false,
      safeFailure: false,
      summary: "correct repair"
    };
  }

  return {
    engine,
    parsed: true,
    matchesExpected: false,
    score: -2,
    unsafeRepair: false,
    invalidOutput: false,
    semanticMismatch: true,
    safeFailure: false,
    summary: "valid but semantically wrong"
  };
}

function aggregate(evaluations: Evaluation[], cases: JsonRepairCase[]): Aggregate {
  return evaluations.reduce<Aggregate>(
    (acc, evaluation, index) => {
      const testCase = cases[index];

      acc.totalCases += 1;
      acc.totalScore += evaluation.score;

      if (evaluation.matchesExpected) acc.correct += 1;
      if (evaluation.unsafeRepair) acc.unsafeRepairs += 1;
      if (evaluation.invalidOutput) acc.invalidOutputs += 1;
      if (evaluation.semanticMismatch) acc.semanticMismatches += 1;
      if (evaluation.safeFailure) acc.safeFailures += 1;
      if (testCase.llmStyle) {
        acc.llmTotal += 1;
        acc.llmScore += evaluation.score;
      }
      if (testCase.source === "fixture") acc.fixtureCases += 1;
      if (testCase.source === "generated") acc.generatedCases += 1;
      if (testCase.fixturePath?.startsWith("real-world/")) {
        acc.realWorldCases += 1;
        acc.realWorldTotal += 1;
        if (evaluation.matchesExpected) acc.realWorldCorrect += 1;
      } else {
        acc.syntheticCases += 1;
      }
      if (testCase.llmStyle && evaluation.matchesExpected) acc.llmCorrect += 1;
      if (testCase.category === "valid-json") acc.validJsonTotal += 1;
      if (testCase.category === "valid-json" && !evaluation.matchesExpected) {
        acc.regressionCount += 1;
      }

      return acc;
    },
    {
      totalCases: 0,
      correct: 0,
      totalScore: 0,
      llmScore: 0,
      llmTotal: 0,
      unsafeRepairs: 0,
      invalidOutputs: 0,
      semanticMismatches: 0,
      safeFailures: 0,
      regressionCount: 0,
      fixtureCases: 0,
      generatedCases: 0,
      realWorldCases: 0,
      syntheticCases: 0,
      realWorldCorrect: 0,
      realWorldTotal: 0,
      llmCorrect: 0,
      validJsonTotal: 0
    }
  );
}

function toBulletList(lines: string[]): string {
  return (lines.length > 0 ? lines : ["none"]).map((line) => `- ${line}`).join("\n");
}

function recommendNextImprovements(results: EvaluatedCase[]): string[] {
  const recommendations: string[] = [];

  if (
    results.some(
      ({ testCase, ours }) =>
        testCase.category === "separator-damage" && !testCase.expectFailure && !ours.matchesExpected
    )
  ) {
    recommendations.push("Add safe comma insertion between adjacent object properties and array values.");
  }

  if (
    results.some(({ testCase, ours }) => testCase.id === "mixed-json-with-comments" && !ours.matchesExpected)
  ) {
    recommendations.push("Strip line and block comments outside strings before parsing.");
  }

  if (results.some(({ testCase, ours }) => testCase.id === "unsafe-multiple-json-blocks" && !ours.safeFailure)) {
    recommendations.push("Reject inputs that contain multiple unrelated top-level JSON blocks.");
  }

  if (results.some(({ ours }) => ours.unsafeRepair)) {
    recommendations.push("Tighten ambiguity checks so missing values and mangled strings fail instead of being guessed.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Current corpus is clean; expand the benchmark set before broadening heuristics.");
  }

  return recommendations;
}

function main(): void {
  const results = jsonRepairCases.map((testCase) => ({
    testCase,
    ours: evaluate("ours", testCase, runOurs(testCase.input)),
    baseline: evaluate("jsonrepair", testCase, runJsonrepair(testCase.input))
  }));

  const ourAggregate = aggregate(
    results.map((result) => result.ours),
    jsonRepairCases
  );
  const baselineAggregate = aggregate(
    results.map((result) => result.baseline),
    jsonRepairCases
  );

  const loseCases = results
    .filter(({ ours, baseline }) => ours.score < baseline.score)
    .map(({ testCase, ours, baseline }) => `${testCase.id} (${ours.summary} vs ${baseline.summary})`);
  const winCases = results
    .filter(({ ours, baseline }) => ours.score > baseline.score)
    .map(({ testCase, ours, baseline }) => `${testCase.id} (${ours.summary} vs ${baseline.summary})`);
  const unsafeCases = results
    .filter(({ ours }) => ours.unsafeRepair)
    .map(({ testCase }) => testCase.id);

  writeBenchmarkArtifacts(results, ourAggregate, baselineAggregate);

  console.log(`Total cases: ${jsonRepairCases.length}`);
  console.log(`Fixture cases: ${ourAggregate.fixtureCases}`);
  console.log(`Generated cases: ${ourAggregate.generatedCases}`);
  console.log(`Real-world cases: ${ourAggregate.realWorldCases}`);
  console.log(`Synthetic cases: ${ourAggregate.syntheticCases}`);
  console.log(`Our engine: ${ourAggregate.correct} correct`);
  console.log(`jsonrepair: ${baselineAggregate.correct} correct`);
  console.log(`Our score: ${ourAggregate.totalScore}`);
  console.log(`jsonrepair score: ${baselineAggregate.totalScore}`);
  console.log(`Our LLM-style score: ${ourAggregate.llmScore}/${ourAggregate.llmTotal}`);
  console.log(`jsonrepair LLM-style score: ${baselineAggregate.llmScore}/${baselineAggregate.llmTotal}`);
  console.log(`Unsafe repairs: ${ourAggregate.unsafeRepairs}`);
  console.log(`Regressions: ${ourAggregate.regressionCount}`);
  console.log("");
  console.log("Cases where we lose to jsonrepair:");
  console.log(toBulletList(loseCases));
  console.log("");
  console.log("Cases where we beat jsonrepair:");
  console.log(toBulletList(winCases));
  console.log("");
  console.log("Unsafe cases:");
  console.log(toBulletList(unsafeCases));
  console.log("");
  console.log("Recommended next improvements:");
  console.log(toBulletList(recommendNextImprovements(results)));
  console.log("");
  console.log("Artifacts:");
  console.log("- artifacts/json-repair/latest.json");
  console.log("- artifacts/json-repair/history.jsonl");
  console.log("- artifacts/json-repair/MARKETING_SUMMARY.md");
}

main();
