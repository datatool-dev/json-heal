export type BenchmarkCategory =
  | "valid-json"
  | "markdown-wrappers"
  | "common-syntax-damage"
  | "structural-damage"
  | "separator-damage"
  | "llm-mixed-output"
  | "unsafe-ambiguous";

type BaseCase = {
  id: string;
  category: BenchmarkCategory;
  description: string;
  input: string;
  llmStyle?: boolean;
  unsafe?: boolean;
  source: "fixture" | "generated";
  fixturePath?: string;
};

export type JsonRepairCase =
  | (BaseCase & {
      expected: unknown;
      expectFailure?: false;
      unsafe?: false;
    })
  | (BaseCase & {
      expected?: never;
      expectFailure: true;
    });
