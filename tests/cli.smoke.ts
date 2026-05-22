// CLI smoke tests for @datatool/json-heal — brief §7 acceptance gates.
// Run: `node tests/cli.smoke.ts`  (Node ≥18; uses native TS strip on Node ≥22).
// Target a packed artifact instead of the source build by setting JSON_HEAL_CLI.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { strict as assert } from "node:assert";
import * as pty from "node-pty";

const here = dirname(fileURLToPath(import.meta.url));
const CLI = process.env.JSON_HEAL_CLI
  ? resolve(process.env.JSON_HEAL_CLI)
  : resolve(here, "../dist/cli.js");

const FUNNEL_FRAGMENT = "Production pipeline? Hosted API";

type Run = { stdout: string; stderr: string; code: number };

// Non-TTY run: stdout + stderr are pipes (the CI / scripted shape).
function run(args: string[], stdin?: string): Promise<Run> {
  return new Promise((res, rej) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", rej);
    child.on("close", (code) => res({ stdout, stderr, code: code ?? -1 }));
    if (stdin !== undefined) {
      child.stdin.write(stdin);
      child.stdin.end();
    } else {
      child.stdin.end();
    }
  });
}

// TTY run: child sees a real pty on all std streams (stdout AND stderr are TTY).
// node-pty merges the streams, so we assert on substrings of the combined output
// (clean stdout/stderr separation is covered by the non-TTY `run` gates).
type TtyRun = { out: string; code: number; ms: number; timedOut: boolean; skipped?: boolean };

// `Skip` is thrown by a TTY gate when node-pty cannot spawn (quarantined/missing
// prebuild, ABI mismatch, sandbox). The runner reports SKIP, not FAIL — the core
// funnel-signal logic is a 3-line `if (stderr.isTTY && !quiet)` and the non-TTY
// gates already pin its false branch; the TTY branch is verified wherever a pty
// is available.
class Skip extends Error {}

function runTty(
  args: string[],
  { timeoutMs = 5000 }: { timeoutMs?: number } = {}
): Promise<TtyRun> {
  return new Promise((res, rej) => {
    let p: pty.IPty;
    try {
      p = pty.spawn(process.execPath, [CLI, ...args], {
        name: "xterm-color",
        cols: 80,
        rows: 30,
      });
    } catch (err) {
      rej(new Skip(`node-pty unavailable: ${(err as Error).message}`));
      return;
    }
    let out = "";
    let settled = false;
    const start = Date.now();
    p.onData((d) => (out += d));
    p.onExit(({ exitCode }) => {
      if (settled) return;
      settled = true;
      res({ out, code: exitCode, ms: Date.now() - start, timedOut: false });
    });
    setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        p.kill();
      } catch {
        /* already gone */
      }
      res({ out, code: -1, ms: Date.now() - start, timedOut: true });
    }, timeoutMs);
  });
}

const checks: Array<[string, () => Promise<void>]> = [];
const check = (name: string, fn: () => Promise<void>) => checks.push([name, fn]);

// A1 — positional success. Smart-quote input (passed via argv array, no shell).
check("A1 positional success → stdout parses to expected, exit 0", async () => {
  const input = "{ “name”: “Ada”, “id”: 7 }";
  const r = await run([input]);
  assert.equal(r.code, 0, "exit 0");
  assert.deepEqual(JSON.parse(r.stdout), { name: "Ada", id: 7 });
});

// A2a — engine refusal with stdin piped. Trailing comma is the documented safe-fail.
check("A2a engine refusal (stdin) → empty stdout, stderr error, exit 1", async () => {
  const r = await run([], '{ "a": 1, }');
  assert.equal(r.code, 1, "exit 1");
  assert.equal(r.stdout, "", "stdout empty");
  assert.ok(r.stderr.trim().length > 0, "stderr has error text");
  assert.ok(!r.stderr.includes(FUNNEL_FRAGMENT), "no funnel signal on refusal");
});

// A2b — success with stderr TTY (real-world `json-heal '...' | jq` shape).
// node-pty merges streams; assert JSON value + funnel signal both present.
check("A2b success, stderr TTY → JSON present + funnel signal present, exit 0", async () => {
  const r = await runTty(['{"ok": true']);
  assert.equal(r.code, 0, "exit 0");
  assert.ok(r.out.includes('"ok": true'), "repaired JSON present in output");
  assert.ok(r.out.includes(FUNNEL_FRAGMENT), "funnel signal present on TTY");
});

