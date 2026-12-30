import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "csv-parse/sync";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerQuestions, draftReply } from "../src/lib/answer";
import { extractBill } from "../src/lib/extract";
import { ItemisedForm } from "../src/lib/forms";
import { generateResults } from "../src/lib/generate";
import { createLlm } from "../src/lib/llm";
import { CachedClient } from "../src/lib/llm/cache";
import { toBillRecord } from "../src/lib/normalize";
import { FakeLlm, iesco0004, iesco0004Form, kesc0008, kesc0008Form } from "./fixtures";

const KE = { is_electricity_bill: true, provider: "KE", has_govt_charges_table: false };
/** Answers the layout question, then hands the numbered form requests to the test. */
const bill = (form: (call: number) => unknown, layout: object = KE) => new FakeLlm((r, call) => (r.name === "bill_layout" ? layout : form(call - 1)));

const image = () => sharp({ create: { width: 800, height: 1000, channels: 3, background: "white" } }).png().toBuffer();
const reply = (answer: string, id = "Q1", calculations: { expression: string; result: number }[] = []) =>
  ({ answers: [{ question_id: id, calculations, answer }] });
const record = toBillRecord(kesc0008);
const question = [{ id: "Q1", text: "What am I paying before taxes?" }];

const withRow = (label: string, amount: string) =>
  ({ ...kesc0008Form, calculation_rows: kesc0008Form.calculation_rows.map((r) => (r.label === label ? { label, amount } : r)) });

describe("extraction", () => {
  it("finds the layout, then reads a consistent bill once", async () => {
    const llm = bill(() => kesc0008Form);
    expect((await extractBill(await image(), llm)).level1).toEqual(toBillRecord(kesc0008).level1);
    expect(llm.requests.map((r) => [r.name, r.images!.length])).toEqual([["bill_layout", 1], ["bill_ke", 4]]);
  });
  it("sorts the summary layout's boxes into charges, totals and late payments", async () => {
    const record = await extractBill(await image(), bill(() => iesco0004Form, { ...KE, provider: "IESCO" }));
    const expected = toBillRecord(iesco0004);
    expect(record.level1).toEqual(expected.level1);
    expect(record.details.late_payment).toEqual(expected.details.late_payment);
    expect(record.details.history).toEqual(expected.details.history);
  });
  it("dates chart bars back from the bill month, even when one is missing", async () => {
    const usage_chart = kesc0008Form.usage_chart.filter((b) => b !== "Dec 124");
    const { history } = (await extractBill(await image(), bill(() => ({ ...kesc0008Form, usage_chart })))).details;
    expect(history.map((h) => h.month)).not.toContain("2025-12");
    expect(history[0]).toMatchObject({ month: "2025-04", units: 141 });
  });
  it("moves shifted values back under their labels only when the arithmetic proves it", async () => {
    const shifted = { ...iesco0004Form, total_electricity_charges: "17,367.77", subsidies: "17,367.77", net_electricity_charges: "3,358.23", taxes: "20726", current_bill: "54770CR", grand_total: "" };
    const read = async (form: object) => (await extractBill(await image(), bill(() => form, { ...KE, provider: "LESCO" }))).level1;
    expect(await read(shifted)).toMatchObject({ total_charges: 17367.77, total_taxes: 3358.23, current_bill: 20726, charges: [{ type: "energy", amount: 17367.77 }] });
    expect(await read({ ...shifted, taxes: "20999" })).toMatchObject({ total_charges: 3358.23, total_taxes: 20999 });
  });
  it("recognises arrears by their age and ignores a fuel adjustment month without an amount", async () => {
    const form = { ...iesco0004Form, right_column_rows: [{ label: "Installment", amount: "39411 / 2" }] };
    const record = await extractBill(await image(), bill(() => form, { ...KE, provider: "LESCO" }));
    expect(record.level1.arrears).toBe(39411);
    expect(record.details.fuel_adjustment.month).toBeNull();
  });
  it("ignores a copied status column and government rows copied into the charges", async () => {
    const itemised = {
      ...Object.fromEntries(Object.keys(ItemisedForm.shape).map((k) => [k, ""])), tariff: "A-1a(01)", sanctioned_load: "2", bill_month: "APR 26",
      reading_date: "15 APR 26", issue_date: "20 APR 26", due_date: "29 APR 26", meter_rows: [{ mf: "1", previous: "100", current: "189", units: "89" }],
      units_consumed: "89", cost_of_electricity: "900", fixed_charges: "100", charges_total: "1000", gst: "180", govt_total: "180", current_bill: "1180", payable_within_due_date: "1180",
      other_charge_rows: [{ label: "GST", amount: "180" }, { label: "Late fee", amount: "" }],
      history: ["APR-25|103|1,198|1,198", "MAY-25|EX|174|1,797|1,790", "JUN-25||194|2,008||2,008"],
    };
    const { level1, details } = await extractBill(await image(), bill(() => itemised, { ...KE, provider: "LESCO", has_govt_charges_table: true }));
    expect(level1.charges.map((c) => c.amount)).toEqual([900, 100]);
    expect(details.history.map((h) => [h.units, h.bill, h.payment])).toEqual([[103, 1198, 1198], [174, 1797, 1790], [194, 2008, 2008]]);
  });
  it("looks again at a mismatch and accepts the corrected reading", async () => {
    const llm = bill((call) => (call === 1 ? withRow("Taxes and Duties", "669.62") : kesc0008Form));
    expect((await extractBill(await image(), llm)).level1.total_taxes).toBe(569.62);
    expect(llm.requests[2]!.text).toContain("calculation_rows");
    expect(llm.requests[2]!.text).not.toMatch(/669\.62|usage_chart/);
  });
  it("keeps printed values that still don't agree", async () => {
    const llm = bill(() => withRow("Electricity Charges for current month", "3,000.00"));
    expect((await extractBill(await image(), llm)).level1.current_bill).toBe(3000);
    expect(llm.requests).toHaveLength(3);
  });
  it("explains unusable files", async () => {
    const llm = bill(() => kesc0008Form, { ...KE, is_electricity_bill: false });
    await expect(extractBill(Buffer.from("not an image"), llm)).rejects.toMatchObject({ code: "unreadable_image" });
    await expect(extractBill(await image(), llm)).rejects.toMatchObject({ code: "not_a_bill" });
  });
});

