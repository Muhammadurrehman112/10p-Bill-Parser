import { randomUUID } from "node:crypto";
import { AppError } from "./errors";
import type { Progress } from "./llm/types";

export type JobKind = "read" | "question";
export type Stage = "layout" | "read" | "recheck" | "write";
export interface JobStep { label: string; state: "done" | "now" | "next"; fraction: number | null }
export interface JobView {
  id: string;
  case_id: string;
  kind: JobKind;
  state: "waiting" | "running";
  /** How many jobs run before this one. */
  ahead: number;
  elapsed_seconds: number;
  /** An estimate, or null when there is nothing to base one on. */
  remaining_seconds: number | null;
  steps: JobStep[];
  /** Values copied so far. They haven't been checked yet. */
  found: { label: string; value: string }[];
  /** The answer written so far. Its figures haven't been checked yet. */
  partial: string;
}

export interface JobState {
  kind: JobKind;
  stage: Stage | null;
  stageAt: number;
  form: string;
  starting: boolean;
  rechecked: boolean;
  look: number;
  tokens: number;
  writingAt: number | null;
  text: string;
}
interface Job {
  id: string; caseId: string; queuedAt: number; startedAt: number | null; timed: boolean; limit: number;
  state: JobState; controller: AbortController; begin: () => void;
}

// Measured with the default model on a laptop with Intel integrated graphics. The writing speed is then measured live.
const LOOK_SECONDS: Record<Stage, number> = { layout: 10, read: 55, recheck: 50, write: 18 };
const TOKENS: Record<string, number> = { layout: 36, ke: 1330, summary: 790, itemised: 950, question: 120 };
const TOKENS_PER_SECOND = 6.5;

const FOUND: [string, string][] = [
  ["bill_month", "Bill month"], ["tariff", "Tariff"], ["reading_date", "Reading date"], ["issue_date", "Issue date"], ["due_date", "Due date"],
  ["units_this_month", "Units"], ["units_consumed", "Units"], ["amount_due_box", "Amount due"], ["current_bill", "Current bill"], ["grand_total", "Payable"],
];

