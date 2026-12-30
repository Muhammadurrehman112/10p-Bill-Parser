import { z } from "zod";
import { evaluate, numbersIn, unsupportedNumbers } from "./arithmetic";
import { buildFacts } from "./facts";
import type { JobHandle } from "./jobs";
import type { LlmClient } from "./llm/types";
import { stripIdentifiers } from "./normalize";
import { codeAnswers, possibleTopics, TOPICS } from "./quick";
import { ANSWER_SYSTEM, topicPrompt } from "./prompts";
import type { BillRecord } from "./schema";

export interface Question { id: string; text: string }
export interface Answer {
  id: string;
  answer: string;
  /** Problems the number check couldn't clear. Empty when every figure traces to the bill. */
  warnings: string[];
}

const AnswersSchema = z.object({
  answers: z.array(z.object({
    question_id: z.string(),
    calculations: z.array(z.object({ expression: z.string(), result: z.number() })),
    answer: z.string(),
  })),
});
type Draft = z.infer<typeof AnswersSchema>["answers"][number];

/** Conclusions cover the last 3 and 12 months. A question with any other number, such as a date or amount, needs its own answer. */
const isSpecific = (question: string) => numbersIn(question).some((n) => n.value !== 3 && n.value !== 12);

/** Fractions that "20% less" or "20% more" stand for. */
const percentFactors = (question: string) =>
  [...question.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent)/gi)].flatMap(([, n]) => [Number(n) / 100, 1 - Number(n) / 100, 1 + Number(n) / 100]);

/** True for a simple result of two numbers that the answer itself shows, such as 300 units at PKR 22.72 each. */
function followsFrom(value: number, shown: number[]): boolean {
  return shown.some((x) => shown.some((y) => unsupportedNumbers(String(value), [x * y, x - y, x + y, ...(y ? [(x / y) * 100] : [])]).length === 0));
}

function verify(draft: Draft, sources: number[], question: string): string[] {
  const allowed = [...sources, ...numbersIn(question).map((n) => n.value), ...percentFactors(question)];
  const problems: string[] = [];
  for (const { expression, result } of draft.calculations) {
    const inputs = unsupportedNumbers(expression, [...allowed, 100, 30, 365]);
    const value = evaluate(expression);
    if (inputs.length) problems.push(`The calculation "${expression}" uses ${inputs.join(", ")}, which isn't in the bill data.`);
    else if (value === null) problems.push(`The calculation "${expression}" isn't valid arithmetic.`);
    else {
      if (Math.abs(value - result) > Math.max(0.51, Math.abs(value) * 0.001)) {
        problems.push(`The calculation "${expression}" equals ${Number(value.toFixed(2))}, not ${result}.`);
      }
      allowed.push(value);
    }
  }
  const unsupported = unsupportedNumbers(draft.answer, allowed);
  const shown = numbersIn(draft.answer).map((n) => n.value).filter((n) => !unsupported.includes(n));
  const unknown = unsupported.filter((n) => !followsFrom(n, shown));
  if (unknown.length) problems.push(`These numbers aren't in the bill data or a listed calculation: ${unknown.join(", ")}.`);
  return problems;
}

export async function answerQuestions(record: BillRecord, questions: Question[], llm: LlmClient, job?: JobHandle): Promise<Answer[]> {
  const facts = buildFacts(record);
  const conclusions = codeAnswers(record);
  const context = JSON.stringify({ bill: record.level1, bill_details: record.details, calculated_facts: facts, conclusions });
  const sources = numbersIn(context).map((n) => n.value);
  const bill = `<bill_data>\n${context}\n</bill_data>\n\n<questions>\n`;
  const list = (some: Question[]) => `${some.map((q) => `${q.id}: ${q.text}`).join("\n")}\n</questions>\n\n`;
  const results = new Map<string, Answer>();

  // First the model only picks a topic. When code has already answered that topic, its answer is used word for word.
  // This is a separate, short request because the model writes its own weaker answer when it is given the choice.
  const options = new Map(questions.map((q) => [q.id, isSpecific(q.text) ? [] : possibleTopics(q.text).filter((t) => conclusions[t])]));
  const general = questions.filter((q) => options.get(q.id)!.length);
  if (general.length) {
    const topics: Record<string, string> = await llm.generateJson({
      name: "question_topics",
      system: ANSWER_SYSTEM,
      text: bill + list(general) + topicPrompt(TOPICS.filter((t) => [...options.values()].flat().includes(t.id))),
      schema: z.object(Object.fromEntries(general.map((q) => [q.id, z.enum([...options.get(q.id)!, "other"])]))),
      effort: "low",
      onProgress: job?.stage("write"),
      signal: job?.signal,
    });
    for (const { id } of general) {
      const answer = conclusions[topics[id]!];
      if (answer) results.set(id, { id, answer, warnings: [] });
    }
  }

  let pending = questions.filter((q) => !results.has(q.id));
  let feedback = "";
  for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
    const { answers } = await llm.generateJson({
      name: "bill_answers",
      system: ANSWER_SYSTEM,
      text: `${bill}${list(pending)}Answer every question, using its ID as question_id.${feedback}`,
      schema: AnswersSchema,
      effort: "medium",
      onProgress: job?.stage("write"),
      signal: job?.signal,
    });
    const retry: Question[] = [];
    const notes: string[] = [];
    for (const question of pending) {
      const written = answers.find((a) => a.question_id === question.id);
      if (!written?.answer.trim()) {
        retry.push(question);
        notes.push(`${question.id}: no answer was given.`);
        continue;
      }
      const warnings = verify(written, sources, question.text);
      results.set(question.id, { id: question.id, answer: stripIdentifiers(written.answer.trim()), warnings });
      if (warnings.length) {
        retry.push(question);
        notes.push(`${question.id}: ${warnings.join(" ")} Your answer was: ${written.answer}`);
      }
    }
    pending = retry;
    feedback = `\n\nEarlier answers had these problems. Correct them:\n${notes.join("\n")}`;
  }

  return questions.map((q) => results.get(q.id) ?? {
    id: q.id,
    answer: "",
    warnings: ["The AI model didn't return an answer."],
  });
}

/**
 * Turns an answer into a message for the customer. Code does this, not the model: the answer is already written to the
 * customer with its figures checked, so staff get the message at once and no number can change on the way.
 */
export function draftReply(answer: string): string {
  return [
    "Dear Customer,",
    "Thank you for contacting us about your electricity bill.",
    stripIdentifiers(answer.trim()),
    "If you have any other questions about this bill, please let us know.",
    "Kind regards,\nHelpdesk Team",
  ].join("\n\n");
}
