import { runChecks } from "./checks";
import { addMonths, monthLabel } from "./parse";
import type { BillRecord, HistoryMonth } from "./schema";

const round = (n: number, places = 2) => Number(n.toFixed(places));
const total = (values: number[]) => round(values.reduce((a, b) => a + b, 0));
const exactMean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const mean = (values: number[]) => round(exactMean(values));
const percent = (part: number, whole: number) => (whole > 0 ? round((part / whole) * 100, 1) : null);

type Reading = { month: string; units: number };
const named = (r: Reading) => ({ month: monthLabel(r.month), units: r.units });

function change(from: number, to: number) {
  const exact = to - from; // the percentage uses unrounded values, so an average doesn't shift it
  const difference = round(exact);
  return {
    difference_units: difference,
    absolute_difference_units: Math.abs(difference),
    percent: from > 0 ? percent(Math.abs(exact), from) : null,
    direction: difference > 0 ? "higher" : difference < 0 ? "lower" : "the same",
  };
}

function highest(readings: Reading[]) {
  const max = Math.max(...readings.map((r) => r.units));
  return readings.filter((r) => r.units === max).map(named);
}

function seasons(window: Reading[]) {
  const pick = (months: string[]) => window.filter((r) => months.includes(r.month.slice(5)));
  const summer = pick(["06", "07", "08"]);
  const winter = pick(["12", "01", "02"]);
  if (summer.length < 3 || winter.length < 3) {
    return { note: "The history doesn't include all six summer and winter months.", summer: summer.map(named), winter: winter.map(named) };
  }
  const s = total(summer.map((r) => r.units));
  const w = total(winter.map((r) => r.units));
  return {
    summer: summer.map(named), winter: winter.map(named),
    summer_total: s, winter_total: w, total_difference: round(s - w),
    summer_monthly_average: round(s / 3), winter_monthly_average: round(w / 3), monthly_average_difference: round((s - w) / 3),
    percent_more_than_winter: w > 0 ? percent(s - w, w) : null,
  };
}

function trend(recent: Reading[]) {
  if (recent.length < 3) return null;
  const [a, b, c] = recent.map((r) => r.units) as [number, number, number];
  const direction = c > b && b > a ? "up every month" : c < b && b < a ? "down every month" : c > a ? "up overall, but not steadily" : c < a ? "down overall, but not steadily" : "unchanged overall";
  return { months: recent.map(named), direction, first_to_last: change(a, c), latest_step: change(b, c) };
}

/** Next month's estimate: the same month last year, scaled by this year's change when that change is plausible. */
function forecast(billMonth: string, units: number | null, window: Reading[]) {
  if (!window.length) return null;
  const nextMonth = addMonths(billMonth, 1);
  const at = (month: string) => window.find((r) => r.month === month)?.units ?? null;
  const nextLastYear = at(addMonths(billMonth, -11));
  const thisLastYear = at(addMonths(billMonth, -12));
  const average = mean(window.map((r) => r.units));
  const base = { month: monthLabel(nextMonth), same_month_last_year: nextLastYear, twelve_month_average: average };

  if (nextLastYear !== null && nextLastYear > 0 && thisLastYear !== null && thisLastYear > 0 && units !== null && units > 0) {
    const ratio = units / thisLastYear;
    if (ratio >= 0.5 && ratio <= 2) {
      return {
        ...base, estimate_units: Math.round(nextLastYear * ratio), this_month_last_year: thisLastYear, year_on_year_ratio: round(ratio),
        method: "Units in the same month last year, multiplied by this month's units divided by the same month last year.",
      };
    }
  }
  const recent = [...window.slice(-2).map((r) => r.units), ...(units === null ? [] : [units])];
  const parts = nextLastYear === null ? [mean(recent)] : [mean(recent), nextLastYear];
  return {
    ...base, estimate_units: Math.round(mean(parts)), year_on_year_ratio: undefined, recent_months_average: mean(recent), recent_months_counted: recent.length,
    method: nextLastYear === null
      ? "The average of the most recent months, because the same month last year isn't shown."
      : "Midway between the average of the most recent months (including this one) and the same month last year. This month is too different from a year ago to scale directly.",
  };
}

