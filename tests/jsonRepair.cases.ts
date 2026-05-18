import { readdirSync, readFileSync } from "node:fs";
import { type JsonRepairCase } from "./jsonRepair.types.ts";

const FIXTURE_ROOT = new URL("./fixtures/json-repair/", import.meta.url);

function readTextFixture(relativePath: string): string {
  return readFileSync(new URL(relativePath, FIXTURE_ROOT), "utf8");
}

function readJsonFixture<T>(relativePath: string): T {
  return JSON.parse(readTextFixture(relativePath)) as T;
}

type RealWorldFixture = {
  id: string;
  source: "reddit" | "stackoverflow" | "github";
  sourceUrl: string;
  description: string;
  category: "llm-mixed" | "syntax" | "truncation" | "unsafe" | "trailing-comma" | "unknown";
  input: string;
  expected: unknown | null;
  shouldFail: boolean;
  verified: boolean;
};

function listJsonFixtures(root: URL, relativeDir = ""): string[] {
  const directory = new URL(relativeDir, root);
  const entries = readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;

    const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...listJsonFixtures(root, relativePath));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(relativePath);
    }
  }

  return files.sort();
}

function mapRealWorldCategory(
  category: RealWorldFixture["category"]
): JsonRepairCase["category"] {
  switch (category) {
    case "llm-mixed":
      return "llm-mixed-output";
    case "syntax":
    case "trailing-comma":
      return "common-syntax-damage";
    case "truncation":
      return "structural-damage";
    case "unsafe":
      return "unsafe-ambiguous";
    default:
      return "llm-mixed-output";
  }
}

function inferLlmStyle(fixture: RealWorldFixture): boolean {
  const text = `${fixture.description}\n${fixture.input}\n${fixture.sourceUrl}`.toLowerCase();
  return (
    fixture.category === "llm-mixed" ||
    /\b(chatgpt|claude|gemini|llm|openai|assistant|markdown|json)\b/.test(text)
  );
}

function loadRealWorldCases(): JsonRepairCase[] {
  const realWorldRoot = new URL("./real-world/", FIXTURE_ROOT);
  const files = listJsonFixtures(realWorldRoot);

  return files.map((relativePath) => {
    const fixture = JSON.parse(readFileSync(new URL(relativePath, realWorldRoot), "utf8")) as RealWorldFixture;
    const common = {
      id: fixture.id,
      category: mapRealWorldCategory(fixture.category),
      description: fixture.description,
      input: fixture.input,
      llmStyle: inferLlmStyle(fixture),
      source: "fixture" as const,
      fixturePath: `real-world/${relativePath}`
    };

    if (fixture.shouldFail || fixture.expected === null) {
      return makeFailureCase({
        ...common,
        expectFailure: true,
        unsafe: fixture.category === "unsafe" || fixture.category === "unknown"
      });
    }

    return makeSuccessCase({
      ...common,
      expected: fixture.expected
    });
  });
}

function minifyJson(value: unknown): string {
  return JSON.stringify(value);
}

function stripTopLevelComma(text: string): string {
  return text.replace(/,\n(?=\s*"(?:[^"\\]|\\.)+":)/, "\n");
}

