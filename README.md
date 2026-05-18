# @datatool/json-heal — safe JSON repair that beats jsonrepair on the benchmark

Repair broken JSON — LLM output, truncated payloads, markdown-fenced blocks, smart quotes — **without ever silently guessing**. When the input is too ambiguous to repair safely, this returns a clean failure instead of a plausible-looking wrong answer.

Zero runtime dependencies. Runs in the browser, in Node, in a worker — anywhere `JSON.parse` runs. Your data never has to leave the process.

```bash
npm install @datatool/json-heal
```

## Benchmark vs jsonrepair

Head to head against [`jsonrepair`](https://www.npmjs.com/package/jsonrepair) (3.14.0) on a 52-case corpus that mixes hand-curated real-world failures with generated mutations. Every run is logged by commit — these numbers are auditable, not marketing.

| Metric | @datatool/json-heal | jsonrepair 3.14.0 |
|---|---|---|
| Correct outcomes | **45 / 52** | 34 / 52 |
| Unsafe repairs | **0** | 7 |
| Valid-but-wrong outputs | **0** | 17 |
| LLM-style cases correct | **37 / 42** | — |
| Head-to-head | **17 wins** | 4 wins |

The number that matters most is the second row. `jsonrepair` produced 7 unsafe repairs and 17 outputs that parse as valid JSON but mean something different from the input. In a pipeline, a valid-but-wrong repair is worse than a failure — it passes silently. This engine produced zero of both.

Where `jsonrepair` is still stronger: trailing-comma repair in plain malformed objects/arrays, and deep tail-truncation on large nested objects. This engine fails safe on those rather than guessing.

Reproduce it yourself: [`artifacts/json-repair/latest.json`](https://github.com/datatool-dev/json-heal/blob/main/artifacts/json-repair/latest.json) and the runnable corpus at [`tests/jsonRepair.benchmark.ts`](https://github.com/datatool-dev/json-heal/blob/main/tests/jsonRepair.benchmark.ts).

## Usage

```ts
import { repair } from "@datatool/json-heal";
// `repairJson` is the same function under its original name:
// import { repairJson } from "@datatool/json-heal";

const result = repair('```json\n{ "a": 1, }\n```');

if (result.ok) {
  result.value; // parsed JS value
  result.json;  // pretty-printed JSON string
} else {
  result.error; // human-readable reason; nothing was guessed
}
```

CommonJS works the same way:

```js
const { repair } = require("@datatool/json-heal");
```

### API

```ts
type RepairResult =
  | { ok: true; value: unknown; json: string }
  | { ok: false; error: string };

function repair(input: string): RepairResult;     // alias of repairJson
function repairJson(input: string): RepairResult;
```

One function. It strips markdown/code fences, normalizes smart quotes, extracts a single JSON-like region from surrounding prose, and attempts a parse. It never fabricates missing values and never resolves ambiguous structure by guessing — those return `{ ok: false }`.

## Why "safe"

A JSON repairer that guesses is dangerous precisely because its output looks fine. The design rule from the benchmark loop that built it: a change is kept only if the score goes up **and** unsafe repairs stay at zero. Safe failure beats confident corruption.

Built from real failures mined from Reddit, Stack Overflow, and GitHub, using Andrej Karpathy's autoresearch method. Full write-up: <https://datatool.dev>.

## License

MIT © Gregory Collins