function payments(history: HistoryMonth[], arrears: number | null) {
  const shown = history.filter((h) => h.payment !== null || h.payment_blank);
  if (!shown.length) return { note: "The bill doesn't show any payment history." };
  const describe = (h: HistoryMonth) => ({ month: monthLabel(h.month), billed: h.bill, paid: h.payment, pay_date: h.pay_date });
  // A bill in credit needs no payment, so a blank there isn't a missed one.
  const inCredit = shown.filter((h) => h.bill !== null && h.bill <= 0 && !h.payment);
  const none = shown.filter((h) => !h.payment && !inCredit.includes(h));
  const paid = shown.filter((h) => h.payment);
  const short = paid.filter((h) => h.bill !== null && h.payment! < h.bill - 1);
  const over = paid.filter((h) => h.bill !== null && h.payment! > h.bill + 1);
  return {
    months_with_payment_information: shown.length,
    first_month: monthLabel(shown[0]!.month), last_month: monthLabel(shown.at(-1)!.month),
    months_paid_count: paid.length,
    months_with_no_payment_shown_count: none.length, months_with_no_payment_shown: none.map(describe),
    months_in_credit_with_nothing_to_pay_count: inCredit.length,
    months_paid_less_than_billed: short.map(describe), months_paid_more_than_billed: over.map(describe),
    payment_dates_look_earlier: paid.some((h) => h.pay_date !== null && h.pay_date.slice(0, 7) < h.month),
    all_payments: shown.map(describe), arrears_on_this_bill: arrears,
    notes: [
      shown.length < 12 ? `The bill shows payments for only ${shown.length} months, not 12, so the other months can't be confirmed.` : "",
      none.length ? "An unpaid amount may have been carried forward and paid with a later bill. The bill doesn't state this directly." : "",
      over.length ? "Paying more than the billed amount may reflect a late payment surcharge or an advance payment. The bill doesn't say which." : "",
    ].filter(Boolean),
  };
}

function costs(record: BillRecord, window: Reading[]) {
  const { level1: b, details: d } = record;
  // Some layouts print "Total FPA" outside the current bill, so it has to be added to get this month's full cost.
  const separateFpa = d.fuel_adjustment.total_amount ?? 0;
  const monthCost = b.current_bill === null ? null : round(b.current_bill + separateFpa);
  const perUnit = monthCost !== null && b.units_consumed && b.units_consumed > 0 ? monthCost / b.units_consumed : null;
  const last = window.at(-1);
  const lastBill = d.history.find((h) => h.month === last?.month)?.bill ?? null;
  const averageUnits = window.length ? exactMean(window.map((r) => r.units)) : null;
  const billed = d.history.slice(-12).filter((h) => h.bill !== null);
  const billedTotal = total(billed.map((h) => h.bill!));
  const paidTotal = total(billed.map((h) => h.payment ?? 0));
  const unpaidMonths = billed.some((h) => !h.payment && h.bill! > 0);

  return {
    this_month_cost_excluding_arrears: monthCost,
    this_month_cost_parts: { current_bill: b.current_bill, separately_printed_total_fpa: separateFpa || null },
    share_of_current_bill: !b.current_bill || b.current_bill <= 0 ? [] : [
      ...b.charges.map((c, i) => ({ line: d.charge_labels[i] || c.type, amount: c.amount })),
      ...b.taxes.map((x, i) => ({ line: d.tax_labels[i] || x.type, amount: x.amount })),
      ...(b.total_taxes === null ? [] : [{ line: "All taxes", amount: b.total_taxes }]),
    ].map((l) => ({ ...l, percent: percent(l.amount, b.current_bill!) })),
    cost_per_unit_this_month: perUnit === null ? null : round(perUnit),
    bill_if_same_units_as_last_month: perUnit === null || !last ? null : {
      last_month: named(last), estimate: Math.round(last.units * perUnit), amount_actually_billed_last_month: lastBill,
      method: "Last month's units multiplied by this bill's average cost per unit, including taxes and excluding arrears. Fixed charges and unit slabs don't scale exactly, so it's rough.",
    },
    even_monthly_budget: billed.length >= 12 ? {
      estimate: Math.round(billedTotal / billed.length), total_billed: billedTotal, months: billed.length,
      method: `Total of the ${billed.length} monthly bills in the history, divided by ${billed.length}.`,
      ...(unpaidMonths && {
        caution: "Some months show no payment, so later bills may include unpaid amounts from earlier ones, and the total billed may count them twice.",
        alternative_from_payments: {
          total_paid: paidTotal, arrears_now: b.arrears, estimate: Math.round((paidTotal + Math.max(b.arrears ?? 0, 0)) / billed.length),
          method: "Total payments shown plus current arrears, divided by the number of months.",
        },
      }),
    } : (() => {
      const known = [
        ...billed.map((h) => ({ month: h.month, bill: h.bill!, units: h.units })),
        ...(b.bill_month && monthCost !== null ? [{ month: b.bill_month, bill: monthCost, units: b.units_consumed }] : []),
      ].filter((k) => k.units !== null && k.units > 0);
      const units = total(known.map((k) => k.units!));
      if (!known.length || averageUnits === null || units <= 0) return { note: "The bill doesn't show enough billed amounts to estimate a yearly average." };
      const amount = total(known.map((k) => k.bill));
      const rate = amount / units;
      return {
        estimate: Math.round(averageUnits * rate), months_with_billed_amounts: known.map((k) => ({ month: monthLabel(k.month), billed: k.bill, units: k.units })),
        total_billed: amount, total_units: units, average_cost_per_unit: round(rate), twelve_month_average_units: round(averageUnits),
        method: `The bill shows amounts for only ${known.length} months, so this uses their average cost per unit multiplied by the 12-month average units.`,
      };
    })(),
  };
}

