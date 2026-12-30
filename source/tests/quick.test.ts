import { describe, expect, it } from "vitest";
import { partialAnswer } from "../src/lib/jobs";
import { toBillRecord } from "../src/lib/normalize";
import { quickAnswer, quickQuestions, possibleTopics } from "../src/lib/quick";
import { iesco0004, kesc0008, netMetered } from "./fixtures";

const ke = toBillRecord(kesc0008), iesco = toBillRecord(iesco0004);

describe("instant answers", () => {
  it("answers simple typed questions with the printed values", () => {
    for (const q of ["whats the total payable amount", "What is the due date?", "How much do I owe?", "what's the last date to pay"]) {
      expect(quickAnswer(ke, q), q).toMatch(/^The total payable is PKR 3,430 by 21 April 2026\..*up to a total of PKR 3,716\.$/);
    }
    expect(quickAnswer(ke, "how many units did I use this month?")).toBe("This bill is for 151 units. The meter reading went from 8,819 to 8,970.");
    expect(quickAnswer(iesco, "What happens if I pay late?")).toContain("PKR 3,674");
  });
  it("leaves anything more specific to the model", () => {
    for (const q of ["how much did I pay last month", "what is the payable amount after the due date", "how many units do I use in a month", "why is my payable amount so high",
      "how many units did I use last month", "what if I use 300 units", "is the due date a holiday", "how much tax is payable", "payable amount without arrears", "can I pay half the payable amount"]) {
      expect(quickAnswer(ke, q), q).toBeNull();
    }
  });
  it("offers only questions the bill can answer, each with a full answer", () => {
    for (const r of [ke, iesco, toBillRecord(netMetered), toBillRecord({ ...kesc0008, payable_within_due_date: "", units_consumed: "", total_taxes: "" })]) {
      for (const { question } of quickQuestions(r)) expect(quickAnswer(r, question), question).not.toMatch(/undefined|null|NaN/);
    }
    expect(quickQuestions(toBillRecord({ ...kesc0008, units_consumed: "" })).map((q) => q.id)).not.toContain("units");
  });
  it("shows how the bill is made up", () => {
    expect(quickAnswer(ke, "How much of this bill is charges and how much is tax?")).toContain("PKR 2,860.62 in charges and PKR 569.62 in taxes. Taxes are 16.6% of it.");
  });
});

it("shows an answer while it is still being written", () => {
  expect(partialAnswer('{"answers":[{"question_id":"Q1","calculations":[],"answer":"You used 151 \\"un')).toBe('You used 151 "un');
  expect(partialAnswer('{"answers":[{"question_id":"Q1","calc')).toBe("");
  expect(partialAnswer('{"answer":"Dear Customer,\\n\\nThe tot\\')).toBe("Dear Customer,\n\nThe tot");
});

describe("topics a question could be about", () => {
  it.each([
    ["Is this a net-metered (solar) connection or a standard connection? How did you tell?", "connection_type"],
    ["Which month in the last 12 months had the highest units consumed?", "highest_usage_month"],
    ["How much fuel adjustment am I being charged (shown as FPA or FCA on the bill), and for which month?", "fuel_adjustment"],
    ["If I don't pay on time, what late payment surcharges will be added?", "late_payment"],
    ["Am I consuming more units than in the same month last year?", "same_month_last_year"],
    ["What are my average monthly units consumed, and how does this month compare?", "average_usage"],
    ["How many more units do I consume in summer (June-August) than in winter (December-February)?", "summer_and_winter"],
    ["Looking at the payments for the 12 months shown on the bill, have I been paying every bill?", "payment_record"],
    ["Have my units consumed gone up or down over the last 3 months?", "last_three_months"],
    ["Based on the 12 months trend, how many units should I expect to consume next month?", "next_month_usage"],
    ["If I wanted to spread my electricity cost evenly across the year, how much should I set aside each month?", "even_monthly_budget"],
    ["If I consume the same units as last month, what would my bill be roughly?", "bill_for_last_months_units"],
  ])("%s", (question, topic) => expect(possibleTopics(question)).toContain(topic));
  it.each(["Why is my bill so high?", "Can I pay in installments?", "Will electricity rates go up next month?", "Did I pay my June bill?", "Is my meter faulty?",
    "Which month did I use the least?", "What percentage of my bill is sales tax?", "Will my supply be cut off if I don't pay?", "Is my AC causing this bill?"])("none for: %s", (question) => expect(possibleTopics(question)).toEqual([]));
});
