import type { BillRecord } from "./schema";

export type CheckResult = "Match" | "Doesn't match" | "Can't check";
export interface BillCheck {
  name: "Units" | "Charges" | "Taxes" | "Current bill";
  result: CheckResult;
  /** The two sides that were compared, when available. */
  left: { label: string; value: number | null };
  right: { label: string; value: number | null };
  note: string;
}
export type CaseStatus = "Ready" | "Needs review";

const TOLERANCE = 1;
const round2 = (n: number) => Math.round(n * 100) / 100;
const sum = (values: number[]) => round2(values.reduce((a, b) => a + b, 0));
const REVIEW = "Please review: a value may have been misread, or a line may be printed elsewhere on the bill.";

function compare(name: BillCheck["name"], left: BillCheck["left"], right: BillCheck["right"], cannot: string | null, okNote = ""): BillCheck {
  if (cannot || left.value === null || right.value === null) {
    return { name, result: "Can't check", left, right, note: cannot ?? "A value needed for this check isn't available." };
  }
  const difference = round2(Math.abs(left.value - right.value));
  if (difference <= TOLERANCE) return { name, result: "Match", left, right, note: okNote };
  return { name, result: "Doesn't match", left, right, note: `Difference of ${difference}. ${REVIEW}` };
}

function unitsCheck({ level1, details }: BillRecord): BillCheck {
  const { registers } = details;
  const right = { label: "Units consumed", value: level1.units_consumed };
  const ambiguous = registers.length > 1 && registers.some((r) => r.flow === "unknown");
  const used = registers.length === 1 ? registers : registers.filter((r) => r.flow === "consumed");
  const complete = used.length > 0 && used.every((r) => r.previous !== null && r.current !== null);
  const value = complete && !ambiguous ? sum(used.map((r) => (r.current! - r.previous!) * (r.mf ?? 1))) : null;
  const factored = used.some((r) => r.mf !== null && r.mf !== 1);
  const label = used.length > 1 ? `Current − previous, ${used.length} registers added` : `Current − previous${factored ? " × MF" : ""}`;
  let cannot: string | null = null;
  if (ambiguous) cannot = "The bill prints several meter rows without saying which ones are consumption.";
  else if (!complete) cannot = "A meter reading is missing or unreadable.";
  else if (right.value === null) cannot = "Units consumed isn't printed or readable.";
  return compare("Units", { label, value }, right, cannot);
}

export function runChecks(record: BillRecord): BillCheck[] {
  const { level1: b } = record;
  const chargeSum = b.charges.length ? sum(b.charges.map((c) => c.amount)) : null;
  const taxSum = b.taxes.length ? sum(b.taxes.map((t) => t.amount)) : null;
  const billSum = b.total_charges !== null && b.total_taxes !== null ? sum([b.total_charges, b.total_taxes]) : null;
  return [
    unitsCheck(record),
    compare("Charges", { label: "Sum of charge lines", value: chargeSum }, { label: "Total charges", value: b.total_charges },
      chargeSum === null ? "The bill doesn't print a breakdown of charges." : b.total_charges === null ? "Total charges isn't printed or readable." : null),
    compare("Taxes", { label: "Sum of tax lines", value: taxSum }, { label: "Total taxes", value: b.total_taxes },
      taxSum === null ? "The bill prints only a combined tax amount, not a breakdown." : b.total_taxes === null ? "Total taxes isn't printed or readable." : null),
    compare("Current bill", { label: "Total charges + total taxes", value: billSum }, { label: "Current bill", value: b.current_bill },
      billSum === null ? "Total charges or total taxes isn't available." : b.current_bill === null ? "Current bill isn't printed or readable." : null),
  ];
}

export function caseStatus(record: BillRecord, checks = runChecks(record)): CaseStatus {
  const { due_date, payable_within_due_date } = record.level1;
  const mismatch = checks.some((c) => c.result === "Doesn't match");
  return mismatch || due_date === null || payable_within_due_date === null ? "Needs review" : "Ready";
}
