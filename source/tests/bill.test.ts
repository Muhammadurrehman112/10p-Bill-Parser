import { describe, expect, it } from "vitest";
import { evaluate, unsupportedNumbers } from "../src/lib/arithmetic";
import { caseStatus, runChecks } from "../src/lib/checks";
import { findIssues } from "../src/lib/extract";
import { buildFacts } from "../src/lib/facts";
import { fixTariff, stripIdentifiers, toBillRecord } from "../src/lib/normalize";
import { parseAmount, parseDate, parseMonth } from "../src/lib/parse";
import { iesco0004, kesc0008, netMetered } from "./fixtures";

const results = (t: typeof kesc0008) => runChecks(toBillRecord(t)).map((c) => c.result);

describe("parsing", () => {
  it.each([
    ["Rs. 19,964", 19964], ["38209CR", -38209], ["54770 CR", -54770], ["Rs. -0.53", -0.53], ["-75,496", -75496],
    ["39411 / 2", 39411], ["(120)", -120], ["0", 0], ["", null], ["NOT TO BE PAID", null],
  ])("amount %s", (text, value) => expect(parseAmount(text)).toBe(value));

  it.each([
    ["22nd Sep 2026", "2026-09-22"], ["07-Apr-2026", "2026-04-07"], ["17 JUL 26", "2026-07-17"], ["04/05/26", "2026-05-04"],
    ["31 FEB 26", null], ["", null],
  ])("date %s", (text, value) => expect(parseDate(text)).toBe(value));

  it.each([["MAR 2026", "2026-03"], ["Sep25", "2025-09"], ["03/26", "2026-03"], ["July 2026", "2026-07"], ["Apr", null]])(
    "month %s", (text, value) => expect(parseMonth(text)).toBe(value));
});

describe("Level 1", () => {
  it("matches the K-Electric training bill", () => {
    expect(toBillRecord(kesc0008).level1).toEqual({
      provider: "KE", tariff: "A1-R", sanctioned_load_kw: 3, bill_month: "2026-04", reading_date: "2026-04-03",
      issue_date: "2026-04-07", due_date: "2026-04-21", previous_reading: 8819, current_reading: 8970, units_consumed: 151,
      charges: [
        { type: "fixed", amount: 900 }, { type: "energy", amount: 1054 }, { type: "energy", amount: 663.51 },
        { type: "quarterly_adjustment", amount: 52.91 }, { type: "fpa", amount: 125.27 }, { type: "surcharge", amount: 64.93 },
      ],
      total_charges: 2860.62,
      taxes: [{ type: "electricity_duty", amount: 29.41 }, { type: "gst", amount: 520.21 }, { type: "municipal_tax", amount: 20 }],
      total_taxes: 569.62, current_bill: 3430.24, arrears: -0.53, payable_within_due_date: 3430, payable_after_due_date: 3716,
    });
  });
  it("makes subsidies negative and leaves combined taxes out of the list", () => {
    const { charges, taxes, total_taxes } = toBillRecord(iesco0004).level1;
    expect(charges).toEqual([{ type: "energy", amount: 6102 }, { type: "subsidy", amount: -3332 }]);
    expect(taxes).toEqual([]);
    expect(total_taxes).toBe(498);
  });
  it("ignores amounts wrongly attached to K-Electric's usage chart", () => {
    const usage_history = kesc0008.usage_history.map((h) => ({ ...h, bill: "2,577.31", payment: "2577.00" }));
    expect(toBillRecord({ ...kesc0008, usage_history }).details.history).toEqual(toBillRecord(kesc0008).details.history);
  });
  it("skips blank and zero lines", () => {
    const t = { ...iesco0004, charge_lines: [{ label: "Subsidies", type: "subsidy" as const, amount: "0" }, { label: "Meter rent", type: "meter_rent" as const, amount: "" }] };
    expect(toBillRecord(t).level1.charges).toEqual([]);
  });
  it("repairs a letter misread in place of the tariff digit", () => {
    expect(["A-Za(04)", "A-2a(04)", "A1-R", "A-1b(03)T"].map(fixTariff)).toEqual(["A-2a(04)", "A-2a(04)", "A1-R", "A-1b(03)T"]);
  });
  it("removes identifier-like numbers", () => {
    expect(stripIdentifiers("CNIC 42101-1234567-1, ref 01234567890123, PKR 114,640.13")).toBe("CNIC [removed], ref [removed], PKR 114,640.13");
  });
});