describe("answers", () => {
  it("accepts figures from the bill and checked calculations", async () => {
    const llm = new FakeLlm(() => reply("PKR 2,860.62 before taxes, or PKR 18.94 per unit.", "Q1", [{ expression: "2860.62 / 151", result: 18.94 }]));
    expect((await answerQuestions(record, question, llm))[0]!.warnings).toEqual([]);
    expect(llm.requests).toHaveLength(1);
  });
  it("sends back an unsupported number once, then keeps the corrected answer", async () => {
    const llm = new FakeLlm((_, call) => reply(call === 1 ? "PKR 9,999 before taxes." : "PKR 2,860.62 before taxes."));
    expect((await answerQuestions(record, question, llm))[0]).toMatchObject({ answer: "PKR 2,860.62 before taxes.", warnings: [] });
    expect(llm.requests[1]!.text).toContain("9999");
  });
  it("warns staff when a number still can't be traced", async () => {
    const llm = new FakeLlm(() => reply("PKR 9,999 before taxes."));
    expect((await answerQuestions(record, question, llm))[0]!.warnings).toHaveLength(1);
  });
  it("drafts a reply that keeps the answer word for word, without identifiers", () => {
    const answer = "The total payable is PKR 3,430 by 21 April 2026.";
    expect(draftReply(` ${answer}\n`)).toMatch(/^Dear Customer,\n\n[^]*Kind regards,\nHelpdesk Team$/);
    expect(draftReply(answer)).toContain(`\n\n${answer}\n\n`);
    expect(draftReply("Account 0400012345678 is paid.")).not.toContain("0400012345678");
  });
});

describe("configuration", () => {
  it("explains missing keys and unknown providers", () => {
    expect(createLlm({}).label).toBe("qwen3.5-4b on this computer");
    expect(() => createLlm({ MODEL_NAME: "nope" })).toThrow(/Unknown local model/);
    expect(() => createLlm({ MODEL_PROVIDER: "anthropic" })).toThrow(/No API key/);
    expect(() => createLlm({ MODEL_PROVIDER: "anthropic", API_KEY: "your-api-key-here" })).toThrow(/No API key/);
    expect(() => createLlm({ API_KEY: "x", MODEL_PROVIDER: "nope" })).toThrow(/Unknown MODEL_PROVIDER/);
  });
  it("reports a rejected key from an OpenAI-compatible provider", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 401 }));
    const llm = createLlm({ MODEL_PROVIDER: "gemini", MODEL_NAME: "m", API_KEY: "x" });
    await expect(answerQuestions(record, question, llm)).rejects.toMatchObject({ code: "missing_api_key" });
    vi.unstubAllGlobals();
  });
});

