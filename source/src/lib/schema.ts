export const CHARGE_TYPES = [
  "energy", "fixed", "fpa", "quarterly_adjustment", "surcharge", "meter_rent", "subsidy", "other",
] as const;
export const TAX_TYPES = ["gst", "electricity_duty", "income_tax", "municipal_tax", "other_tax"] as const;
export type ChargeType = (typeof CHARGE_TYPES)[number];
export type TaxType = (typeof TAX_TYPES)[number];

/** A bill as printed text ("" when absent). forms.ts builds it from what the model copied, and normalize.ts interprets it. */
export interface Transcription {
  is_electricity_bill: boolean;
  provider: "KE" | "LESCO" | "IESCO" | "UNKNOWN";
  tariff: string;
  customer_category: string;
  sanctioned_load: string;
  bill_month: string;
  reading_date: string;
  issue_date: string;
  due_date: string;
  registers: { label: string; flow: "consumed" | "exported" | "unknown"; previous: string; current: string; multiplying_factor: string; units: string }[];
  units_consumed: string;
  charge_lines: { label: string; type: ChargeType; amount: string }[];
  total_charges: string;
  tax_lines: { label: string; type: TaxType; amount: string }[];
  total_taxes: string;
  current_bill: string;
  arrears: string;
  fuel_adjustment: { line_amount: string; total_amount: string; month: string; units: string; rate: string };
  net_metering_evidence: string[];
  net_metering_benefit: string;
  payable_within_due_date: string;
  late_payment: { period: string; surcharge: string; payable: string }[];
  usage_history: { month: string; units: string; bill: string; payment: string }[];
  payment_history: { bill_month: string; billed: string; pay_date: string; paid: string }[];
  paid_stamp_amount: string;
  other_lines: { label: string; amount: string }[];
  unreadable_fields: string[];
}

/** The Level 1 JSON object defined in section 5.1 of the guide. */
export interface Level1 {
  provider: "KE" | "LESCO" | "IESCO" | null;
  tariff: string | null;
  sanctioned_load_kw: number | null;
  bill_month: string | null;
  reading_date: string | null;
  issue_date: string | null;
  due_date: string | null;
  previous_reading: number | null;
  current_reading: number | null;
  units_consumed: number | null;
  charges: { type: ChargeType; amount: number }[];
  total_charges: number | null;
  taxes: { type: TaxType; amount: number }[];
  total_taxes: number | null;
  current_bill: number | null;
  arrears: number | null;
  payable_within_due_date: number | null;
  payable_after_due_date: number | null;
}

export interface Register {
  label: string;
  flow: "consumed" | "exported" | "unknown";
  previous: number | null;
  current: number | null;
  mf: number | null;
  units: number | null;
}
export interface HistoryMonth {
  month: string;
  units: number | null;
  bill: number | null;
  payment: number | null;
  /** True when the bill prints a payment column but left this month's cell blank. */
  payment_blank: boolean;
  pay_date: string | null;
}

/** Everything Level 2 and the app need beyond Level 1. Never written to level1.csv. */
export interface BillDetails {
  category: string | null;
  registers: Register[];
  charge_labels: string[];
  tax_labels: string[];
  fuel_adjustment: { line_amount: number | null; total_amount: number | null; month: string | null; units: number | null; rate: number | null };
  net_metering_evidence: string[];
  net_metering_benefit: number | null;
  late_payment: { period: string; surcharge: number | null; payable: number | null }[];
  /** Months before the bill month, oldest first. */
  history: HistoryMonth[];
  paid_stamp_amount: number | null;
  other_lines: { label: string; amount: number }[];
  unreadable_fields: string[];
}
export interface BillRecord {
  level1: Level1;
  details: BillDetails;
}
