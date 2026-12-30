"use client";

import { useState } from "react";
import type { BillRecord } from "../lib/schema";
import { money, month, number, shortMonth } from "./format";

const W = 560, TOP = 22, PLOT = 130;

export function UsageChart({ record }: { record: BillRecord }) {
  const [hover, setHover] = useState<number | null>(null);
  const { level1: b, details: d } = record;
  const bars = [
    ...d.history.map((h) => ({ month: h.month, units: h.units, bill: h.bill, payment: h.payment, current: false })),
    ...(b.bill_month ? [{ month: b.bill_month, units: b.units_consumed, bill: b.current_bill, payment: null, current: true }] : []),
  ];
  const values = bars.flatMap((x) => (x.units === null ? [] : [x.units]));
  if (values.length < 2) return null;

  const past = d.history.flatMap((h) => (h.units === null ? [] : [h.units]));
  const average = past.reduce((a, x) => a + x, 0) / (past.length || 1);
  // Net-metered bills print negative units, so "unusual" only makes sense when usage is positive.
  const unusual = average > 0 && Math.min(...values) >= 0 ? bars.filter((x) => x.units !== null && x.units > average * 1.5) : [];
  const max = Math.max(0, ...values), min = Math.min(0, ...values);
  const y = (v: number) => TOP + ((max - v) / (max - min || 1)) * PLOT;
  const step = W / bars.length;
  const peak = values.indexOf(max);
  const active = hover === null ? null : bars[hover];

  return (
    <section><h3>Units by month</h3>
      <p className="hint" aria-live="polite">{active
        ? `${month(active.month)}: ${number(active.units)} units${active.bill === null ? "" : `, bill ${money(active.bill)}`}`
        : `Average of the previous ${past.length} months: ${number(average)} units. This month is the darker bar.`}</p>
      <svg viewBox={`0 0 ${W} ${TOP + PLOT + 24}`} role="img" aria-label="Bar chart of units consumed by month. The table below has the same figures." onMouseLeave={() => setHover(null)}>
        {bars.map((x, i) => {
          const v = x.units ?? 0;
          const labelled = x.current || values[peak] === x.units;
          return (
            <g key={x.month} onMouseEnter={() => setHover(i)}>
              <rect x={i * step} y={0} width={step} height={TOP + PLOT + 24} fill="transparent" />
              <rect className={x.current ? "bar now" : "bar"} opacity={hover === null || hover === i ? 1 : 0.55} rx={3}
                x={i * step + step * 0.2} width={step * 0.6} y={Math.min(y(v), y(0))} height={Math.max(Math.abs(y(v) - y(0)), x.units === null ? 0 : 1)} />
              {labelled && x.units !== null && <text className="value" x={(i + 0.5) * step} y={Math.min(y(v), y(0)) - 6}>{number(x.units)}</text>}
              <text x={(i + 0.5) * step} y={TOP + PLOT + 18}>{shortMonth(x.month)}</text>
            </g>
          );
        })}
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} />
      </svg>
      {unusual.length > 0 && <p className="hint">Well above average (more than 1.5 times): {unusual.map((x) => month(x.month)).join(", ")}.</p>}
      <details><summary>Show as a table</summary>
        <table><thead><tr><th>Month</th><th className="num">Units</th><th className="num">Bill</th><th className="num">Payment</th></tr></thead>
          <tbody>{bars.map((x) => <tr key={x.month}><td>{month(x.month)}</td><td className="num">{number(x.units)}</td><td className="num">{money(x.bill)}</td><td className="num">{money(x.payment)}</td></tr>)}</tbody></table>
      </details>
    </section>
  );
}
