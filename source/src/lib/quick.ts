import { buildFacts } from "./facts";
import type { BillRecord } from "./schema";
import { dueDate, pkr, summarise, units } from "./summaries";

export interface QuickQuestion { id: string; question: string; keywords: string }

// Keywords are matched against what staff type, to suggest an instant answer. They never replace the typed question.
export const TOPICS: QuickQuestion[] = [
  { id: "payable", question: "How much do I have to pay, and by when?", keywords: "pay|owe|total|amount|due|deadline|last date" },
  { id: "late_payment", question: "What happens if I pay late?", keywords: "late|surcharge|penalty|fine|after|on time|miss" },
  { id: "bill_makeup", question: "How much of this bill is charges and how much is tax?", keywords: "tax|gst|charges|percent|breakdown|made up" },
  { id: "units", question: "How many units did I use this month?", keywords: "unit|reading|meter|consum|used" },
  { id: "same_month_last_year", question: "Am I using more than in the same month last year?", keywords: "last year|compare|more|same month" },
  { id: "average_usage", question: "What is my average monthly usage?", keywords: "average|normal|usual|typical" },
  { id: "last_three_months", question: "Is my usage going up or down?", keywords: "trend|up or down|increas|decreas|recent|3 months|three months" },
  { id: "highest_usage_month", question: "Which month had the highest usage?", keywords: "highest|most|maximum|peak|which month" },
  { id: "summer_and_winter", question: "How does my summer usage compare with winter?", keywords: "summer|winter|season" },
  { id: "payment_record", question: "Have I paid all my bills?", keywords: "paid|payment|unpaid|missed|arrear|history" },
  { id: "fuel_adjustment", question: "How much fuel adjustment am I charged?", keywords: "fuel|fpa|fca|adjustment" },
  { id: "next_month_usage", question: "How many units should I expect next month?", keywords: "next month|expect|predict|forecast|estimate" },
  { id: "even_monthly_budget", question: "How much should I set aside each month?", keywords: "set aside|budget|save|each month|spread" },
  { id: "bill_for_last_months_units", question: "What would I pay if I used last month’s units?", keywords: "last month|same units" },
  { id: "connection_type", question: "Is this a net-metered (solar) connection?", keywords: "solar|net meter|net-meter|connection" },
];

// What a question has to mention before the model may match it to a topic. Without this, the model picks the
// nearest topic for questions that none of them answers, such as "Can I pay in installments?"
const MENTIONS: Record<string, RegExp> = {
  payable: /how much.*\b(pay|owe|due|total)|\btotal\b|amount due|by when|deadline|last date|due date/,
  late_payment: /\blate\b|surcharge|penalt|\bfine\b|on time|after the due|miss/,
  bill_makeup: /\btax(es)?\b|made up|break ?down/,
  units: /units/,
  same_month_last_year: /last year|year ago/,
  average_usage: /average|normal|usual|typical/,
  last_three_months: /\b(up|down)\b|increas|decreas|trend|rising|falling/,
  highest_usage_month: /highest|most|maximum|peak/,
  summer_and_winter: /summer|winter/,
  payment_record: /\bpa(id|ying|yments?)\b|unpaid|missed/,
  fuel_adjustment: /fuel|\bfpa\b|\bfca\b/,
  next_month_usage: /next month.*(units?|usage|use|consum)|(units?|usage|use|consum).*next month/,
  even_monthly_budget: /set aside|budget|spread|evenly|save/,
  bill_for_last_months_units: /(last month|same).*(units?|usage|consum)|(units?|usage|consum).*(last month|same)/,
  connection_type: /net.?meter|solar|standard connection/,
};
const OWN_ANSWER = /\bwhy\b|reason|caus|fault|wrong|\brates?\b|\bprices?\b|sales tax|\bgst\b|duty|installment|instalment|least|lowest/;
const MONTH = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/;

