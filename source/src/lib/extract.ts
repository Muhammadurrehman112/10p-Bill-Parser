import { runChecks } from "./checks";
import { AppError } from "./errors";
import { formFor, LayoutSchema } from "./forms";
import { prepareImages } from "./image";
import type { JobHandle } from "./jobs";
import type { LlmClient, LlmImage } from "./llm/types";
import { toBillRecord } from "./normalize";
import { addMonths } from "./parse";
import type { z } from "zod";
import { formPrompt, LAYOUT_SYSTEM, recheckPrompt } from "./prompts";
import type { BillRecord, Transcription } from "./schema";

/** Signs of a possible misreading. They only trigger a second look and never change a value. */
export function findIssues(t: Transcription, record: BillRecord): string[] {
  const { level1: b, details: d } = record;
  const issues = runChecks(record)
    .filter((c) => c.result === "Doesn't match")
    .map((c) => `${c.left.label} is ${c.left.value}, but ${c.right.label} is printed as ${c.right.value}.`);

  const unparsed: [string, string, unknown][] = [
    ["bill_month", t.bill_month, b.bill_month],
    ["reading_date", t.reading_date, b.reading_date],
    ["issue_date", t.issue_date, b.issue_date],
    ["due_date", t.due_date, b.due_date],
  ];
  for (const [name, raw, value] of unparsed) {
    if (value === null) issues.push(raw ? `${name} "${raw}" isn't a recognisable date.` : `${name} is empty.`);
  }
  if (b.reading_date && b.issue_date && b.reading_date > b.issue_date) issues.push("The reading date is after the issue date.");
  if (b.issue_date && b.due_date && b.issue_date > b.due_date) issues.push("The issue date is after the due date.");
  for (const field of ["units_consumed", "total_charges", "total_taxes", "current_bill", "payable_within_due_date", "sanctioned_load_kw", "tariff"] as const) {
    if (b[field] === null) issues.push(`${field} is empty.`);
  }
  for (const late of d.late_payment) {
    if (late.payable === null || late.surcharge === null || b.payable_within_due_date === null) continue;
    if (Math.abs(b.payable_within_due_date + late.surcharge - late.payable) > 2) {
      issues.push(`For "${late.period}", ${b.payable_within_due_date} plus surcharge ${late.surcharge} differs from the payable amount ${late.payable}.`);
    }
  }
  if (b.bill_month) {
    const present = new Set(d.history.map((h) => h.month));
    const missing = Array.from({ length: 12 }, (_, i) => addMonths(b.bill_month!, -12 + i)).filter((m) => !present.has(m));
    if (missing.length) issues.push(`The usage history has no entry for ${missing.join(", ")}. The first row can be partly covered by the column headings.`);
  }
  const fpa = d.fuel_adjustment;
  if (fpa.month && fpa.line_amount === null && fpa.total_amount === null) {
    issues.push('A fuel adjustment (FPA) note is printed, but "Total FPA" has no amount. It can be printed beside or below the right column, such as "Total FPA : 120.50".');
  }
  if (!fpa.month && (fpa.line_amount ?? fpa.total_amount)) issues.push("A fuel adjustment (FPA) amount is printed, but fpa_note_month is empty. It is the month named in the first line of the yellow Urdu note, so جولائی 26 is July 2026, جون 26 is June 2026 and اگست 26 is August 2026. Give it even if the units there are 0.");
  for (const h of d.history) if (h.units === null) issues.push(`Units for ${h.month} are empty.`);
  return issues;
}

/** Which boxes of the form each kind of issue is about. The first match counts. */
const DOUBTS: { issue: RegExp; boxes: RegExp; isHint?: boolean }[] = [
  { issue: /history|^Units for/, boxes: /^(history|usage_chart)$/, isHint: true },
  { issue: /\(FPA\)/, boxes: /fpa|right_column|fuel/, isHint: true },
  { issue: /charge|tax|current.bill|payable/i, boxes: /charge|tax|duty|gst|tv_fee|rent|cost|adjust|subsid|current_bill|total|payable|right_column|arrears|install|calculation|amount_due|late_box/ },
  { issue: /reading|units_consumed/i, boxes: /meter_rows|^units/ },
  { issue: /date|month|tariff|load/, boxes: /date|bill_month|tariff|load/ },
];

export async function extractBill(file: Buffer, llm: LlmClient, job?: Pick<JobHandle, "stage" | "signal">): Promise<BillRecord> {
  const images = await prepareImages(file);
  const layout = await llm.generateJson({
    name: "bill_layout", system: LAYOUT_SYSTEM, text: "Identify this bill.", images: [images.overview], schema: LayoutSchema, effort: "low",
    onProgress: job?.stage("layout"), signal: job?.signal,
  });
  if (!layout.is_electricity_bill) {
    throw new AppError("not_a_bill", "This image doesn't look like a K-Electric, LESCO or IESCO bill, or it's too unclear to read.");
  }

  const form = formFor(layout);
  const read = <T>(stage: "read" | "recheck", text: string, pictures: LlmImage[], schema: z.ZodType<T>) => llm.generateJson({
    name: `bill_${form.name}`, system: formPrompt(form.name), text, images: pictures, schema, effort: "high",
    onProgress: job?.stage(stage, form.name), signal: job?.signal,
  });
  const assess = (values: Record<string, unknown>) => {
    const transcription = form.toTranscription(values);
    const record = toBillRecord(transcription);
    return { record, issues: findIssues(transcription, record) };
  };

  const values = await read("read", "Fill in the form for this bill.", images.detail, form.schema);
  const first = assess(values);
  const matched = first.issues.map((issue) => ({ issue, doubt: DOUBTS.find((d) => d.issue.test(issue)) }));
  const boxes = Object.keys(form.schema.shape).filter((box) => matched.some((m) => m.doubt?.boxes.test(box)));
  if (!boxes.length) return first.record;

  // The earlier values aren't shown, because the model tends to repeat them.
  const hints = matched.filter((m) => m.doubt?.isHint).map((m) => m.issue);
  const only = form.schema.pick(Object.fromEntries(boxes.map((b) => [b, true])) as Record<string, true> & Record<number, never>);
  const second = assess({ ...values, ...await read("recheck", recheckPrompt(boxes, hints), await images.closer(), only) });
  return second.issues.length <= first.issues.length ? second.record : first.record;
}