/** Picks finished values out of a reply that is still being written. */
export function foundValues(text: string): { label: string; value: string }[] {
  return FOUND.flatMap(([key, label]) => {
    const raw = text.match(new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`))?.[1];
    if (!raw) return [];
    try {
      const value = (JSON.parse(raw) as string).trim();
      return value ? [{ label, value }] : [];
    } catch {
      return [];
    }
  });
}

/** The answer text inside a JSON reply that is still being written. */
export function partialAnswer(text: string): string {
  const raw = text.match(/"answer"\s*:\s*"((?:[^"\\]|\\.)*)/)?.[1];
  if (!raw) return "";
  try {
    return JSON.parse(`"${raw.replace(/\\u[0-9a-f]{0,3}$/i, "")}"`) as string;
  } catch {
    return "";
  }
}

const expectedTokens = (s: JobState, stage: Stage) =>
  (TOKENS[stage === "layout" ? "layout" : stage === "write" ? s.kind : s.form] ?? 900) * (stage === "recheck" ? 0.6 : 1); // a second look fills in fewer boxes

export function remainingSeconds(s: JobState, now: number): number {
  const elapsed = (from: number) => Math.max(0, (now - from) / 1000);
  const later = s.kind === "read" && (s.stage === null || s.stage === "layout") ? LOOK_SECONDS.read + 1000 / TOKENS_PER_SECOND : 0;
  if (s.stage === null) return Math.round(later + LOOK_SECONDS.layout + TOKENS.layout! / TOKENS_PER_SECOND);
  const expected = expectedTokens(s, s.stage);
  if (s.writingAt === null) {
    const spent = elapsed(s.stageAt);
    const look = s.look > 0.15 ? (spent * (1 - s.look)) / s.look : Math.max(3, LOOK_SECONDS[s.stage] - spent);
    return Math.round(later + look + expected / TOKENS_PER_SECOND);
  }
  const speed = s.tokens > 30 ? s.tokens / Math.max(1, elapsed(s.writingAt)) : TOKENS_PER_SECOND;
  return Math.round(later + Math.max(3, (expected - s.tokens) / speed));
}

export function jobSteps(s: JobState): JobStep[] {
  const writing = s.writingAt !== null;
  const copied = s.stage === null ? 0 : Math.min(0.97, s.tokens / expectedTokens(s, s.stage));
  const steps: { label: string; now: boolean; fraction: number | null }[] = [];
  const add = (label: string, now: boolean, fraction: number | null = null) => steps.push({ label, now, fraction });
  const starting = s.starting && (s.stage === "layout" || s.stage === "write") && !writing && s.look === 0;
  if (s.starting) add("Start the AI model", starting);
  if (s.kind === "read") {
    add("Identify the bill’s layout", !starting && s.stage === "layout");
    add("Look closely at the bill", !starting && s.stage === "read" && !writing, s.look || null);
    add("Copy the figures", s.stage === "read" && writing, copied);
    if (s.rechecked) {
      add("Some figures didn’t agree, so look again", s.stage === "recheck" && !writing, s.look || null);
      add("Copy the figures again", s.stage === "recheck" && writing, copied);
    }
    add("Check the totals and save", false);
  } else {
    add("Go through the bill’s figures", !starting && !writing, s.look || null);
    add("Write and check the answer", writing);
  }
  const current = steps.findIndex((x) => x.now);
  return steps.map(({ label, now, fraction }, i) => ({ label, state: now ? "now" : i < current ? "done" : "next", fraction: now ? fraction : null }));
}

// Kept on globalThis because Next.js can load this module more than once.
const shared = globalThis as typeof globalThis & { helpdeskJobs?: Job[] };
const jobs = (shared.helpdeskJobs ??= []);

/** Customer questions go ahead of bills that are still waiting, because someone is usually waiting for the answer. */
const waiting = () => jobs.filter((j) => j.startedAt === null).sort((a, b) => Number(a.state.kind === "read") - Number(b.state.kind === "read") || a.queuedAt - b.queuedAt);
const running = () => jobs.filter((j) => j.startedAt !== null);

function pump(): void {
  for (const job of waiting()) {
    if (running().length >= job.limit) return;
    job.startedAt = Date.now();
    job.begin();
  }
}

export interface JobHandle {
  signal: AbortSignal;
  /** Moves to the next stage and returns the callback for that model request. */
  stage(stage: Stage, form?: string): (p: Progress) => void;
}

/** Queues work for the model. A local model does one job at a time, so more at once would only slow each other down. */
export async function runJob<T>(kind: JobKind, caseId: string, llm: { concurrency?: number; timed?: boolean }, work: (job: JobHandle) => Promise<T>): Promise<T> {
  const state: JobState = { kind, stage: null, stageAt: Date.now(), form: "", starting: false, rechecked: false, look: 0, tokens: 0, writingAt: null, text: "" };
  const controller = new AbortController();
  const cancelled = () => new AppError("cancelled", "This was cancelled.");
  const job: Job = { id: randomUUID(), caseId, queuedAt: Date.now(), startedAt: null, timed: llm.timed ?? false, limit: llm.concurrency ?? 2, state, controller, begin: () => {} };
  const turn = new Promise<void>((resolve, reject) => {
    job.begin = resolve;
    controller.signal.addEventListener("abort", () => reject(cancelled()), { once: true });
  });
  jobs.push(job);
  pump();
  try {
    await turn;
    if (controller.signal.aborted) throw cancelled(); // cancelled just as its turn came
    return await work({
      signal: controller.signal,
      stage(stage, form = "") {
        Object.assign(state, { stage, form, stageAt: Date.now(), look: 0, tokens: 0, writingAt: null, text: "" });
        if (stage === "recheck") state.rechecked = true;
        return (p) => {
          if (p.at === "starting") state.starting = true;
          if (p.at === "looking") state.look = p.fraction;
          if (p.at === "writing") {
            state.writingAt ??= Date.now();
            state.tokens = p.tokens;
            state.text = p.text;
          }
        };
      },
    });
  } catch (error) {
    throw controller.signal.aborted ? cancelled() : error;
  } finally {
    jobs.splice(jobs.indexOf(job), 1);
    pump();
  }
}

export const isReading = (caseId: string) => jobs.some((j) => j.caseId === caseId && j.state.kind === "read");

export function cancelJobs(caseId: string, kind?: JobKind): void {
  for (const job of [...jobs]) if (job.caseId === caseId && (!kind || job.state.kind === kind)) job.controller.abort();
}

export function listJobs(now = Date.now()): JobView[] {
  const line = waiting();
  const active = running();
  return [...active, ...line].map((job) => {
    const s = job.state;
    const place = line.indexOf(job);
    const done = job.startedAt !== null;
    return {
      id: job.id, case_id: job.caseId, kind: s.kind, state: done ? "running" : "waiting", ahead: done ? 0 : place + active.length,
      elapsed_seconds: Math.round((now - (job.startedAt ?? job.queuedAt)) / 1000),
      remaining_seconds: done && job.timed ? remainingSeconds(s, now) : null,
      steps: done ? jobSteps(s) : [],
      found: s.kind === "read" && s.stage !== "layout" ? foundValues(s.text) : [],
      partial: s.kind === "read" ? "" : partialAnswer(s.text),
    };
  });
}
