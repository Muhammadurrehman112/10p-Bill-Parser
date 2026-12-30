import type { LlmClient, JsonRequest } from "../src/lib/llm/types";
import type { Transcription } from "../src/lib/schema";

const history = (rows: string) => rows.trim().split("\n").map((row) => {
  const [month = "", units = "", bill = "", payment = ""] = row.split("|").map((c) => c.trim());
  return { month, units, bill, payment };
});

const blank: Transcription = {
  is_electricity_bill: true, provider: "UNKNOWN", tariff: "", customer_category: "", sanctioned_load: "", bill_month: "",
  reading_date: "", issue_date: "", due_date: "", registers: [], units_consumed: "", charge_lines: [], total_charges: "",
  tax_lines: [], total_taxes: "", current_bill: "", arrears: "",
  fuel_adjustment: { line_amount: "", total_amount: "", month: "", units: "", rate: "" },
  net_metering_evidence: [], net_metering_benefit: "", payable_within_due_date: "", late_payment: [], usage_history: [],
  payment_history: [], paid_stamp_amount: "", other_lines: [], unreadable_fields: [],
};

/** Training bill KESC_0008, transcribed by hand. */
export const kesc0008: Transcription = {
  ...blank, provider: "KE", tariff: "A1-R", customer_category: "STAR", sanctioned_load: "3", bill_month: "Apr-26",
  reading_date: "03-Apr-26", issue_date: "07-Apr-2026", due_date: "21st Apr 2026",
  registers: [{ label: "Energy", flow: "consumed", previous: "8819", current: "8970", multiplying_factor: "", units: "151" }],
  units_consumed: "151",
  charge_lines: [
    { label: "Fixed Charges", type: "fixed", amount: "900.00" },
    { label: "Variable Upto 100 Units (Protected)", type: "energy", amount: "1,054.00" },
    { label: "Variable Upto 200 Units (Protected)", type: "energy", amount: "663.51" },
    { label: "Uniform Quarterly Adjustment", type: "quarterly_adjustment", amount: "52.91" },
    { label: "FCA :Feb-26", type: "fpa", amount: "125.27" },
    { label: "Additional Surcharge (PHL)", type: "surcharge", amount: "64.93" },
  ],
  total_charges: "2,860.62",
  tax_lines: [
    { label: "Electricity Duty", type: "electricity_duty", amount: "29.41" },
    { label: "Sales Tax u/s 3(1)*", type: "gst", amount: "520.21" },
    { label: "MUCT (KMC)", type: "municipal_tax", amount: "20.00" },
  ],
  total_taxes: "569.62", current_bill: "3,430.24", arrears: "-0.53",
  fuel_adjustment: { line_amount: "125.27", total_amount: "", month: "Feb-26", units: "88", rate: "1.4235" },
  payable_within_due_date: "3,430",
  late_payment: [
    { period: "22-Apr - 24-Apr", surcharge: "143.03", payable: "3,574" },
    { period: "After 24-Apr-26", surcharge: "286.06", payable: "3,716" },
  ],
  usage_history: history("Apr-25|141\nMay-25|138\nJun-25|197\nJul-25|239\nAug-25|203\nSep-25|176\nOct-25|173\nNov-25|187\nDec-25|124\nJan-26|96\nFeb-26|88\nMar-26|115\nApr-26|151"),
  payment_history: [
    { bill_month: "03/26", billed: "2,577.31", pay_date: "16-Mar-26", paid: "2577.00" },
    { bill_month: "02/26", billed: "2,782.51", pay_date: "19-Feb-26", paid: "2783.00" },
    { bill_month: "01/26", billed: "2,780.55", pay_date: "15-Jan-26", paid: "2780.00" },
  ],
  paid_stamp_amount: "3430",
};

/** Training bill IESCO_0004, transcribed by hand. */
export const iesco0004: Transcription = {
  ...blank, provider: "IESCO", tariff: "A-1A(01)", customer_category: "Protected", sanctioned_load: "3", bill_month: "SEP 26",
  reading_date: "25 SEP 26", issue_date: "26 SEP 26", due_date: "08 OCT 26",
  registers: [{ label: "", flow: "consumed", previous: "9301", current: "9459", multiplying_factor: "1", units: "158" }],
  units_consumed: "158",
  charge_lines: [
    { label: "Total Electricity Charges", type: "energy", amount: "6102" },
    { label: "Subsidies", type: "subsidy", amount: "3332" },
  ],
  total_charges: "2770", total_taxes: "498", current_bill: "3267", arrears: "0",
  fuel_adjustment: { line_amount: "", total_amount: "267", month: "July 2026", units: "110", rate: "" },
  payable_within_due_date: "3535",
  late_payment: [
    { period: "Till 12-OCT-26", surcharge: "139", payable: "3,674" },
    { period: "After 12-OCT-26", surcharge: "277", payable: "3,812" },
  ],
  usage_history: history("Sep25|20|215|215\nOct25|163|1930|1930\nNov25|148|1971|1971\nDec25|102|1357|1357\nJan26|105|1415|1415\nFeb26|116|2016|2016\nMar26|104|2665|2665\nApr26|133|3130|3130\nMay26|176|3634|3634\nJun26|197|894|3600\nJul26|110|566|0\nAug26|47|3198|3198"),
};

