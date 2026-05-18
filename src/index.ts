// Single source of truth: the engine is src/lib/jsonRepair.ts in this repo,
// versioned alongside its benchmark + corpus + auditable artifacts.
// tsup inlines it into dist/; consumers never see this path.
export {
  repairJson,
  repairJson as repair,
  type RepairResult,
} from "./lib/jsonRepair";