/** All figures the answers rely on, calculated in code from the bill record. */
export function buildFacts(record: BillRecord) {
  const { level1: b, details: d } = record;
  const window: Reading[] = d.history.filter((h) => h.units !== null).slice(-12).map((h) => ({ month: h.month, units: h.units! }));
  const current: Reading | null = b.bill_month && b.units_consumed !== null ? { month: b.bill_month, units: b.units_consumed } : null;
  const lastYear = current ? window.find((r) => r.month === addMonths(current.month, -12)) : undefined;
  const average = window.length ? mean(window.map((r) => r.units)) : null;
  const rolling = current ? [...window.filter((r) => r.month !== lastYear?.month), current] : window;
  const isNetMetered = d.net_metering_evidence.length > 0 || d.registers.some((r) => r.flow === "exported");

  return {
    connection: {
      is_net_metered: isNetMetered,
      evidence: d.net_metering_evidence,
      benefit_amount: d.net_metering_benefit,
      if_standard: isNetMetered ? null : "No net-metering label, export reading or net-metering credit is printed, and the bill shows only consumption readings.",
      customer_category: d.category, tariff: b.tariff,
      consumption_register_count: d.registers.filter((r) => r.flow === "consumed").length,
    },
    highest_usage: window.length ? {
      in_12_months_before_this_bill: highest(window),
      in_12_months_ending_with_this_bill: highest(rolling),
      first_month: monthLabel(window[0]!.month), last_month: monthLabel(window.at(-1)!.month), months_counted: window.length,
    } : null,
    fuel_adjustment: {
      charges_line_amount: d.fuel_adjustment.line_amount ?? b.charges.find((c) => c.type === "fpa")?.amount ?? null,
      separately_printed_total_fpa: d.fuel_adjustment.total_amount,
      month_it_applies_to: d.fuel_adjustment.month ? monthLabel(d.fuel_adjustment.month) : null,
      units: d.fuel_adjustment.units, rate_per_unit: d.fuel_adjustment.rate,
      note: d.fuel_adjustment.line_amount !== null && d.fuel_adjustment.total_amount !== null
        ? "Both a charges line and a larger Total FPA are printed. The total also covers taxes on the fuel adjustment." : null,
    },
    late_payment: { due_date: b.due_date, payable_within_due_date: b.payable_within_due_date, periods: d.late_payment,
      note: "Each surcharge is the full amount for its period. The periods are alternatives and aren't added together." },
    same_month_last_year: current && lastYear ? { this_month: named(current), last_year: named(lastYear), change: change(lastYear.units, current.units) } : null,
    average_usage: average === null ? null : {
      months_counted: window.length, first_month: monthLabel(window[0]!.month), last_month: monthLabel(window.at(-1)!.month),
      total_units: total(window.map((r) => r.units)), average_units: average,
      this_month: current ? named(current) : null, this_month_against_average: current ? change(exactMean(window.map((r) => r.units)), current.units) : null,
      average_including_this_month: current ? mean([...window, current].map((r) => r.units)) : null,
    },
    summer_and_winter: seasons(window),
    payments: payments(d.history.slice(-12), b.arrears),
    last_three_months: { ending_with_this_bill: trend([...window, ...(current ? [current] : [])].slice(-3)), before_this_bill: trend(window.slice(-3)) },
    next_month_forecast: b.bill_month ? forecast(b.bill_month, b.units_consumed, window) : null,
    costs: costs(record, window),
    bill_checks: runChecks(record).map(({ name, result, left, right, note }) => ({ name, result, left, right, note })),
    current_bill_shares: b.current_bill !== null && b.current_bill > 0 ? {
      charges_percent: b.total_charges === null ? null : percent(b.total_charges, b.current_bill),
      taxes_percent: b.total_taxes === null ? null : percent(b.total_taxes, b.current_bill),
    } : null,
  };
}
export type Facts = ReturnType<typeof buildFacts>;
