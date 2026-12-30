"use client";

import { useMemo, useState } from "react";
import type { JobView } from "../lib/jobs";
import type { CaseView } from "../lib/store";
import { date, money, month } from "./format";
import { progressLine } from "./Progress";
import { ProviderMark } from "./ProviderMark";
import { StatusBadge } from "./StatusBadge";
import { Unread } from "./Unread";
import { UploadBox } from "./UploadBox";

interface Props {
  cases: CaseView[] | null;
  jobs: JobView[];
  readJob: (id: string) => JobView | undefined;
  isReading: (id: string) => boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onUpload: (files: File[]) => void;
}

const FILTERS: [string, (c: CaseView) => boolean][] = [
  ["All", () => true],
  ["Unread", (c) => c.qa.some((q) => q.unread)],
  ["Needs review", (c) => c.status === "Needs review"],
  ["Ready", (c) => c.status === "Ready"],
  ["Couldn’t read", (c) => c.status === "Couldn't read"],
];

function taskLabel({ kind, state }: JobView): string {
  if (kind === "question") return state === "waiting" ? "Question in queue" : "Answering question";
  return state === "waiting" ? "Reply in queue" : "Writing reply";
}

export function CaseList({ cases, jobs, readJob, isReading, selectedId, onSelect, onUpload }: Props) {
  const [provider, setProvider] = useState("");
  const [filter, setFilter] = useState("All");
  const [sort, setSort] = useState("newest");

  const shown = useMemo(() => {
    const matches = FILTERS.find(([name]) => name === filter)![1];
    // An unread bill stays listed while it is open, although opening it marks it as read.
    const list = (cases ?? []).filter((c) => (!provider || c.record?.level1.provider === provider) && (matches(c) || (filter === "Unread" && c.id === selectedId)));
    if (sort === "due") list.sort((a, b) => (a.record?.level1.due_date ?? "9999").localeCompare(b.record?.level1.due_date ?? "9999"));
    if (sort === "amount") {
      const amount = (c: CaseView) => c.record?.level1.payable_within_due_date ?? -Infinity;
      list.sort((a, b) => (amount(b) === amount(a) ? 0 : amount(b) - amount(a)));
    }
    return list;
  }, [cases, provider, filter, sort, selectedId]);

  return (
    <aside className="cases" aria-label="Cases">
      <header className="brand"><span className="bolt" aria-hidden>⚡</span><div><h1>Bill Helpdesk</h1><span>K-Electric, LESCO and IESCO</span></div></header>
      <UploadBox onUpload={onUpload} />
      {cases !== null && cases.length > 0 && (
        <>
          <div className="pills" role="group" aria-label="Filter by status">
            {FILTERS.map(([name, matches]) => {
              const count = cases.filter(matches).length;
              return (name === "All" || name === filter || count > 0) && (
                <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name} <b>{count}</b></button>
              );
            })}
          </div>
          <div className="filters">
            <select aria-label="Provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="">All providers</option><option value="KE">K-Electric</option><option>LESCO</option><option>IESCO</option>
            </select>
            <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="newest">Newest first</option><option value="due">Due date</option><option value="amount">Highest amount</option>
            </select>
          </div>
        </>
      )}
      <ul>
        {shown.map((c) => {
          const bill = c.record?.level1;
          const task = jobs.find((j) => j.case_id === c.id && j.kind !== "read");
          return (
            <li key={c.id}>
              <button className={`case${task ? " busy" : ""}`} aria-current={c.id === selectedId} onClick={() => onSelect(c.id)}>
                <ProviderMark provider={bill?.provider} />
                <span className="case-body">
                  <span className="case-top"><strong>{bill ? `${bill.provider ?? "Unknown provider"}, ${month(bill.bill_month)}` : c.file_name}</strong></span>
                  {isReading(c.id) && <span className="file">{progressLine(readJob(c.id))}</span>}
                  {bill && <span className="case-line"><b>{money(bill.payable_within_due_date)}</b><span>Due {date(bill.due_date)}</span></span>}
                  {bill && <span className="file">{c.file_name}</span>}
                  <span className="case-line"><StatusBadge status={!isReading(c.id) ? c.status : readJob(c.id)?.state === "waiting" ? "Waiting" : "Reading"} />
                    <span className="case-news">{task && <span className="badge task">{taskLabel(task)}</span>}<Unread item={c} /></span></span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {cases === null && <p className="hint">Loading cases…</p>}
      {cases !== null && cases.length > 0 && shown.length === 0 && <p className="hint">No bills match these filters.</p>}
    </aside>
  );
}
