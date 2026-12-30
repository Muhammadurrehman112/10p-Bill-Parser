import { z } from "zod";
import { addMonths, parseAmount, parseMonth } from "./parse";
import type { ChargeType, TaxType, Transcription } from "./schema";

/**
 * One short form per bill layout. Each has a box for every printed label, so the model only copies text.
 * Code below decides what counts as a charge, a tax or a total.
 */
const t = z.string();

export const LayoutSchema = z.object({
  is_electricity_bill: z.boolean(),
  provider: z.enum(["KE", "LESCO", "IESCO", "UNKNOWN"]),
  has_govt_charges_table: z.boolean(),
});
export type Layout = z.infer<typeof LayoutSchema>;

const rows = z.array(z.object({ label: t, amount: t }));

export const KeForm = z.object({
  tariff: t, customer_type: t, sanctioned_load: t, bill_month: t, issue_date: t, due_date: t, reading_date: t,
  amount_due_box: t, late_box_first_period: t, late_box_first_amount: t, late_box_second_period: t, late_box_second_amount: t,
  units_this_month: t,
  meter_rows: z.array(z.object({ label: t, previous: t, current: t, units: t })),
  calculation_rows: rows,
  usage_chart: z.array(t),
  payment_rows: z.array(z.object({ month: t, billed: t, pay_date: t, paid: t })),
  paid_stamp_amount: t,
});

const discoHead = { tariff: t, category: t, sanctioned_load: t, bill_month: t, reading_date: t, issue_date: t, due_date: t };
const discoTail = {
  payable_within_due_date: t,
  surcharge_left: t, surcharge_right: t,
  payable_after_left_period: t, payable_after_left: t, payable_after_right_period: t, payable_after_right: t,
  history: z.array(t),
};
const discoMeter = z.array(z.object({ mf: t, previous: t, current: t, units: t }));

export const SummaryForm = z.object({
  ...discoHead, meter_rows: discoMeter, net_metering_label: t,
  total_electricity_charges: t, subsidies: t, net_electricity_charges: t, taxes: t, current_bill: t,
  right_column_rows: rows, grand_total: t,
  fpa_note_month: t, fpa_note_units: t,
  ...discoTail,
});

export const ItemisedForm = z.object({
  ...discoHead, meter_rows: discoMeter, net_metering_label: t, fpa_note: t,
  units_consumed: t, cost_of_electricity: t, meter_rent: t, service_rent: t, fuel_price_adjustment: t, fc_surcharge: t,
  quarterly_tariff_adjustment: t, fixed_charges: t, other_charge_rows: rows, charges_total: t,
  electricity_duty: t, tv_fee: t, gst: t, income_tax: t, extra_tax: t, further_tax: t, rs_tax: t,
  gst_on_fpa: t, extra_tax_on_fpa: t, further_tax_on_fpa: t, income_tax_on_fpa: t, ed_on_fpa: t, rs_tax_on_fpa: t, govt_total: t,
  arrears: t, current_bill: t, installment: t, subsidies: t, total_fpa: t,
  ...discoTail,
});

export function chargeType(label: string): ChargeType {
  if (/subsid|relief/i.test(label)) return "subsidy";
  if (/fixed/i.test(label)) return "fixed";
  if (/quarter|\bqta\b/i.test(label)) return "quarterly_adjustment";
  if (/\bf[cp]a\b|fuel/i.test(label)) return "fpa";
  if (/surcharge/i.test(label)) return "surcharge";
  if (/\brent\b/i.test(label)) return "meter_rent";
  if (/variable|energy|cost of electricity|electricity charges/i.test(label)) return "energy";
  return "other";
}
export function taxType(label: string): TaxType {
  if (/extra|further/i.test(label)) return "other_tax";
  if (/duty|^ed\b/i.test(label)) return "electricity_duty";
  if (/income|withholding/i.test(label)) return "income_tax";
  if (/sales tax|\bgst\b/i.test(label)) return "gst";
  if (/muct|kmc|municipal/i.test(label)) return "municipal_tax";
  return "other_tax";
}
const charges = (rows: { label: string; amount: string }[]) => rows.map((r) => ({ ...r, type: chargeType(r.label) }));
const taxes = (rows: { label: string; amount: string }[]) => rows.map((r) => ({ ...r, type: taxType(r.label) }));
const others = (rows: Record<string, string>) => Object.entries(rows).map(([label, amount]) => ({ label, amount }));

