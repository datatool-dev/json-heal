import { defineConfig } from "tsup";

export default defineConfig({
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
  // Engine has zero runtime dependencies; bundle the re-exported module in.
  noExternal: [/.*/],
});
