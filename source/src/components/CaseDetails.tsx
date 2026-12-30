import type { ReactNode } from "react";
import type { BillRecord } from "../lib/schema";
import type { CaseView } from "../lib/store";
import { date, money, number } from "./format";
import { StatusBadge } from "./StatusBadge";
import { UsageChart } from "./UsageChart";

const TYPE_LABELS: Record<string, string> = {
  energy: "Energy", fixed: "Fixed", fpa: "Fuel adjustment", quarterly_adjustment: "Quarterly adjustment", surcharge: "Surcharge",
  meter_rent: "Meter rent", subsidy: "Subsidy", other: "Other", gst: "Sales tax", electricity_duty: "Electricity duty",
  income_tax: "Income tax", municipal_tax: "Municipal tax", other_tax: "Other tax",
};

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Lines({ title, lines, labels, total, empty }: {
  title: string; lines: { type: string; amount: number }[]; labels: string[]; total: number | null; empty: string;
}) {
  return (
    <section><h3>{title}</h3>
      <table><tbody>
        {lines.map((l, i) => <tr key={i}><td>{labels[i] || TYPE_LABELS[l.type]}{labels[i] && labels[i].toLowerCase() !== TYPE_LABELS[l.type]!.toLowerCase() && <small>{TYPE_LABELS[l.type]}</small>}</td><td className="num">{money(l.amount)}</td></tr>)}
        {lines.length === 0 && <tr><td colSpan={2} className="hint">{empty}</td></tr>}
      </tbody><tfoot><tr><td>Total printed</td><td className="num">{money(total)}</td></tr></tfoot></table>
    </section>
  );
}

export function CaseDetails({ item, record, onRead, onDelete }: { item: CaseView; record: BillRecord; onRead: () => void; onDelete: () => void }) {
  const { level1: b, details: d } = record;
  const count = (result: string) => item.checks.filter((c) => c.result === result).length;
  const mismatches = count("Doesn't match"), unchecked = count("Can't check");
  const verdict = (mismatches ? `${mismatches} of ${item.checks.length} checks ${mismatches === 1 ? "doesn’t" : "don’t"} match. Compare the figures with the bill before replying.` : unchecked ? "No mismatches found." : "All the figures agree.")
    + (unchecked ? ` ${unchecked} couldn’t be checked.` : "");
  return (
    <div className="scroll">
      {item.status === "Needs review" && (b.due_date === null || b.payable_within_due_date === null) && (
        <p className="note">The due date or payable amount couldn’t be read. Check the image before replying.</p>
      )}
      <section><h3>Bill check</h3>
        <p className={mismatches ? "verdict warn" : "verdict good"}>{verdict}</p>
        <ul className="checks">{item.checks.map((c) => (
          <li key={c.name}><div><strong>{c.name}</strong><StatusBadge status={c.result} /></div>
            <dl><div><dt>{c.left.label}</dt><dd>{number(c.left.value)}</dd></div><div><dt>{c.right.label}</dt><dd>{number(c.right.value)}</dd></div></dl>
            {c.note && <p className="hint">{c.note}</p>}</li>
        ))}</ul>
      </section>
      <section><h3>Account and readings</h3><Facts rows={[
        ["Tariff", b.tariff ?? "Not shown"], ["Sanctioned load", b.sanctioned_load_kw === null ? "Not shown" : `${b.sanctioned_load_kw} kW`],
        ["Current bill", money(b.current_bill)], ["Arrears", money(b.arrears)],
        ["Reading date", date(b.reading_date)], ["Issue date", date(b.issue_date)],
        ["Previous reading", number(b.previous_reading)], ["Current reading", number(b.current_reading)],
      ]} />
        {d.registers.length > 1 && <table><thead><tr><th>Meter row</th><th className="num">Previous</th><th className="num">Current</th><th className="num">Units</th></tr></thead>
          <tbody>{d.registers.map((r, i) => <tr key={i}><td>{r.label || `Row ${i + 1}`}</td><td className="num">{number(r.previous)}</td><td className="num">{number(r.current)}</td><td className="num">{number(r.units)}</td></tr>)}</tbody></table>}
      </section>
      <div className="columns">
        <Lines title="Charges" lines={b.charges} labels={d.charge_labels} total={b.total_charges} empty="No charge lines are printed." />
        <Lines title="Taxes" lines={b.taxes} labels={d.tax_labels} total={b.total_taxes} empty="Only a combined tax amount is printed." />
      </div>
      <UsageChart record={record} />
      {d.unreadable_fields.length > 0 && <p className="note">Couldn’t read clearly: {d.unreadable_fields.join(", ")}.</p>}
      <div className="row end actions"><button onClick={onRead}>Read bill again</button><button className="danger" onClick={onDelete}>Delete case</button></div>
    </div>
  );
}
