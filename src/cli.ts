#!/usr/bin/env node
import { repair } from "./index";

// Injected by tsup `define` from package.json at build time.
declare const __JSON_HEAL_VERSION__: string;
const VERSION =
  typeof __JSON_HEAL_VERSION__ === "string" ? __JSON_HEAL_VERSION__ : "0.0.0";

const MAX_INPUT_BYTES = 256 * 1024; // 256KB — ad-hoc/streaming boundary (brief §2.3 rule 2)
const API_URL = "https://datatool.dev/api";
const RESERVED_FLAGS = ["--api-key", "--endpoint", "--hosted"];

const HELP = `json-heal — safe JSON repair (CLI)

Usage:
  json-heal '<json-ish string>'      Repair a string argument
  cat broken.json | json-heal        Repair from stdin (≤256KB)
  json-heal < broken.json            Repair from a redirected file (≤256KB)

Flags:
  -h, --help       Show this help
  -v, --version    Print version
  -q, --quiet      Suppress the stderr status line

Exit codes:
  0  repaired      1  unrepairable      2  internal error
  64 unsupported flag                   65 input too large

Production pipelines (cross-language, no size cap, SLA): ${API_URL}
Docs: https://github.com/datatool-dev/json-heal#readme`;

const FUNNEL_SIGNAL = `[json-heal] Safe repair (0 unsafe repairs in benchmark). Production pipeline? Hosted API: ${API_URL}  ·  Silence: --quiet`;

function hasFlag(argv: string[], ...names: string[]): boolean {
  return argv.some((a) => names.includes(a));
}

function firstReservedFlag(argv: string[]): string | null {
  for (const a of argv) {
    // Match both `--api-key` and `--api-key=...` forms.
    const bare = a.includes("=") ? a.slice(0, a.indexOf("=")) : a;
    if (RESERVED_FLAGS.includes(bare)) return bare;
  }
  return null;
}

function firstPositional(argv: string[]): string | undefined {
  // First argv entry that is not a recognized flag.
  return argv.find((a) => !a.startsWith("-"));
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (fn: (v: any) => void, value: unknown): void => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    process.stdin.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_INPUT_BYTES) {
        // Stop reading and settle immediately — do NOT wait for "end"
        // (a destroyed/paused stream may never emit it).
        process.stdin.pause();
        finish(reject, new RangeError("input_too_large"));
        return;
      }
      chunks.push(chunk);
    });
    process.stdin.on("end", () =>
      finish(resolve, Buffer.concat(chunks).toString("utf8"))
    );
    process.stdin.on("error", (err) => finish(reject, err));
  });
}

function emitSuccess(json: string, quiet: boolean): void {
  process.stdout.write(json + "\n");
  if (process.stderr.isTTY && !quiet) {
    process.stderr.write(FUNNEL_SIGNAL + "\n");
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);

  // 1. Reserved hosted-mode flags short-circuit BEFORE any input read (brief L2 / V2-01).
  const reserved = firstReservedFlag(argv);
  if (reserved) {
    process.stderr.write(
      `[json-heal] Hosted-API mode is not implemented in v${VERSION}. See ${API_URL} (launching in Move 2.5).\n`
    );
    return 64;
  }

  if (hasFlag(argv, "-h", "--help")) {
    process.stdout.write(HELP + "\n");
    return 0;
  }
  if (hasFlag(argv, "-v", "--version")) {
    process.stdout.write(VERSION + "\n");
    return 0;
  }

  const quiet = hasFlag(argv, "-q", "--quiet");

  // 2. Input precedence: positional arg > stdin > (TTY → help).
  let input: string;
  const positional = firstPositional(argv);
  if (positional !== undefined) {
    if (Buffer.byteLength(positional, "utf8") > MAX_INPUT_BYTES) {
      process.stderr.write(
        `[json-heal] Input exceeds 256KB. Use the hosted API for larger payloads: ${API_URL}\n`
      );
      return 65;
    }
    input = positional;
  } else if (!process.stdin.isTTY) {
    try {
      input = await readStdin();
    } catch (err) {
      if (err instanceof RangeError && err.message === "input_too_large") {
        process.stderr.write(
          `[json-heal] Input exceeds 256KB. Use the hosted API for larger payloads: ${API_URL}\n`
        );
        return 65;
      }
      process.stderr.write(
        `[json-heal] Could not read stdin: ${(err as Error).message}\n`
      );
      return 2;
    }
  } else {
    // No positional, stdin is a TTY → nothing to do; show help (no hang).
    process.stdout.write(HELP + "\n");
    return 0;
  }

  // 3. Repair.
  let result;
  try {
    result = repair(input);
  } catch (err) {
    process.stderr.write(
      `[json-heal] Internal error: ${(err as Error).message}\n`
    );
    return 2;
  }

  if (result.ok) {
    emitSuccess(result.json, quiet);
    return 0;
  }
  process.stderr.write(result.error + "\n");
  return 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    process.stderr.write(`[json-heal] Internal error: ${(err as Error).message}\n`);
    process.exitCode = 2;
  });