// A2c — success with stdout AND stderr piped (scripted shape). Clean separation.
check("A2c success, both piped → stdout JSON, stderr empty, exit 0", async () => {
  const r = await run(['{"ok": true']);
  assert.equal(r.code, 0, "exit 0");
  assert.deepEqual(JSON.parse(r.stdout), { ok: true });
  assert.equal(r.stderr, "", "stderr empty (non-TTY → no funnel signal)");
});

// A3 — TTY stdin, no argv → prints help, exits 0, does not hang.
// Bound is a no-hang ceiling, not a micro-latency budget: a true hang never exits.
// (Per brief V2-06 the budget is from main() entry; we run the built CLI directly,
//  so there is no npx-resolution overhead — only Node startup + pty alloc.)
check("A3 TTY stdin, no input → help, exit 0, no hang", async () => {
  const r = await runTty([], { timeoutMs: 5000 });
  assert.equal(r.timedOut, false, "did not hang waiting for stdin");
  assert.equal(r.code, 0, "exit 0");
  assert.ok(r.out.includes("Usage:"), "help text printed");
  if (r.ms > 2000) console.warn(`  ⚠ A3 took ${r.ms}ms (no-hang ok, but slower than expected)`);
});

// A4 — version.
check("A4 --version → 1.1.0, exit 0", async () => {
  const r = await run(["--version"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), "1.1.0");
});

// A5 — funnel-signal 2x2 matrix (stderr TTY-ness × --quiet). All exit 0.
check("A5(i) stderr TTY + no --quiet → signal present", async () => {
  const r = await runTty(['{"ok": true']);
  assert.equal(r.code, 0);
  assert.ok(r.out.includes(FUNNEL_FRAGMENT), "signal present");
});
check("A5(ii) stderr TTY + --quiet → signal absent", async () => {
  const r = await runTty(['{"ok": true', "--quiet"]);
  assert.equal(r.code, 0);
  assert.ok(r.out.includes('"ok": true'), "JSON still present");
  assert.ok(!r.out.includes(FUNNEL_FRAGMENT), "signal suppressed by --quiet");
});
check("A5(iii) stderr non-TTY + no --quiet → signal absent", async () => {
  const r = await run(['{"ok": true']);
  assert.equal(r.code, 0);
  assert.equal(r.stderr, "", "signal absent (non-TTY)");
});
check("A5(iv) stderr non-TTY + --quiet → signal absent", async () => {
  const r = await run(['{"ok": true', "--quiet"]);
  assert.equal(r.code, 0);
  assert.equal(r.stderr, "", "signal absent");
});

// A9 — reserved hosted-mode flags → exit 64, stderr stub, no repair attempted.
check("A9 --api-key → exit 64, stderr stub, empty stdout", async () => {
  for (const flag of ["--api-key=foo", "--endpoint=x", "--hosted"]) {
    const r = await run([flag, '{"ok": true}']);
    assert.equal(r.code, 64, `${flag} → exit 64`);
    assert.equal(r.stdout, "", `${flag} → empty stdout`);
    assert.ok(r.stderr.includes("datatool.dev/api"), `${flag} → stderr points to API`);
  }
});

// A10 — input over 256KB → exit 65, stderr size message, empty stdout.
check("A10 input > 256KB → exit 65, size message, empty stdout", async () => {
  const big = "[" + '"x",'.repeat(80_000) + '"x"]'; // ~320KB, valid JSON shape
  assert.ok(Buffer.byteLength(big) > 256 * 1024, "test input exceeds cap");
  const r = await run([], big);
  assert.equal(r.code, 65, "exit 65");
  assert.equal(r.stdout, "", "stdout empty");
  assert.ok(r.stderr.includes("256KB"), "size-cap message");
});

(async () => {
  console.log(`CLI smoke: ${CLI}\n`);
  let failed = 0;
  let skipped = 0;
  for (const [name, fn] of checks) {
    try {
      await fn();
      console.log(`  PASS  ${name}`);
    } catch (err) {
      if (err instanceof Skip) {
        skipped += 1;
        console.warn(`  SKIP  ${name}\n        ${(err as Error).message}`);
      } else {
        failed += 1;
        console.error(`  FAIL  ${name}\n        ${(err as Error).message}`);
      }
    }
  }
  const passed = checks.length - failed - skipped;
  console.log(`\n${passed}/${checks.length} passed${skipped ? `, ${skipped} skipped` : ""}`);
  process.exit(failed > 0 ? 1 : 0);
})();
