"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CaseView, QaEntry } from "../lib/store";
import { BillImage } from "./BillImage";
import { CaseDetails } from "./CaseDetails";
import { CaseHeader } from "./CaseHeader";
import { CaseList } from "./CaseList";
import { api, message } from "./format";
import { ReadingProgress } from "./Progress";
import { Questions } from "./Questions";
import { Unread } from "./Unread";
import { UploadBox } from "./UploadBox";
import { useJobs } from "./useJobs";
import { forget } from "./useKept";

export function Helpdesk() {
  const [cases, setCases] = useState<CaseView[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [showBill, setShowBill] = useState(true);
  const [tab, setTab] = useState<"details" | "questions">("details");

  const selected = useMemo(() => cases?.find((c) => c.id === selectedId) ?? null, [cases, selectedId]);
  const report = useCallback((error: unknown) => setErrors((list) => [...list, message(error)]), []);
  const replaceCase = useCallback((next: CaseView) => setCases((list) => (list ?? []).map((c) => {
    if (c.id !== next.id) return c;
    // Answers already on screen stay as they are, because one may have been read or added since this copy was made.
    const known = new Map(c.qa.map((q) => [q.id, q]));
    const qa = next.qa.map((q) => known.get(q.id) ?? q);
    return { ...next, qa: [...qa, ...c.qa.filter((q) => !next.qa.some((n) => n.id === q.id))] };
  })), []);
  const addEntry = useCallback((id: string, entry: QaEntry) => setCases((list) => (list ?? []).map((c) =>
    (c.id === id && !c.qa.some((q) => q.id === entry.id) ? { ...c, qa: [...c.qa, entry] } : c))), []);
  const seen = useCallback((id: string) => {
    setCases((list) => (list ?? []).map((c) => (c.id === id ? { ...c, qa: c.qa.map((q) => ({ ...q, unread: false })) } : c)));
    api(`/api/cases/${id}/seen`, { method: "POST" }).catch(report);
  }, [report]);

  useEffect(() => {
    api<CaseView[]>("/api/cases").then(
      (list) => { setCases(list); setSelectedId((id) => id ?? list[0]?.id ?? null); },
      (error) => { setCases([]); report(error); },
    );
  }, [report]);

  const ended = useCallback((id: string) => {
    // A case deleted in the meantime has nothing to load.
    api<CaseView>(`/api/cases/${id}`).then(replaceCase, () => {});
  }, [replaceCase]);
  const { jobs, readJob, isReading, startRead: read, follow } = useJobs(ended, report);
  const cancel = useCallback((id: string) => { api(`/api/cases/${id}/read`, { method: "DELETE" }).catch(report); }, [report]);

  // Shown in the browser tab, so staff can work elsewhere while a bill is read.
  useEffect(() => {
    const count = jobs.filter((j) => j.kind === "read").length;
    document.title = count ? `Reading ${count === 1 ? "1 bill" : `${count} bills`} | Bill Helpdesk` : "Bill Helpdesk";
  }, [jobs]);

  const upload = useCallback(async (files: File[]) => {
    setErrors([]);
    for (const file of files) {
      const body = new FormData();
      body.append("bill", file);
      try {
        const created = await api<CaseView>("/api/cases", { method: "POST", body });
        setCases((list) => [created, ...(list ?? [])]);
        setSelectedId(created.id);
        void read(created.id);
      } catch (error) {
        report(error);
      }
    }
  }, [read, report]);

  const remove = useCallback(async (item: CaseView) => {
    if (!window.confirm(`Delete the case for ${item.file_name}? Its image, details and answers will be removed.`)) return;
    try {
      await api(`/api/cases/${item.id}`, { method: "DELETE" });
      forget(item.id);
      setCases((list) => (list ?? []).filter((c) => c.id !== item.id));
      setSelectedId((id) => (id === item.id ? null : id));
    } catch (error) {
      report(error);
    }
  }, [report]);

  return (
    <div className="app">
      {errors.length > 0 && (
        <div className="alert" role="alert">
          <div>{errors.map((e, i) => <p key={i}>{e}</p>)}</div>
          <button className="quiet" onClick={() => setErrors([])}>Dismiss</button>
        </div>
      )}
      <main className={`workspace${selected && showBill ? "" : " no-bill"}`}>
        <CaseList cases={cases} jobs={jobs} readJob={readJob} isReading={isReading} selectedId={selectedId} onSelect={setSelectedId} onUpload={upload} />
        {selected ? (
          <>
            <section className="panel work" aria-label="Case">
              <CaseHeader item={selected} reading={isReading(selected.id)} showBill={showBill} onToggleBill={() => setShowBill(!showBill)} />
              {isReading(selected.id) ? (
                <ReadingProgress job={readJob(selected.id)} onCancel={() => cancel(selected.id)} />
              ) : selected.record === null ? (
                <div className="empty">
                  <h2>Couldn’t read this bill</h2>
                  <p>{selected.error ?? "Reading was interrupted before it finished."}</p>
                  <div className="row"><button className="primary" onClick={() => read(selected.id)}>Try again</button>
                    <button onClick={() => remove(selected)}>Delete case</button></div>
                </div>
              ) : (
                <>
                  <div className="tabs" role="tablist">
                    <button role="tab" aria-selected={tab === "details"} onClick={() => setTab("details")}>Bill details</button>
                    <button role="tab" aria-selected={tab === "questions"} onClick={() => setTab("questions")}>Questions and reply{tab === "details" && <Unread item={selected} />}</button>
                  </div>
                  {tab === "details"
                    ? <CaseDetails item={selected} record={selected.record} onRead={() => read(selected.id)} onDelete={() => remove(selected)} />
                    : <Questions key={selected.id} item={selected} jobs={jobs.filter((j) => j.case_id === selected.id)} onSent={follow}
                        onAnswer={(entry) => addEntry(selected.id, entry)} onSeen={() => seen(selected.id)} />}
                </>
              )}
            </section>
            {showBill && <BillImage key={`image-${selected.id}`} id={selected.id} name={selected.file_name} />}
          </>
        ) : (
          <section className="panel empty">
            {cases?.length ? <><h2>Select a bill</h2><p>Choose a bill from the list to see its details.</p></> : cases && (
              <><h2>Upload a bill to start</h2>
                <UploadBox onUpload={upload} large />
                <ol className="how">
                  <li><b>Read</b>The app copies the figures from the image.</li>
                  <li><b>Check</b>It tests whether the numbers agree.</li>
                  <li><b>Answer</b>Ask the customer’s question and draft a reply.</li>
                </ol></>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
