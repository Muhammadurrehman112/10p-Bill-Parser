import type { Facts } from "./facts";
import type { BillRecord } from "./schema";

export const pkr = (n: number) => `${n < 0 ? "-" : ""}PKR ${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const units = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} units`;
const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const dueDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const readings = (rows: { month: string; units: number }[]) => list(rows.map((r) => `${r.month} (${units(r.units)})`));

function connection(f: Facts): string {
  const c = f.connection;
  if (!c.is_net_metered) return "This is a standard connection. The bill prints no net-metering label, no export readings and no net-metering credit, only ordinary consumption readings.";
  return `This is a net-metered (solar) connection. The bill shows: ${c.evidence.join("; ")}.`;
}

function highest(f: Facts): string | null {
  const h = f.highest_usage;
  if (!h) return null;
  const before = readings(h.in_12_months_before_this_bill);
  const including = readings(h.in_12_months_ending_with_this_bill);
  const span = `${h.months_counted} months before this bill (${h.first_month} to ${h.last_month})`;
  return before === including
    ? `The highest was ${before}, out of the ${span}. It is still the highest if this bill's month is counted.`
    : `In the ${span}, the highest was ${before}. In the 12 months ending with this bill, the highest was ${including}.`;
}

function fuel(f: Facts): string {
  const x = f.fuel_adjustment;
  const month = x.month_it_applies_to ? `for units used in ${x.month_it_applies_to}` : "but the bill doesn't clearly show which month it is for";
  if (x.charges_line_amount !== null && x.separately_printed_total_fpa !== null) {
    return `The fuel adjustment charge is ${pkr(x.charges_line_amount)}, ${month}. The bill also prints a Total FPA of ${pkr(x.separately_printed_total_fpa)}, which includes taxes on it.`;
  }
  const amount = x.separately_printed_total_fpa ?? x.charges_line_amount;
  return amount === null ? "The bill doesn't show a fuel adjustment (FPA or FCA) amount or month." : `The fuel adjustment is ${pkr(amount)}, ${month}.`;
}

function late(f: Facts): string {
  const x = f.late_payment;
  const credit = x.payable_within_due_date !== null && x.payable_within_due_date < 0;
  const due = x.due_date ? `The due date is ${dueDate(x.due_date)}${x.payable_within_due_date === null ? "" : credit ? `, and the bill is in credit by ${pkr(-x.payable_within_due_date)}` : `, and ${pkr(x.payable_within_due_date)} is payable by then`}.` : "The due date can't be read from this bill.";
  if ((x.payable_within_due_date ?? 1) <= 0) return `${due} Nothing is owed on this bill, so no late payment surcharge applies.`;
  const stages = x.periods.filter((p) => p.surcharge !== null || p.payable !== null);
  if (!stages.length) return `${due} The late payment surcharge can't be read from this bill.`;
  const text = stages.map((p, i) => {
    const printed = /\d{1,2}\W[a-z]{3}|\d{1,2}\/\d{1,2}/i.test(p.period) ? `printed as "${p.period.trim()}"` : "whose cut-off date isn't printed clearly";
    const add = p.surcharge === null ? "" : `the surcharge is ${pkr(p.surcharge)}`;
    const pay = p.payable === null ? "" : `the total to pay is ${pkr(p.payable)}`;
    return `In the ${i ? "second" : "first"} late period, ${printed}, ${[add, pay].filter(Boolean).join(" and ")}.`;
  });
  return `${due} After the due date a surcharge is added. ${text.join(" ")} Only one of these applies, depending on when you pay.`;
}

function lastYear(f: Facts, record: BillRecord): string {
  const s = f.same_month_last_year;
  if (!s) return `The bill doesn't show ${record.level1.units_consumed === null ? "a single units figure for this month" : "units for the same month last year"}, so they can't be compared.`;
  const { change: c } = s;
  if (c.direction === "the same") return `Usage is the same: ${units(s.this_month.units)} in both ${s.this_month.month} and ${s.last_year.month}.`;
  return `${c.direction === "higher" ? "Yes, usage is higher" : "No, usage is lower"}: ${units(s.this_month.units)} in ${s.this_month.month} against ${units(s.last_year.units)} in ${s.last_year.month}. That is ${units(c.absolute_difference_units)} ${c.direction}${c.percent === null ? "" : `, or ${c.percent}%`}.`;
}