describe("bill check", () => {
  it("passes consistent bills, allowing PKR 1 for rounding", () => {
    expect(results(kesc0008)).toEqual(["Match", "Match", "Match", "Match"]);
    expect(results(iesco0004)).toEqual(["Match", "Match", "Can't check", "Match"]);
    expect(caseStatus(toBillRecord(iesco0004))).toBe("Ready");
  });
  it("adds consumption registers and ignores exports", () => expect(results(netMetered)[0]).toBe("Match"));
  it("applies the multiplying factor", () => {
    const registers = [{ label: "", flow: "consumed" as const, previous: "10", current: "20", multiplying_factor: "40", units: "400" }];
    expect(results({ ...kesc0008, registers, units_consumed: "400" })[0]).toBe("Match");
  });
  it("flags mismatches and missing due dates without changing values", () => {
    const wrong = toBillRecord({ ...kesc0008, current_bill: "3,480.24" });
    expect(runChecks(wrong)[3]!.result).toBe("Doesn't match");
    expect(wrong.level1.current_bill).toBe(3480.24);
    expect(caseStatus(wrong)).toBe("Needs review");
    expect(caseStatus(toBillRecord({ ...kesc0008, due_date: "" }))).toBe("Needs review");
  });
  it("asks for a second look only when something is off", () => {
    expect(findIssues(kesc0008, toBillRecord(kesc0008))).toEqual([]);
    const t = { ...kesc0008, usage_history: kesc0008.usage_history.slice(1) };
    expect(findIssues(t, toBillRecord(t))).toEqual([expect.stringContaining("The usage history has no entry for 2025-04.")]);
  });
});

describe("facts", () => {
  const ke = buildFacts(toBillRecord(kesc0008));
  const iesco = buildFacts(toBillRecord(iesco0004));
  it("keeps the current month out of the 12-month window", () => {
    expect(ke.average_usage).toMatchObject({ months_counted: 12, total_units: 1877, average_units: 156.42 });
    expect(ke.same_month_last_year).toMatchObject({ change: { difference_units: 10, percent: 7.1, direction: "higher" } });
  });
  it("finds the highest month and compares seasons", () => {
    expect(ke.highest_usage!.in_12_months_before_this_bill).toEqual([{ month: "July 2025", units: 239 }]);
    expect(ke.summer_and_winter).toMatchObject({ summer_total: 639, winter_total: 308, total_difference: 331, monthly_average_difference: 110.33 });
  });
  it("reports months without a payment, and short payment history", () => {
    expect(iesco.payments).toMatchObject({ months_with_payment_information: 12, months_paid_count: 11, months_with_no_payment_shown: [{ month: "July 2026" }] });
    expect(ke.payments).toMatchObject({ months_with_payment_information: 3, months_with_no_payment_shown_count: 0 });
  });
  it("describes the last three months and forecasts the next", () => {
    expect(ke.last_three_months.ending_with_this_bill!.direction).toBe("up every month");
    expect(ke.next_month_forecast).toMatchObject({ month: "May 2026", estimate_units: 148 });
    expect(iesco.next_month_forecast!.method).toMatch(/^Midway/); // 158 units against 20 a year ago is too different to scale
  });
  it("adds separately printed FPA to this month's cost", () => {
    expect(iesco.costs).toMatchObject({ this_month_cost_excluding_arrears: 3534, bill_if_same_units_as_last_month: { estimate: 1051 } });
    expect(iesco.costs.even_monthly_budget).toMatchObject({ total_billed: 22991, estimate: 1916 });
    expect(ke.costs.cost_per_unit_this_month).toBe(22.72);
  });
  it("recognises net metering", () => {
    expect(ke.connection.is_net_metered).toBe(false);
    expect(buildFacts(toBillRecord(netMetered)).connection.is_net_metered).toBe(true);
  });
});

describe("number checking", () => {
  it("evaluates arithmetic only", () => {
    expect(evaluate("(3,430.24 - 569.62) / 151")).toBeCloseTo(18.94, 2);
    expect(evaluate("2 - 3 - 4")).toBe(-5);
    for (const bad of ["process.exit()", "1 +", "1 / 0", "", "2 3"]) expect(evaluate(bad)).toBeNull();
  });
  it("accepts rounded figures and rejects unknown ones", () => {
    expect(unsupportedNumbers("About PKR 3,430 for 151 units", [3430.24, 151])).toEqual([]);
    expect(unsupportedNumbers("PKR 3,500", [3430.24])).toEqual([3500]);
  });
});
