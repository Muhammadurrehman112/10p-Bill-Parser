import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { generateResults } from "../src/lib/generate";
import { createLlm } from "../src/lib/llm";
import { CachedClient } from "../src/lib/llm/cache";
import { stopLocalServers } from "../src/lib/llm/local";

const { values } = parseArgs({
  options: {
    bills: { type: "string" },
    templates: { type: "string" },
    out: { type: "string", default: "../output" },
    fresh: { type: "boolean", default: false },
    concurrency: { type: "string", default: "1" },
  },
});

try {
  if (!values.bills || !values.templates) {
    throw new Error("Usage: npm run generate -- --bills <folder> --templates <folder with level1.csv and level2.csv> [--out <folder>] [--fresh]");
  }
  if (existsSync(".env")) process.loadEnvFile(".env");
  const model = createLlm();
  const llm = values.fresh ? model : new CachedClient(model, path.resolve(process.env.DATA_DIR || "data", "csv-cache"));
  console.log(`Using ${llm.label}`);
  await generateResults({
    billsDir: path.resolve(values.bills),
    templatesDir: path.resolve(values.templates),
    outputDir: path.resolve(values.out),
    concurrency: Math.max(1, Number(values.concurrency) || 1),
    llm,
    log: console.log,
  });
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  stopLocalServers();
}
