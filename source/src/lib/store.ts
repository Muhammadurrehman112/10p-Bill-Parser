import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { caseStatus, runChecks, type BillCheck, type CaseStatus } from "./checks";
import { AppError } from "./errors";
import { quickQuestions, type QuickQuestion } from "./quick";
import type { BillRecord } from "./schema";

export interface QaEntry { id: string; question: string; answer: string; warnings: string[]; unread?: boolean }
interface StoredCase {
  id: string;
  file_name: string;
  media_type: string;
  created_at: string;
  record: BillRecord | null;
  error: string | null;
  qa: QaEntry[];
}
export interface CaseView extends StoredCase {
  status: CaseStatus | "Couldn't read";
  checks: BillCheck[];
  /** Common questions that can be answered instantly for this bill. */
  quick: QuickQuestion[];
}

const root = () => path.resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || "data", "cases");

function caseDir(id: string): string {
  // IDs become folder names, so accept only the UUIDs this module creates.
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new AppError("not_found", "This case doesn't exist.");
  return path.join(root(), id);
}

function view(stored: StoredCase): CaseView {
  const checks = stored.record ? runChecks(stored.record) : [];
  return { ...stored, checks, quick: stored.record ? quickQuestions(stored.record) : [], status: stored.record ? caseStatus(stored.record, checks) : "Couldn't read" };
}

async function load(id: string): Promise<StoredCase> {
  try {
    return JSON.parse(await readFile(path.join(caseDir(id), "case.json"), "utf8")) as StoredCase;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("not_found", "This case doesn't exist.");
  }
}

async function save(stored: StoredCase): Promise<void> {
  const file = path.join(caseDir(stored.id), "case.json");
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(stored, null, 2));
  await rename(temporary, file);
}

// Kept on globalThis because Next.js can load this module more than once.
const shared = globalThis as typeof globalThis & { helpdeskSaves?: Map<string, Promise<unknown>> };
const saves = (shared.helpdeskSaves ??= new Map());

/** Changes a case one step at a time, so an answer that arrives during another change isn't lost. */
function update<T>(id: string, change: (stored: StoredCase) => T): Promise<{ stored: StoredCase; result: T }> {
  const next = (saves.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const stored = await load(id);
    const result = change(stored);
    await save(stored);
    return { stored, result };
  });
  saves.set(id, next);
  const done = () => { if (saves.get(id) === next) saves.delete(id); };
  next.then(done, done);
  return next;
}

export async function createCase(fileName: string, mediaType: string, image: Buffer): Promise<CaseView> {
  const stored: StoredCase = {
    id: randomUUID(), file_name: fileName, media_type: mediaType, created_at: new Date().toISOString(), record: null, error: null, qa: [],
  };
  await mkdir(caseDir(stored.id), { recursive: true });
  await writeFile(path.join(caseDir(stored.id), "image"), image);
  await save(stored);
  return view(stored);
}

export const getCase = async (id: string) => view(await load(id));

export async function listCases(): Promise<CaseView[]> {
  const ids = await readdir(root()).catch(() => []);
  const cases = await Promise.all(ids.map((id) => getCase(id).catch(() => null)));
  return cases.filter((c) => c !== null).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function readImage(id: string): Promise<{ image: Buffer; mediaType: string }> {
  const { media_type } = await load(id);
  return { image: await readFile(path.join(caseDir(id), "image")), mediaType: media_type };
}

export async function saveResult(id: string, outcome: { record: BillRecord } | { error: string }): Promise<CaseView> {
  const { stored } = await update(id, (c) => {
    c.record = "record" in outcome ? outcome.record : null;
    c.error = "error" in outcome ? outcome.error : null;
  });
  return view(stored);
}

export async function addAnswer(id: string, entry: Omit<QaEntry, "id" | "unread">): Promise<QaEntry> {
  const saved: QaEntry = { id: randomUUID(), ...entry, unread: true };
  await update(id, (c) => { c.qa.push(saved); });
  return saved;
}

export async function markSeen(id: string): Promise<void> {
  await update(id, (c) => { for (const entry of c.qa) delete entry.unread; });
}

export const deleteCase = (id: string) => rm(caseDir(id), { recursive: true, force: true });