function average(f: Facts): string | null {
  const a = f.average_usage;
  if (!a) return null;
  const base = `The average is ${units(a.average_units)} a month over the ${a.months_counted} months before this bill (${a.first_month} to ${a.last_month}, ${units(a.total_units)} in total).`;
  const c = a.this_month_against_average;
  if (!a.this_month || !c) return `${base} The bill doesn't print a single units figure for this month to compare.`;
  return `${base} This month's ${units(a.this_month.units)} are ${c.direction === "the same" ? "the same as the average" : `${units(c.absolute_difference_units)} ${c.direction === "higher" ? "above" : "below"} it${c.percent === null ? "" : `, or ${c.percent}%`}`}.`;
}

function seasonal(f: Facts): string {
  const s = f.summer_and_winter;
  if (!("summer_total" in s) || s.summer_total === undefined) return "The history doesn't include all the summer and winter months, so they can't be compared.";
  const more = s.total_difference! >= 0;
  return `Summer was ${readings(s.summer)}, ${units(s.summer_total)} in total. Winter was ${readings(s.winter)}, ${units(s.winter_total!)} in total. Summer usage was ${units(Math.abs(s.total_difference!))} ${more ? "more" : "less"} than winter over the three months, or about ${units(Math.abs(s.monthly_average_difference!))} ${more ? "more" : "less"} a month.`;
}

function paid(f: Facts): string {
  const p = f.payments;
  if (!("all_payments" in p) || !p.all_payments) return "The bill doesn't show any payment history, so this can't be confirmed.";
  const amount = (n: number | null) => (n === null ? "an amount that isn't readable" : pkr(n));
  const none = p.months_with_no_payment_shown!;
  const partial = p.months_with_payment_information! < 12;
  const arrears = p.arrears_on_this_bill;
  const parts: string[] = [];
  if (none.length) {
    parts.push(`Not every month. No payment is shown for ${plural(none.length, "month")} of the ${p.months_with_payment_information} listed: ${list(none.map((m) => `${m.month} (billed ${amount(m.billed)})`))}. A payment is shown for the other ${p.months_paid_count}.`);
    parts.push("An unpaid amount may have been carried forward and paid with a later bill, but the bill doesn't state this.");
  } else if (partial) {
    parts.push(`This can only be partly confirmed. The bill shows payments for ${p.months_with_payment_information} months, not 12, and a payment is shown for each of them: ${list(p.all_payments.map((m) => `${m.month} (billed ${amount(m.billed)}, paid ${amount(m.paid)})`))}. The other months aren't shown on this bill, which doesn't mean they are unpaid.`);
  } else if (p.months_paid_count === p.months_with_payment_information) {
    parts.push(`Yes. A payment is shown for all ${p.months_with_payment_information} months, from ${p.first_month} to ${p.last_month}.`);
  } else {
    parts.push("No missed payment is shown.");
  }
  if (p.months_in_credit_with_nothing_to_pay_count) parts.push(`${plural(p.months_in_credit_with_nothing_to_pay_count, "month")} show a credit balance, so there was nothing to pay.`);
  const short = p.months_paid_less_than_billed!;
  if (short.length) parts.push(`Less than the billed amount was paid in ${list(short.map((m) => `${m.month} (billed ${amount(m.billed)}, paid ${amount(m.paid)})`))}.`);
  if (p.payment_dates_look_earlier) parts.push("Some payment dates are earlier than the month on the same row, so those payments may belong to earlier bills.");
  const over = p.months_paid_more_than_billed!;
  if (over.length) parts.push(`More than the billed amount was paid in ${list(over.map((m) => `${m.month} (billed ${amount(m.billed)}, paid ${amount(m.paid)})`))}. The bill doesn't say why.`);
  if (arrears !== null && arrears > 1) parts.push(`This bill also shows arrears of ${pkr(arrears)}.`);
  return parts.join(" ");
}

function recent(f: Facts): string | null {
  const x = f.last_three_months.ending_with_this_bill;
  if (!x) return null;
  const { first_to_last: whole, latest_step: step } = x;
  const word = { higher: "up", lower: "down", "the same": "unchanged" } as Record<string, string>;
  return `Usage went ${x.direction} over the latest three months shown: ${readings(x.months)}. From first to last that is ${word[whole.direction]} ${units(whole.absolute_difference_units)}${whole.percent === null ? "" : ` (${whole.percent}%)`}. The latest change was ${word[step.direction]} ${units(step.absolute_difference_units)}.`;
}