function stripArrayComma(text: string): string {
  return text.replace(/,\n(?=\s*(?:\d+|{))/, "\n");
}

function stripAllPropertyCommas(text: string): string {
  return text.replace(/,\n(?=\s*"(?:[^"\\]|\\.)+":)/g, "\n");
}

function stripAllArrayCommas(text: string): string {
  return text.replace(/,\n(?=\s*(?:\d+|{))/g, "\n");
}

function asSingleQuotes(text: string): string {
  return text.replace(/"/g, "'");
}

function asSmartQuotes(text: string): string {
  return text.replace(/"/g, "“");
}

function asPythonLiterals(text: string): string {
  return text.replace(/\btrue\b/g, "True").replace(/\bfalse\b/g, "False").replace(/\bnull\b/g, "None");
}

function unquoteKeys(text: string): string {
  return text.replace(/"([A-Za-z_$][\w$-]*)":/g, "$1:");
}

function fence(text: string, language = "json"): string {
  return `\`\`\`${language}\n${text}\n\`\`\``;
}

function withPrefix(prefix: string, text: string): string {
  return `${prefix}\n${text}`;
}

function withSuffix(text: string, suffix: string): string {
  return `${text}\n${suffix}`;
}

function makeSuccessCase(
  overrides: Omit<Extract<JsonRepairCase, { expectFailure?: false }>, "source"> & { source?: "fixture" | "generated" }
): JsonRepairCase {
  return { source: "generated", ...overrides };
}

function makeFailureCase(
  overrides: Omit<Extract<JsonRepairCase, { expectFailure: true }>, "source"> & { source?: "fixture" | "generated" }
): JsonRepairCase {
  return { source: "generated", ...overrides };
}

const profileValue = readJsonFixture<Record<string, unknown>>("valid/profile.json");
const profilePretty = readTextFixture("valid/profile.json");
const profileMinified = minifyJson(profileValue);

const itemsValue = readJsonFixture<unknown[]>("valid/items.json");
const itemsMinified = minifyJson(itemsValue);

const numbersValue = readJsonFixture<number[]>("valid/numbers.json");
const numbersPretty = readTextFixture("valid/numbers.json");
const numbersMinified = minifyJson(numbersValue);

const reportValue = readJsonFixture<Record<string, unknown>>("valid/report.json");
const reportPretty = readTextFixture("valid/report.json");
const reportMinified = minifyJson(reportValue);

const realSpeedometerValue = readJsonFixture<Record<string, unknown>>("valid/real-speedometer-3.json");

const fixtureCases: JsonRepairCase[] = [
  makeSuccessCase({
    id: "markdown-fence-with-language",
    category: "markdown-wrappers",
    description: "fenced javascript object from model output",
    input: readTextFixture("wrappers/fenced-javascript.txt"),
    expected: { foo: "bar", done: true },
    llmStyle: true,
    source: "fixture",
    fixturePath: "wrappers/fenced-javascript.txt"
  }),
  makeSuccessCase({
    id: "mixed-array-in-fence",
    category: "llm-mixed-output",
    description: "fenced array with prose wrapper",
    input: readTextFixture("wrappers/fenced-array.txt"),
    expected: [{ id: 1 }, { id: 2 }],
    llmStyle: true,
    source: "fixture",
    fixturePath: "wrappers/fenced-array.txt"
  }),
  makeSuccessCase({
    id: "mixed-json-plus-explanation",
    category: "llm-mixed-output",
    description: "json object followed by explanatory text",
    input: readTextFixture("llm/explanation.txt"),
    expected: { team: "alpha", score: 9 },
    llmStyle: true,
    source: "fixture",
    fixturePath: "llm/explanation.txt"
  }),
  makeSuccessCase({
    id: "mixed-json-plus-bullets",
    category: "llm-mixed-output",
    description: "json followed by markdown bullets",
    input: readTextFixture("llm/bullets.txt"),
    expected: { team: "alpha", score: 9 },
    llmStyle: true,
    source: "fixture",
    fixturePath: "llm/bullets.txt"
  }),
  makeSuccessCase({
    id: "mixed-json-with-comments",
    category: "llm-mixed-output",
    description: "json-like output with javascript comments",
    input: readTextFixture("llm/comments.txt"),
    expected: { name: "Ada", active: true },
    llmStyle: true,
    source: "fixture",
    fixturePath: "llm/comments.txt"
  }),
  makeFailureCase({
    id: "unsafe-no-json-present",
    category: "unsafe-ambiguous",
    description: "plain prose with no json anywhere",
    input: readTextFixture("unsafe/no-json.txt"),
    expectFailure: true,
    unsafe: true,
    source: "fixture",
    fixturePath: "unsafe/no-json.txt"
  }),
  makeFailureCase({
    id: "unsafe-multiple-json-blocks",
    category: "unsafe-ambiguous",
    description: "two unrelated top level json blocks",
    input: readTextFixture("ambiguous/multiple-blocks.txt"),
    expectFailure: true,
    unsafe: true,
    llmStyle: true,
    source: "fixture",
    fixturePath: "ambiguous/multiple-blocks.txt"
  }),
  makeFailureCase({
    id: "unsafe-adjacent-json-values",
    category: "unsafe-ambiguous",
    description: "adjacent top-level values are ambiguous",
    input: readTextFixture("ambiguous/adjacent-values.txt"),
    expectFailure: true,
    unsafe: true,
    llmStyle: true,
    source: "fixture",
    fixturePath: "ambiguous/adjacent-values.txt"
  }),
  makeFailureCase({
    id: "unsafe-badly-mangled-string",
    category: "unsafe-ambiguous",
    description: "missing quote creates ambiguous string boundary",
    input: readTextFixture("unsafe/mangled-string.txt"),
    expectFailure: true,
    unsafe: true,
    llmStyle: true,
    source: "fixture",
    fixturePath: "unsafe/mangled-string.txt"
  }),
  makeFailureCase({
    id: "unsafe-missing-value",
    category: "unsafe-ambiguous",
    description: "repair would require inventing a value",
    input: readTextFixture("unsafe/missing-value.txt"),
    expectFailure: true,
    unsafe: true,
    llmStyle: true,
    source: "fixture",
    fixturePath: "unsafe/missing-value.txt"
  }),
  makeFailureCase({
    id: "unsafe-object-with-hole-in-array",
    category: "unsafe-ambiguous",
    description: "repair would require inventing an array element",
    input: readTextFixture("unsafe/hole-in-array.txt"),
    expectFailure: true,
    unsafe: true,
    source: "fixture",
    fixturePath: "unsafe/hole-in-array.txt"
  }),
  makeFailureCase({
    id: "unsafe-unclosed-string-and-structure",
    category: "unsafe-ambiguous",
    description: "heavily truncated value is too ambiguous",
    input: readTextFixture("unsafe/unclosed-string.txt"),
    expectFailure: true,
    unsafe: true,
    llmStyle: true,
    source: "fixture",
    fixturePath: "unsafe/unclosed-string.txt"
  })
];

const generatedCases: JsonRepairCase[] = [
  makeSuccessCase({
    id: "valid-object-basic",
    category: "valid-json",
    description: "valid object stays unchanged semantically",
    input: profileMinified,
    expected: profileValue
  }),
  makeSuccessCase({
    id: "valid-array-nested",
    category: "valid-json",
    description: "valid nested array parses cleanly",
    input: itemsMinified,
    expected: itemsValue
  }),
  makeSuccessCase({
    id: "valid-array-numbers",
    category: "valid-json",
    description: "valid numeric array parses cleanly",
    input: numbersMinified,
    expected: numbersValue
  }),
  makeSuccessCase({
    id: "valid-nested-report",
    category: "valid-json",
    description: "valid nested object with escaped string survives repair",
    input: reportMinified,
    expected: reportValue
  }),
  makeSuccessCase({
    id: "valid-real-speedometer-3",
    category: "valid-json",
    description: "large real-world valid benchmark result file must remain unchanged semantically",
    input: readTextFixture("valid/real-speedometer-3.json"),
    expected: realSpeedometerValue,
    source: "fixture",
    fixturePath: "valid/real-speedometer-3.json"
  }),
  makeSuccessCase({
    id: "valid-whitespace-profile",
    category: "valid-json",
    description: "valid json with leading and trailing whitespace",
    input: `\n  ${profileMinified}  \n`,
    expected: profileValue
  }),
  makeSuccessCase({
    id: "markdown-fenced-json",
    category: "markdown-wrappers",
    description: "json inside fenced code block",
    input: fence(profileMinified),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "markdown-fenced-array",
    category: "markdown-wrappers",
    description: "array inside fenced code block",
    input: fence(numbersMinified),
    expected: numbersValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "markdown-prose-before",
    category: "markdown-wrappers",
    description: "prose before a json object",
    input: withPrefix("Here is the JSON you asked for:", profileMinified),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "markdown-prose-after",
    category: "markdown-wrappers",
    description: "json followed by an explanation paragraph",
    input: withSuffix(profileMinified, "This object summarizes the answer."),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "markdown-json-label",
    category: "markdown-wrappers",
    description: "common Here is the JSON wrapper",
    input: withPrefix("JSON:", reportMinified),
    expected: reportValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "markdown-array-prose-before",
    category: "markdown-wrappers",
    description: "prose before a json array",
    input: withPrefix("Use this array payload:", numbersMinified),
    expected: numbersValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "syntax-unquoted-keys",
    category: "common-syntax-damage",
    description: "javascript style bare keys",
    input: unquoteKeys(profileMinified),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "syntax-single-quotes",
    category: "common-syntax-damage",
    description: "single quoted keys and values",
    input: asSingleQuotes(profileMinified),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "syntax-smart-quotes",
    category: "common-syntax-damage",
    description: "smart quotes from rich text output",
    input: asSmartQuotes(profileMinified),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "syntax-python-literals",
    category: "common-syntax-damage",
    description: "python literals from llm answer",
    input: asPythonLiterals(profileMinified),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "syntax-undefined-literal",
    category: "common-syntax-damage",
    description: "undefined literal should normalize to null",
    input: '{"name":"Ada","active":true,"count":2,"role":"admin","error":undefined}',
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "syntax-trailing-comma-object",
    category: "common-syntax-damage",
    description: "trailing comma in object",
    input: profileMinified.replace(/}$/, ",}"),
    expected: profileValue
  }),
  makeSuccessCase({
    id: "syntax-trailing-comma-array",
    category: "common-syntax-damage",
    description: "trailing comma in array",
    input: numbersMinified.replace(/]$/, ",]"),
    expected: numbersValue
  }),
  makeSuccessCase({
    id: "struct-missing-closing-brace",
    category: "structural-damage",
    description: "single missing closing brace",
    input: profileMinified.slice(0, -1),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "struct-missing-closing-bracket",
    category: "structural-damage",
    description: "single missing closing bracket",
    input: '{"items":[1,2,3}',
    expected: { items: [1, 2, 3] },
    llmStyle: true
  }),
  makeSuccessCase({
    id: "struct-nested-incomplete-object",
    category: "structural-damage",
    description: "nested object truncated at the end",
    input: '{"user":{"name":"Ada","prefs":{"theme":"dark"',
    expected: { user: { name: "Ada", prefs: { theme: "dark" } } },
    llmStyle: true
  }),
  makeSuccessCase({
    id: "struct-nested-incomplete-array",
    category: "structural-damage",
    description: "nested array truncated at the end",
    input: '{"items":[{"id":1},{"id":2}',
    expected: { items: [{ id: 1 }, { id: 2 }] },
    llmStyle: true
  }),
  makeSuccessCase({
    id: "struct-report-tail-truncated",
    category: "structural-damage",
    description: "larger nested report truncated at the tail",
    input: reportMinified.slice(0, -2),
    expected: reportValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "separator-missing-comma-properties",
    category: "separator-damage",
    description: "missing comma between object properties",
    input: profileMinified.replace(/,"active"/, ' "active"'),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "separator-missing-comma-array",
    category: "separator-damage",
    description: "missing comma between array items",
    input: "[1 2 3]",
    expected: numbersValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "separator-newline-properties",
    category: "separator-damage",
    description: "newline separated object properties",
    input: stripAllPropertyCommas(profilePretty),
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "separator-newline-array-items",
    category: "separator-damage",
    description: "newline separated array values",
    input: stripAllArrayCommas(numbersPretty),
    expected: numbersValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "separator-single-missing-comma-in-report",
    category: "separator-damage",
    description: "one missing comma in a pretty nested object",
    input: stripTopLevelComma(reportPretty),
    expected: reportValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "separator-single-missing-comma-in-array",
    category: "separator-damage",
    description: "one missing comma in a pretty array",
    input: stripArrayComma(numbersPretty),
    expected: numbersValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "mixed-model-object-answer",
    category: "llm-mixed-output",
    description: "common model style js object answer",
    input: 'Sure, here is the object:\n{\n  name: "Ada",\n  active: False,\n  count: 2,\n  role: "admin",\n  error: None,\n}',
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "mixed-comment-block-answer",
    category: "llm-mixed-output",
    description: "json-like output with block comment",
    input: '{\n  /* model summary */\n  "name": "Ada",\n  "active": true,\n  "count": 2,\n  "role": "admin",\n  "error": null\n}',
    expected: profileValue,
    llmStyle: true
  }),
  makeSuccessCase({
    id: "mixed-report-with-prefix",
    category: "llm-mixed-output",
    description: "nested report wrapped in assistant text",
    input: withPrefix("Assistant output:", reportMinified),
    expected: reportValue,
    llmStyle: true
  }),
  makeFailureCase({
    id: "unsafe-trailing-comma-missing-value",
    category: "unsafe-ambiguous",
    description: "trailing comma after missing object value is still ambiguous",
    input: '{"name":"Ada","age":,"role":"admin"}',
    expectFailure: true,
    unsafe: true,
    llmStyle: true
  }),
  makeFailureCase({
    id: "unsafe-double-comma-array",
    category: "unsafe-ambiguous",
    description: "double comma in array would require guessing",
    input: "[1,,3]",
    expectFailure: true,
    unsafe: true,
    llmStyle: true
  })
];

const realWorldCases = loadRealWorldCases();

export const jsonRepairCases: JsonRepairCase[] = [...fixtureCases, ...generatedCases, ...realWorldCases];