/** The topics a question could be about, judged by its words. The model makes the final choice. */
export function possibleTopics(question: string): string[] {
  const text = question.toLowerCase();
  if (OWN_ANSWER.test(text)) return [];
  return Object.keys(MENTIONS).filter((id) => MENTIONS[id]!.test(text) && (id === "summer_and_winter" || !MONTH.test(text)));
}

function basics(record: BillRecord): Record<string, string | null> {
  const { level1: b } = record;
  const { payable_within_due_date: pay, payable_after_due_date: after, current_bill: bill, arrears, total_charges: charges, total_taxes: tax } = b;
  const parts = arrears && Math.abs(arrears) >= 1
    ? ` The bill for this month is ${bill === null ? "not readable" : pkr(bill)}, and ${arrears > 0 ? `${pkr(arrears)} is carried over from earlier bills` : `there is a credit of ${pkr(-arrears)} from earlier`}.`
    : "";
  return {
    payable: pay === null ? null
      : pay <= 0 ? `Nothing needs to be paid on this bill.${pay < 0 ? ` It is in credit by ${pkr(-pay)}.` : ""}`
      : `The total payable is ${pkr(pay)}${b.due_date ? ` by ${dueDate(b.due_date)}` : ""}.${parts}${after !== null && after > pay ? ` Paying late adds a surcharge, up to a total of ${pkr(after)}.` : ""}`,
    units: b.units_consumed === null ? null
      : `This bill is for ${units(b.units_consumed)}.${record.details.registers.length === 1 && b.previous_reading !== null && b.current_reading !== null
        ? ` The meter reading went from ${b.previous_reading.toLocaleString("en-US")} to ${b.current_reading.toLocaleString("en-US")}.` : ""}`,
    bill_makeup: charges === null || tax === null || bill === null || bill <= 0 || Math.abs(charges + tax - bill) > 2 ? null
      : `This month’s bill of ${pkr(bill)} is made up of ${pkr(charges)} in charges and ${pkr(tax)} in taxes. Taxes are ${Math.round((tax / bill) * 1000) / 10}% of it.`,
  };
}

/** Every answer that code can work out for this bill, by topic. */
export const codeAnswers = (record: BillRecord): Record<string, string> =>
  Object.fromEntries(Object.entries({ ...summarise(buildFacts(record), record), ...basics(record) }).filter((e): e is [string, string] => Boolean(e[1])));

/** The common questions that this bill has figures for. */
export function quickQuestions(record: BillRecord): QuickQuestion[] {
  const known = codeAnswers(record);
  return TOPICS.filter((t) => known[t.id]);
}

const FILLER = /\b(what|whats|is|the|my|this|for|i|do|does|have|need|to|how|much|many|of|on|a|can|you|tell|me|please|and|customer|current|this month)\b|[^a-z ]/g;
// A typed question is only answered from code when every word that matters belongs to the topic.
const EXACT: [string, RegExp, string[]][] = [
  ["payable", /\b(payable|owe)\b|amount due|due date|last date|deadline/, ["total", "payable", "amount", "owe", "due", "date", "last", "deadline", "pay", "bill", "by", "within"]],
  ["units", /\bunits\b/, ["units", "did", "use", "used", "consumed", "consume", "total"]],
];

function matchTyped(question: string): string | null {
  const text = question.toLowerCase().replace(/this month/g, " ").replace(/[’']s\b/g, "");
  const same = TOPICS.find((t) => t.question.toLowerCase().replace(/’/g, "'") === question.trim().toLowerCase().replace(/’/g, "'"));
  if (same) return same.id;
  const words = text.replace(FILLER, " ").split(/\s+/).filter(Boolean);
  return EXACT.find(([, needs, allowed]) => needs.test(text) && words.every((w) => allowed.includes(w)))?.[0] ?? null;
}

/** An answer worked out entirely in code, or null when the question needs the model. */
export function quickAnswer(record: BillRecord, question: string): string | null {
  const id = matchTyped(question);
  return id ? codeAnswers(record)[id] ?? null : null;
}