function forecast(f: Facts): string | null {
  const x = f.next_month_forecast;
  if (!x) return null;
  const start = `About ${units(x.estimate_units)} in ${x.month}. This is an estimate.`;
  const tail = `For comparison, the 12-month average is ${units(x.twelve_month_average)}.`;
  if (x.year_on_year_ratio !== undefined) {
    return `${start} The same month last year was ${units(x.same_month_last_year!)}, adjusted for this month's usage being ${x.year_on_year_ratio} times that of the same month last year. ${tail}`;
  }
  const average = `the average of the latest ${x.recent_months_counted} months (${units(x.recent_months_average!)})`;
  return x.same_month_last_year === null
    ? `${start} It is ${average}, because the same month last year isn't shown. ${tail}`
    : `${start} It is midway between ${average} and the same month last year (${units(x.same_month_last_year)}). ${tail}`;
}

function budget(f: Facts): string {
  const b = f.costs.even_monthly_budget;
  if (!("estimate" in b) || b.estimate === undefined) return "The bill doesn't show enough billed amounts to estimate a monthly budget.";
  if (b.estimate <= 0) return "The billed amounts in the history are mostly credits, so there is no monthly cost to set aside based on this bill.";
  if ("average_cost_per_unit" in b && b.average_cost_per_unit !== undefined) {
    return `About ${pkr(b.estimate)} a month. This is an estimate, because the bill shows amounts for only ${b.months_with_billed_amounts!.length} months: ${pkr(b.total_billed!)} for ${units(b.total_units!)}, or about ${pkr(b.average_cost_per_unit)} per unit. That is multiplied by the 12-month average of ${units(b.twelve_month_average_units!)}.`;
  }
  const alternative = "alternative_from_payments" in b ? b.alternative_from_payments : undefined;
  return `About ${pkr(b.estimate)} a month. This is an estimate: the ${b.months} monthly bills add up to ${pkr(b.total_billed!)}, divided by ${b.months}.${alternative
    ? ` Some months show no payment, so later bills may include unpaid amounts from earlier ones, which makes this less certain. Using payments of ${pkr(alternative.total_paid)}${(alternative.arrears_now ?? 0) > 0 ? ` plus current arrears of ${pkr(alternative.arrears_now!)}` : ""} instead gives about ${pkr(alternative.estimate)} a month.` : ""}`;
}

function sameUnits(f: Facts): string {
  const x = f.costs.bill_if_same_units_as_last_month;
  const cost = f.costs.this_month_cost_excluding_arrears;
  if (!x || cost === null || f.costs.cost_per_unit_this_month === null) return "The bill doesn't print the figures needed to estimate this.";
  if (x.last_month.units <= 0) return `Last month (${x.last_month.month}) shows ${units(x.last_month.units)}, so a cost can't be estimated from it.`;
  const actual = x.amount_actually_billed_last_month;
  return `Roughly ${pkr(x.estimate)}, not counting arrears. This is an estimate: ${units(x.last_month.units)} in ${x.last_month.month} multiplied by this bill's average cost of ${pkr(f.costs.cost_per_unit_this_month)} per unit (${pkr(cost)} including taxes and fuel adjustment). Fixed charges and unit rates don't change evenly with usage.${actual !== null ? ` The amount billed in ${x.last_month.month} was ${pkr(actual)}.` : ""}`;
}

/** Plain-language conclusions worked out in code, so the model phrases a verdict instead of reaching its own. */
export function summarise(f: Facts, record: BillRecord): Record<string, string> {
  const topics: Record<string, string | null> = {
    connection_type: connection(f),
    highest_usage_month: highest(f),
    fuel_adjustment: fuel(f),
    late_payment: late(f),
    same_month_last_year: lastYear(f, record),
    average_usage: average(f),
    summer_and_winter: seasonal(f),
    payment_record: paid(f),
    last_three_months: recent(f),
    next_month_usage: forecast(f),
    even_monthly_budget: budget(f),
    bill_for_last_months_units: sameUnits(f),
  };
  return Object.fromEntries(Object.entries(topics).filter((e): e is [string, string] => e[1] !== null));
}