/** Chart bars run left to right and end with the bill month, so each bar's year follows from its position. */
export function chartHistory(bars: string[], billMonth: string) {
  const end = parseMonth(billMonth);
  if (!end) return [];
  const rows: { month: string; units: string; bill: string; payment: string }[] = [];
  let expected = end;
  for (const bar of [...bars].reverse()) {
    const match = bar.match(/^\s*([a-z]{3})[a-z]*\W*(?:20\d\d\W+)?(.*)$/i);
    if (!match) continue;
    // Search back from the expected month, so a skipped bar doesn't shift every earlier one.
    for (let back = 0; back < 12; back++) {
      const month = addMonths(expected, -back);
      if (parseMonth(`${match[1]} ${month.slice(0, 4)}`) !== month) continue;
      rows.unshift({ month, units: match[2]!, bill: "", payment: "" });
      expected = addMonths(month, -1);
      break;
    }
  }
  return rows;
}

const tableHistory = (rows: string[]) => rows.map((row) => {
  const [month = "", ...cells] = row.split("|").map((c) => c.trim());
  // A status such as "EX", or an empty adjustment column, is sometimes copied as an extra cell.
  if (cells.length > 3 && !/\d/.test(cells[0]!)) cells.shift();
  while (cells.length > 3 && cells.includes("")) cells.splice(cells.indexOf(""), 1);
  const [units = "", bill = "", payment = ""] = cells;
  return { month, units, bill, payment };
});

const base = { is_electricity_bill: true, unreadable_fields: [] };

function fromKe(f: z.infer<typeof KeForm>): Transcription {
  const table = f.calculation_rows.map((r) => ({ ...r, label: r.label.trim() }));
  const find = (pattern: RegExp) => table.find((r) => pattern.test(r.label));
  const amount = (pattern: RegExp) => find(pattern)?.amount ?? "";
  // The subtotal rows mark where the charges end and where the taxes end.
  const isChargesTotal = /^electricity charges$/i;
  const isTaxesTotal = /^taxes and duties$/i;
  const chargesEnd = table.findIndex((r) => isChargesTotal.test(r.label));
  const taxesEnd = table.findIndex((r) => isTaxesTotal.test(r.label));
  const chargeRows = chargesEnd < 0 ? [] : table.slice(0, chargesEnd);
  const taxRows = taxesEnd < 0 ? [] : table.slice(chargesEnd + 1, taxesEnd);
  const fca = chargeRows.find((r) => chargeType(r.label) === "fpa");
  const firstLate = find(/^amount payable from/i);
  const secondLate = find(/^amount payable after/i);
  const period = (label: string) => label.replace(/^amount payable (from )?/i, "").replace(/\s*with .*$/i, "");
  const benefit = amount(/^net metering benefit/i);
  const exported = f.meter_rows.filter((r) => /import|export/i.test(r.label));
  return {
    ...base, provider: "KE", tariff: f.tariff, customer_category: f.customer_type, sanctioned_load: f.sanctioned_load,
    bill_month: f.bill_month, reading_date: f.reading_date, issue_date: f.issue_date, due_date: f.due_date,
    registers: f.meter_rows.map((r) => ({ ...r, multiplying_factor: "", flow: exported.includes(r) ? "exported" : "consumed" })),
    units_consumed: f.units_this_month,
    charge_lines: charges(chargeRows), total_charges: amount(isChargesTotal),
    tax_lines: taxes(taxRows), total_taxes: amount(isTaxesTotal),
    current_bill: amount(/^electricity charges for current month/i) || amount(/^current bill amount/i), arrears: amount(/^previous dues/i),
    fuel_adjustment: { line_amount: fca?.amount ?? "", total_amount: "", month: fca?.label.replace(/^.*?f[cp]a\W*/i, "") ?? "", units: "", rate: "" },
    net_metering_evidence: [
      /^nm$/i.test(f.customer_type.trim()) ? "Customer Type NM" : "",
      benefit ? `Net Metering Benefit ${benefit}` : "",
      ...exported.map((r) => `Meter row "${r.label}"`),
    ].filter(Boolean),
    net_metering_benefit: benefit,
    payable_within_due_date: amount(/within due date/i) || f.amount_due_box,
    late_payment: [
      { period: firstLate ? period(firstLate.label) : f.late_box_first_period, surcharge: amount(/^late payment surcharge.*\b5\s*%/i), payable: firstLate?.amount ?? f.late_box_first_amount },
      { period: secondLate ? period(secondLate.label) : f.late_box_second_period, surcharge: amount(/^late payment surcharge.*\b10\s*%/i), payable: secondLate?.amount ?? f.late_box_second_amount },
    ],
    usage_history: chartHistory(f.usage_chart, f.bill_month),
    payment_history: f.payment_rows.map((r) => ({ bill_month: r.month, billed: r.billed, pay_date: r.pay_date, paid: r.paid })),
    paid_stamp_amount: f.paid_stamp_amount,
    other_lines: table.slice(taxesEnd + 1).filter((r) => /balance|payments/i.test(r.label)),
  };
}