/** Net-metering layout with several registers and credits, modelled on training bill KESC_0004. */
export const netMetered: Transcription = {
  ...kesc0008, customer_category: "NM", units_consumed: "901", bill_month: "Jun-26",
  registers: [
    { label: "Energy - Off Peak", flow: "consumed", previous: "1163.29", current: "1923.73", multiplying_factor: "", units: "760.44" },
    { label: "Energy - Peak", flow: "consumed", previous: "402.35", current: "542.85", multiplying_factor: "", units: "140.5" },
    { label: "Import Energy Off Peak", flow: "exported", previous: "10865.55", current: "12238.4", multiplying_factor: "", units: "1372.85" },
  ],
  net_metering_evidence: ["Customer Type NM", "Net Metering Benefit Rs. -114,640.13"],
  arrears: "-91,877.02",
};

/** The same training bill as the model fills in the K-Electric form. */
export const kesc0008Form = {
  tariff: "A1-R", customer_type: "STAR", sanctioned_load: "3", bill_month: "Apr-26", issue_date: "07-Apr-2026", due_date: "21st Apr 2026",
  reading_date: "03-Apr-26", amount_due_box: "Rs. 3,430", late_box_first_period: "Till 22-Apr - 24-Apr", late_box_first_amount: "Rs.3,574",
  late_box_second_period: "After 24-Apr", late_box_second_amount: "Rs.3,716",
  units_this_month: "151", meter_rows: [{ label: "Energy", previous: "8819", current: "8970", units: "151" }],
  calculation_rows: [
    ...kesc0008.charge_lines.map(({ label, amount }) => ({ label, amount })), { label: "Electricity Charges", amount: "2,860.62" },
    ...kesc0008.tax_lines.map(({ label, amount }) => ({ label, amount })), { label: "Taxes and Duties", amount: "569.62" },
    { label: "Electricity Charges for current month", amount: "3,430.24" }, { label: "Opening Balance", amount: "2,576.47" },
    { label: "Payments/Adjustment", amount: "-2,577.00" }, { label: "Previous Dues", amount: "-0.53" }, { label: "Remaining Dues", amount: "-0.53" },
    { label: "Current Bill Amount", amount: "3,430.24" }, { label: "Amount Payable within Due Date", amount: "3,430" },
    { label: "Late Payment Surcharge (5%)", amount: "143.03" }, { label: "Late Payment Surcharge (10%)", amount: "286.06" },
    { label: "Amount Payable from 22-Apr - 24-Apr with 5% LPS", amount: "3,574" }, { label: "Amount Payable after 24-Apr-26 with 10% LPS", amount: "3,716" },
  ],
  usage_chart: ["Apr 141", "May 138", "Jun 197", "Jul 239", "Aug 203", "Sep 176", "Oct 173", "Nov 187", "Dec 124", "Jan 96", "Feb 88", "Mar 115", "Apr 151"],
  payment_rows: kesc0008.payment_history.map((p) => ({ month: p.bill_month, billed: p.billed, pay_date: p.pay_date, paid: p.paid })),
  paid_stamp_amount: "3430",
};

/** Training bill IESCO_0004 as the model fills in the LESCO/IESCO summary form. */
export const iesco0004Form = {
  tariff: "A-1A(01)", category: "Protected", sanctioned_load: "3", bill_month: "SEP 26", reading_date: "25 SEP 26", issue_date: "26 SEP 26", due_date: "08 OCT 26",
  meter_rows: [{ mf: "1", previous: "9301", current: "9459", units: "158" }], net_metering_label: "",
  total_electricity_charges: "6102", subsidies: "3332", net_electricity_charges: "2770", taxes: "498", current_bill: "3267",
  right_column_rows: [{ label: "Arrears", amount: "0" }, { label: "Installment", amount: "0" }, { label: "Total FPA", amount: "267" }], grand_total: "3535", fpa_note_month: "July 2026", fpa_note_units: "110",
  payable_within_due_date: "3535", surcharge_left: "139", surcharge_right: "277", payable_after_left_period: "Till 12-OCT-26", payable_after_left: "3,674",
  payable_after_right_period: "After 12-OCT-26", payable_after_right: "3,812",
  history: iesco0004.usage_history.map((h) => [h.month, h.units, h.bill, h.payment].join("|")),
};

/** Returns queued replies and records requests, so tests never contact a model provider. */
export class FakeLlm implements LlmClient {
  readonly label = "fake";
  readonly requests: JsonRequest<unknown>[] = [];
  /** The topic is given to every question. Topic requests aren't counted as calls. */
  constructor(private readonly reply: (request: JsonRequest<unknown>, call: number) => unknown, private readonly topic = "other") {}
  async generateJson<T>(request: JsonRequest<T>): Promise<T> {
    if (request.name === "question_topics") {
      const ids = [...request.text.matchAll(/^(Q\d+):/gm)].map((m) => m[1]!);
      return request.schema.parse(Object.fromEntries(ids.map((id) => [id, this.topic])));
    }
    this.requests.push(request as JsonRequest<unknown>);
    return request.schema.parse(this.reply(request as JsonRequest<unknown>, this.requests.length));
  }
}
