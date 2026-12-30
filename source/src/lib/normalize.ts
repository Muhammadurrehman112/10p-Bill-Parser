import { parseAmount, parseDate, parseMonth } from "./parse";
import type { BillRecord, HistoryMonth, Level1, Transcription } from "./schema";

/** In tariff codes a digit always follows the first dash, so "A-Za(04)" can only be a misread "A-2a(04)". */
export const fixTariff = (code: string) =>
  code.trim().replace(/^([A-Z]-)([ZIlSO])(?=[A-Za-z]?\()/, (_, start: string, c: string) => start + { Z: "2", I: "1", l: "1", S: "5", O: "0" }[c]);

const textOrNull = (s: string) => s.trim() || null;

/** Identifier-like digit runs (CNIC, account, reference, meter numbers) never leave this module. */
export function stripIdentifiers(text: string): string {
  return text.replace(/\b\d{5}-\d{7}-\d\b/g, "[removed]").replace(/(?<![\d.,])\d{9,}(?![\d.])/g, "[removed]");
}

function buildHistory(t: Transcription, billMonth: string | null): HistoryMonth[] {
  const byMonth = new Map<string, HistoryMonth>();
  // K-Electric prints amounts in a separate table, so amounts attached to its usage chart can't be real.
  const unitsOnly = t.provider === "KE" || t.payment_history.length > 0;
  const hasPaymentColumn = !unitsOnly && t.usage_history.some((h) => parseAmount(h.payment) !== null);
  for (const h of t.usage_history) {
    const month = parseMonth(h.month);
    if (!month || month === billMonth) continue; // K-Electric's chart repeats the current month
    const payment = unitsOnly ? null : parseAmount(h.payment);
    byMonth.set(month, {
      month,
      units: parseAmount(h.units),
      bill: unitsOnly ? null : parseAmount(h.bill),
      payment,
      payment_blank: hasPaymentColumn && payment === null,
      pay_date: null,
    });
  }
  for (const p of t.payment_history) {
    const month = parseMonth(p.bill_month);
    if (!month || month === billMonth) continue;
    const entry = byMonth.get(month) ?? { month, units: null, bill: null, payment: null, payment_blank: false, pay_date: null };
    entry.bill = parseAmount(p.billed);
    entry.payment = parseAmount(p.paid);
    entry.payment_blank = entry.payment === null;
    entry.pay_date = parseDate(p.pay_date);
    byMonth.set(month, entry);
  }
  return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export function toBillRecord(t: Transcription): BillRecord {
  const registers = t.registers.map((r) => ({
    label: r.label,
    flow: r.flow,
    previous: parseAmount(r.previous),
    current: parseAmount(r.current),
    mf: parseAmount(r.multiplying_factor),
    units: parseAmount(r.units),
  }));
  // Bills with several registers print no single reading. Report the first consumption row as printed.
  const main = registers.find((r) => r.flow === "consumed") ?? registers[0];

  const chargeLines = t.charge_lines.flatMap((line) => {
    const amount = parseAmount(line.amount);
    if (!amount) return []; // blank and zero lines are skipped
    return [{ label: line.label, type: line.type, amount: line.type === "subsidy" ? -Math.abs(amount) : amount }];
  });
  const taxLines = t.tax_lines.flatMap((line) => {
    const amount = parseAmount(line.amount);
    return amount ? [{ label: line.label, type: line.type, amount }] : [];
  });
  const late = t.late_payment.filter((l) => l.surcharge || l.payable).map((l) => ({
    period: l.period,
    surcharge: parseAmount(l.surcharge),
    payable: parseAmount(l.payable),
  }));
  const lateAmounts = late.flatMap((l) => (l.payable === null ? [] : [l.payable]));
  const billMonth = parseMonth(t.bill_month);

  const level1: Level1 = {
    provider: t.provider === "UNKNOWN" ? null : t.provider,
    tariff: textOrNull(fixTariff(t.tariff)),
    sanctioned_load_kw: parseAmount(t.sanctioned_load),
    bill_month: billMonth,
    reading_date: parseDate(t.reading_date),
    issue_date: parseDate(t.issue_date),
    due_date: parseDate(t.due_date),
    previous_reading: main?.previous ?? null,
    current_reading: main?.current ?? null,
    units_consumed: parseAmount(t.units_consumed),
    charges: chargeLines.map(({ type, amount }) => ({ type, amount })),
    total_charges: parseAmount(t.total_charges),
    taxes: taxLines.map(({ type, amount }) => ({ type, amount })),
    total_taxes: parseAmount(t.total_taxes),
    current_bill: parseAmount(t.current_bill),
    arrears: parseAmount(t.arrears),
    payable_within_due_date: parseAmount(t.payable_within_due_date),
    payable_after_due_date: lateAmounts.length ? Math.max(...lateAmounts) : null,
  };

  return {
    level1,
    details: {
      category: textOrNull(t.customer_category),
      registers,
      charge_labels: chargeLines.map((l) => l.label),
      tax_labels: taxLines.map((l) => l.label),
      fuel_adjustment: {
        line_amount: parseAmount(t.fuel_adjustment.line_amount),
        total_amount: parseAmount(t.fuel_adjustment.total_amount),
        month: parseMonth(t.fuel_adjustment.month),
        units: parseAmount(t.fuel_adjustment.units),
        rate: parseAmount(t.fuel_adjustment.rate),
      },
      net_metering_evidence: t.net_metering_evidence.map(stripIdentifiers).filter(Boolean),
      net_metering_benefit: parseAmount(t.net_metering_benefit),
      late_payment: late,
      history: buildHistory(t, billMonth),
      paid_stamp_amount: parseAmount(t.paid_stamp_amount),
      other_lines: t.other_lines.flatMap((l) => {
        const amount = parseAmount(l.amount);
        return amount === null ? [] : [{ label: stripIdentifiers(l.label), amount }];
      }),
      unreadable_fields: t.unreadable_fields.map(stripIdentifiers),
    },
  };
}
