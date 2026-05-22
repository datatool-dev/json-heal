import { defineConfig } from "tsup";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

// Two builds:
//  - library: index in ESM + CJS, with .d.ts (consumers import or require)
//  - CLI: cli in ESM only (the `bin` points at dist/cli.js; a CJS twin is dead weight)
export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    outExtension({ format }) {
      return { js: format === "cjs" ? ".cjs" : ".js" };
    },
    dts: true,
    clean: true,
    minify: false,
    sourcemap: false,
    target: "es2020",
    noExternal: [/.*/],
  },
  {
    entry: { cli: "src/cli.ts" },
    format: ["esm"],
    // Shebang lives on line 1 of src/cli.ts; esbuild preserves entry hashbangs.
    dts: false,
    clean: false, // do not wipe the library build above
    minify: false,
    sourcemap: false,
    target: "es2020",
    noExternal: [/.*/],
    esbuildOptions(options) {
      options.define = {
        ...options.define,
        __JSON_HEAL_VERSION__: JSON.stringify(pkg.version),
      };
    },
  },
]);
