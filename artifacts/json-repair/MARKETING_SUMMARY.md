# JSON Repair Benchmark Summary

Generated: 2026-05-18T21:41:21.827Z
Commit: bd252bf

## Headline Metrics

- Correct outcomes: 45/52
- LLM-style success rate: 88.1% (37/42)
- Real-world success rate: 60.0% (3/5)
- Unsafe repairs: 0
- Valid JSON regressions: 0
- Score delta vs jsonrepair: +45

## Defensible Claims

- The current engine produced 45 correct outcomes on a 52-case benchmark corpus.
- The current engine recorded 0 unsafe repairs and 0 valid-JSON regressions on this corpus.
- On LLM-style cases, the engine achieved 37/42 correct outcomes.
- On real-world fixture cases, the engine achieved 3/5 correct outcomes.
- The benchmark score was 45 for our engine versus 0 for jsonrepair.

## Categories Won vs jsonrepair

- llm-mixed-output
- markdown-wrappers
- unsafe-ambiguous

## Remaining Gaps

- common-syntax-damage
- structural-damage
