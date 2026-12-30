import type { CaseView } from "../lib/store";
import { date, money, month, number } from "./format";
import { ProviderMark } from "./ProviderMark";
import { StatusBadge } from "./StatusBadge";

interface Props { item: CaseView; reading: boolean; showBill: boolean; onToggleBill: () => void }

/** The bill's key figures, shown above both tabs so they stay in view while answering questions. */
export function CaseHeader({ item, reading, showBill, onToggleBill }: Props) {
  const b = reading ? undefined : item.record?.level1;
  return (
    <header className="case-header">
      <div className="case-title">
        <ProviderMark provider={b?.provider} />
        <div><h2>{b ? `${b.provider ?? "Unknown provider"}, ${month(b.bill_month)}` : item.file_name}</h2>{b && <span className="file">{item.file_name}</span>}</div>
        {!reading && <StatusBadge status={item.status} />}
        <button onClick={onToggleBill} aria-pressed={showBill}>{showBill ? "Hide bill" : "Show bill"}</button>
      </div>
      {b && (
        <dl className="key-figures">
          <div className="main"><dt>Amount payable</dt><dd>{money(b.payable_within_due_date)}</dd></div>
          <div><dt>Due date</dt><dd>{date(b.due_date)}</dd></div>
          <div><dt>If paid late</dt><dd>{money(b.payable_after_due_date)}</dd></div>
          <div><dt>Units used</dt><dd>{number(b.units_consumed)}</dd></div>
        </dl>
      )}
    </header>
  );
}