type Disco = z.infer<typeof SummaryForm> | z.infer<typeof ItemisedForm>;
function discoCommon(f: Disco, provider: Transcription["provider"]) {
  const netMetered = /net\s*meter/i.test(f.net_metering_label);
  const single = f.meter_rows.length === 1;
  return {
    ...base, provider, tariff: f.tariff, customer_category: f.category, sanctioned_load: f.sanctioned_load,
    bill_month: f.bill_month, reading_date: f.reading_date, issue_date: f.issue_date, due_date: f.due_date,
    registers: f.meter_rows.map((r) => ({
      label: "", previous: r.previous, current: r.current, units: r.units, multiplying_factor: r.mf,
      flow: single || !netMetered ? "consumed" as const : "unknown" as const, // net-metering rows aren't labelled
    })),
    net_metering_evidence: netMetered ? [f.net_metering_label] : [], net_metering_benefit: "",
    payable_within_due_date: f.payable_within_due_date,
    late_payment: [
      { period: f.payable_after_left_period, surcharge: f.surcharge_left, payable: f.payable_after_left },
      { period: f.payable_after_right_period, surcharge: f.surcharge_right, payable: f.payable_after_right },
    ],
    usage_history: tableHistory(f.history), payment_history: [], paid_stamp_amount: "",
  };
}

interface Breakdown { total: string; subsidies: string; net: string; taxes: string; current: string }

/** True when the labels fit the bill's own arithmetic: total − subsidies = net, and net + taxes = current bill. */
function agrees(b: Breakdown): boolean {
  const [total, net, tax, current] = [b.total, b.net, b.taxes, b.current].map(parseAmount);
  if (total == null || net == null || tax == null || current == null) return false;
  return Math.abs(total - Math.abs(parseAmount(b.subsidies) ?? 0) - net) <= 1 && Math.abs(net + tax - current) <= 1;
}

/**
 * When "Subsidies" is blank, the values below it can be copied one row too high. Moving them back is accepted only
 * if the arithmetic then agrees. This changes which label a printed value belongs to, never the value.
 */
export function alignBreakdown(b: Breakdown, grandTotal: string): Breakdown {
  if (agrees(b)) return b;
  const values = [b.total, b.subsidies, b.net, b.taxes, b.current, grandTotal].filter((v) => v.trim());
  const shifted = { total: values[0] ?? "", subsidies: "", net: values[1] ?? "", taxes: values[2] ?? "", current: values[3] ?? "" };
  return agrees(shifted) ? shifted : b;
}

