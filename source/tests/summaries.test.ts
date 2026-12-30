import { describe, expect, it } from "vitest";
import { buildFacts } from "../src/lib/facts";
import { toBillRecord } from "../src/lib/normalize";
import { summarise } from "../src/lib/summaries";
import { iesco0004, kesc0008, netMetered } from "./fixtures";

const say = (t: typeof kesc0008) => { const r = toBillRecord(t); return summarise(buildFacts(r), r); };

describe("conclusions", () => {
  const ke = say(kesc0008), iesco = say(iesco0004);
  it("doesn't call months that aren't printed unpaid", () => {
    expect(ke.payment_record).toMatch(/^This can only be partly confirmed.*a payment is shown for each of them/);
    expect(iesco.payment_record).toMatch(/^Not every month\. No payment is shown for 1 month of the 12 listed: July 2026 \(billed PKR 566\)/);
  });
  it("works out percentages from the unrounded average", () => {
    const months = [75, 46, 29, 40, 50, 27, 25, 21, 32, 28, 68, 49]; // 490 units, an average of 40.8333
    const r = toBillRecord(kesc0008);
    r.level1.units_consumed = 58;
    r.details.history = r.details.history.slice(-12).map((h, i) => ({ ...h, units: months[i]! }));
    expect(summarise(buildFacts(r), r).average_usage).toMatch(/40\.83 units.*17\.17 units above it, or 42%/);
  });
  it("describes uneven changes as uneven", () => {
    expect(iesco.last_three_months).toMatch(/^Usage went up overall, but not steadily/);
    expect(ke.last_three_months).toMatch(/^Usage went up every month/);
  });
  it("separates the due date from the late periods", () => {
    expect(iesco.late_payment).toContain("The due date is 8 October 2026, and PKR 3,535 is payable by then.");
    expect(iesco.late_payment).toContain('printed as "Till 12-OCT-26", the surcharge is PKR 139 and the total to pay is PKR 3,674');
  });
  it("handles unclear dates, credit balances and net metering", () => {
    const unclear = iesco0004.late_payment.map((l) => ({ ...l, period: "Till 01--CT" }));
    expect(say({ ...iesco0004, late_payment: unclear }).late_payment).toContain("cut-off date isn't printed clearly");
    expect(say({ ...kesc0008, payable_within_due_date: "54770CR" }).late_payment).toMatch(/in credit by PKR 54,770\. .*no late payment surcharge applies/);
    expect(say(netMetered).connection_type).toMatch(/^This is a net-metered/);
  });
  it("never prints missing values", () => {
    const sparse = { ...kesc0008, usage_history: [], payment_history: [], late_payment: [], units_consumed: "", due_date: "", charge_lines: [] };
    for (const t of [kesc0008, iesco0004, netMetered, sparse]) for (const text of Object.values(say(t))) expect(text).not.toMatch(/undefined|null|NaN|Infinity/);
  });
});