describe("CSV generation", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "bills-"));
    await mkdir(path.join(dir, "bills"));
    for (const id of ["KESC_0008", "KESC_0009"]) await writeFile(path.join(dir, "bills", `${id}.png`), await image());
    await writeFile(path.join(dir, "level1.csv"), "bill_id,json\r\nKESC_0009,\r\nKESC_0008,\r\n");
    await writeFile(path.join(dir, "level2.csv"), 'bill_id,question_id,question,answer\r\nKESC_0009,Q1,"Before taxes, how much?",\r\nKESC_0008,Q1,"Before taxes, how much?",\r\n');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const run = (llm: FakeLlm) => generateResults({ billsDir: path.join(dir, "bills"), templatesDir: dir, outputDir: path.join(dir, "out"), llm });

  it("keeps the row order and questions, and quotes the JSON", async () => {
    await run(new FakeLlm((r) => (r.name === "bill_layout" ? KE : r.name === "bill_ke" ? kesc0008Form : reply("PKR 2,860.62"))));
    const text = await readFile(path.join(dir, "out", "level1.csv"), "utf8");
    expect(text).toContain('KESC_0009,"{""provider"":""KE"",""tariff"":""A1-R"",""sanctioned_load_kw"":3,');
    const rows = parse(await readFile(path.join(dir, "out", "level2.csv"), "utf8"), { columns: true });
    expect(rows).toEqual(["KESC_0009", "KESC_0008"].map((bill_id) => ({ bill_id, question_id: "Q1", question: "Before taxes, how much?", answer: "PKR 2,860.62" })));
  });
  it("uses code's own answer for a known topic, but not for a question with its own date or amount", async () => {
    const ask = async (text: string) => {
      const llm = new FakeLlm(() => reply("Written by the model."), "late_payment");
      return [(await answerQuestions(record, [{ id: "Q1", text }], llm))[0]!.answer, llm.requests.length] as const;
    };
    expect(await ask("What happens if I'm late?")).toEqual([expect.stringMatching(/^The due date is 21 April 2026.*3,574.*3,716/), 0]);
    expect(await ask("What do I pay on 25 April?")).toEqual(["Written by the model.", 1]);
    expect(await ask("Why was I charged a late surcharge?")).toEqual(["Written by the model.", 1]);
  });
  it("accepts numbers worked out from the question or from numbers shown, and still flags wrong ones", async () => {
    const warnings = async (text: string, answer: string, sums: { expression: string; result: number }[] = []) =>
      (await answerQuestions(record, [{ id: "Q1", text }], new FakeLlm(() => reply(answer, "Q1", sums))))[0]!.warnings.length;
    expect(await warnings("What if I use 20% fewer units?", "About PKR 2,744.", [{ expression: "3430.24 * 0.8", result: 2744.19 }])).toBe(0);
    expect(await warnings("What would 300 units cost?", "At PKR 22.72 per unit, 300 units is about PKR 6,816.")).toBe(0);
    expect(await warnings("What share is sales tax?", "Sales tax is PKR 520.21 of PKR 3,430.24, or 15.2%.")).toBe(0);
    expect(await warnings("What share is sales tax?", "Sales tax is PKR 520.21 of PKR 3,430.24, or 15.4%.")).toBe(1);
  });
  it("continues an interrupted run from saved replies", async () => {
    const inner = new FakeLlm((r) => (r.name === "bill_layout" ? KE : r.name === "bill_ke" ? kesc0008Form : reply("PKR 2,860.62")));
    const cached = () => new CachedClient(inner, path.join(dir, "cache"));
    await extractBill(await image(), cached());
    expect(inner.requests).toHaveLength(2);
    expect((await extractBill(await image(), cached())).level1).toEqual(toBillRecord(kesc0008).level1);
    expect(inner.requests).toHaveLength(2);
  });
  it("writes nothing when a row fails", async () => {
    await expect(run(new FakeLlm((r) => (r.name === "bill_layout" ? KE : r.name === "bill_ke" ? kesc0008Form : { answers: [] })))).rejects.toThrow(/No files were written/);
    await expect(readFile(path.join(dir, "out", "level1.csv"))).rejects.toThrow();
  });
});