function fromSummary(f: z.infer<typeof SummaryForm>, provider: Transcription["provider"]): Transcription {
  const b = alignBreakdown({ total: f.total_electricity_charges, subsidies: f.subsidies, net: f.net_electricity_charges, taxes: f.taxes, current: f.current_bill }, f.grand_total);
  const right = f.right_column_rows;
  const amount = (pattern: RegExp) => right.find((r) => pattern.test(r.label))?.amount ?? "";
  // "39411 / 2" is an amount and its age in months, a format only arrears use.
  const arrears = right.find((r) => /\d\s*\/\s*\d/.test(r.amount))?.amount ?? amount(/arrear/i);
  const totalFpa = amount(/fpa/i);
  return {
    ...discoCommon(f, provider),
    current_bill: b.current, arrears,
    units_consumed: f.meter_rows.length === 1 ? f.meter_rows[0]!.units : "",
    charge_lines: charges([{ label: "Total Electricity Charges", amount: b.total }, { label: "Subsidies", amount: b.subsidies }]),
    total_charges: b.net, tax_lines: [], total_taxes: b.taxes,
    // The note only exists on bills that print a Total FPA, so without one its month can't be real.
    fuel_adjustment: { line_amount: "", total_amount: totalFpa, month: totalFpa ? f.fpa_note_month : "", units: totalFpa ? f.fpa_note_units : "", rate: "" },
    other_lines: [...right.filter((r) => /install|adjust/i.test(r.label)), { label: "Grand Total", amount: f.grand_total }],
  };
}

/** Labels of the government table, which stands beside the charges table and is sometimes copied into it. */
const isGovtLabel = (label: string) => /duty|\bgst\b|\btax\b|tv fee|on fpa/i.test(label);

function fromItemised(f: z.infer<typeof ItemisedForm>, provider: Transcription["provider"]): Transcription {
  return {
    ...discoCommon(f, provider),
    current_bill: f.current_bill, arrears: f.arrears,
    units_consumed: f.units_consumed,
    charge_lines: charges([
      { label: "Cost of Electricity", amount: f.cost_of_electricity }, { label: "Meter Rent", amount: f.meter_rent },
      { label: "Service Rent", amount: f.service_rent }, { label: "Fuel Price Adjustment", amount: f.fuel_price_adjustment },
      { label: "F.C Surcharge", amount: f.fc_surcharge }, { label: "Quarterly Tariff Adjustment", amount: f.quarterly_tariff_adjustment },
      { label: "Fixed Charges", amount: f.fixed_charges }, ...f.other_charge_rows.filter((r) => !isGovtLabel(r.label)),
    ]),
    total_charges: f.charges_total,
    tax_lines: taxes([
      { label: "Electricity Duty", amount: f.electricity_duty }, { label: "TV Fee", amount: f.tv_fee }, { label: "GST", amount: f.gst },
      { label: "Income Tax", amount: f.income_tax }, { label: "Extra Tax", amount: f.extra_tax }, { label: "Further Tax", amount: f.further_tax },
      { label: "RS Tax", amount: f.rs_tax }, { label: "GST on FPA", amount: f.gst_on_fpa }, { label: "Extra Tax on FPA", amount: f.extra_tax_on_fpa },
      { label: "Further Tax on FPA", amount: f.further_tax_on_fpa }, { label: "Income Tax on FPA", amount: f.income_tax_on_fpa },
      { label: "ED on FPA", amount: f.ed_on_fpa }, { label: "RS Tax on FPA", amount: f.rs_tax_on_fpa },
    ]),
    total_taxes: f.govt_total,
    fuel_adjustment: {
      line_amount: f.fuel_price_adjustment, total_amount: f.total_fpa,
      month: f.fpa_note.match(/[a-z]{3}\W?\d{2,4}(?=\s*@|\s*$)/i)?.[0] ?? "", units: "", rate: f.fpa_note.split("@")[1] ?? "",
    },
    other_lines: others({ Installment: f.installment, Subsidies: f.subsidies }),
  };
}

export interface BillForm { name: string; schema: z.ZodObject<Record<string, z.ZodType>>; toTranscription(value: object): Transcription }

export function formFor({ provider, has_govt_charges_table }: Layout): BillForm {
  if (provider === "KE") {
    return { name: "ke", schema: KeForm, toTranscription: (v) => fromKe(v as z.infer<typeof KeForm>) };
  }
  return has_govt_charges_table
    ? { name: "itemised", schema: ItemisedForm, toTranscription: (v) => fromItemised(v as z.infer<typeof ItemisedForm>, provider) }
    : { name: "summary", schema: SummaryForm, toTranscription: (v) => fromSummary(v as z.infer<typeof SummaryForm>, provider) };
}
