import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { answerQuestions } from "./answer";
import { AppError } from "./errors";
import { extractBill } from "./extract";
import type { LlmClient } from "./llm/types";
import type { Answer } from "./answer";
import type { Level1 } from "./schema";

type Level1Row = { bill_id: string; json: string };
type Level2Row = { bill_id: string; question_id: string; question: string; answer: string };

export interface GenerateOptions {
  billsDir: string;
  templatesDir: string;
  outputDir: string;
  llm: LlmClient;
  log?: (message: string) => void;
  concurrency?: number;
}

async function readTemplate<T>(file: string, columns: string[]): Promise<T[]> {
  const rows = parse(await readFile(file, "utf8"), { bom: true, columns: true, skip_empty_lines: true }) as Record<string, string>[];
  if (!rows.length || columns.some((c) => !(c in rows[0]!))) {
    throw new AppError("bad_request", `${file} must have rows with these columns: ${columns.join(", ")}.`);
  }
  return rows as T[];
}

async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
    }
  }));
  return results;
}

/** Fills both templates. Writes nothing unless every row has a value. */
export async function generateResults({ billsDir, templatesDir, outputDir, llm, log = () => {}, concurrency = 2 }: GenerateOptions): Promise<void> {
  const level1Rows = await readTemplate<Level1Row>(path.join(templatesDir, "level1.csv"), ["bill_id", "json"]);
  const level2Rows = await readTemplate<Level2Row>(path.join(templatesDir, "level2.csv"), ["bill_id", "question_id", "question", "answer"]);
  const images = new Map((await readdir(billsDir)).filter((f) => /\.(png|jpe?g)$/i.test(f)).map((f) => [path.parse(f).name, f]));
  const billIds = [...new Set([...level1Rows, ...level2Rows].map((r) => r.bill_id))];
  const missing = billIds.filter((id) => !images.has(id));
  if (missing.length) throw new AppError("bad_request", `No image in ${billsDir} for: ${missing.join(", ")}.`);

  const failures: string[] = [];
  const outcomes = await mapLimit(billIds, concurrency, async (id): Promise<[string, { level1: Level1; answers: Answer[] } | null]> => {
    try {
      log(`${id}: reading the bill`);
      const record = await extractBill(await readFile(path.join(billsDir, images.get(id)!)), llm);
      const questions = level2Rows.filter((r) => r.bill_id === id).map((r) => ({ id: r.question_id, text: r.question }));
      log(`${id}: answering ${questions.length} questions`);
      const answers = questions.length ? await answerQuestions(record, questions, llm) : [];
      for (const a of answers) {
        if (!a.answer) failures.push(`${id} ${a.id}: no answer`);
        for (const w of a.warnings) log(`${id} ${a.id}: WARNING ${w}`);
      }
      log(`${id}: done`);
      return [id, { level1: record.level1, answers }];
    } catch (error) {
      failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
      return [id, null];
    }
  });
  if (failures.length) throw new AppError("model_error", `No files were written because some rows failed:\n  ${failures.join("\n  ")}`);

  const byId = new Map(outcomes);
  const options = { header: true, record_delimiter: "\n" } as const;
  const level1 = stringify(level1Rows.map((r) => ({ bill_id: r.bill_id, json: JSON.stringify(byId.get(r.bill_id)!.level1) })), options);
  const level2 = stringify(level2Rows.map((r) => ({
    bill_id: r.bill_id, question_id: r.question_id, question: r.question,
    answer: byId.get(r.bill_id)!.answers.find((a) => a.id === r.question_id)!.answer,
  })), options);
  await mkdir(outputDir, { recursive: true });
  await Promise.all([writeFile(path.join(outputDir, "level1.csv"), level1), writeFile(path.join(outputDir, "level2.csv"), level2)]);
  log(`Wrote level1.csv (${level1Rows.length} rows) and level2.csv (${level2Rows.length} rows) to ${outputDir}`);
}
