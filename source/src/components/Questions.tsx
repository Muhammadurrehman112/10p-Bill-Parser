"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { JobView } from "../lib/jobs";
import type { CaseView, QaEntry } from "../lib/store";
import { message, postJson } from "./format";
import { progressLine } from "./Progress";
import { NO_NEWS, useKept } from "./useKept";

interface Props { item: CaseView; jobs: JobView[]; onSent: () => void; onAnswer: (entry: QaEntry) => void; onSeen: () => void }

/** The customer's questions and their answers as a conversation, oldest first, with the question box below. */
export function Questions({ item, jobs, onSent, onAnswer, onSeen }: Props) {
  const [question, setQuestion] = useKept(`${item.id}/question`, "");
  const [asking, setAsking] = useKept(`${item.id}/asking`, "");
  const [error, setError] = useKept(`${item.id}/error`, "");
  const [all, setAll] = useState(false);
  const chat = useRef<HTMLDivElement>(null);

  // Anything that arrived while this panel was closed is marked as new until it is closed again.
  const [news, setNews] = useKept(`${item.id}/news`, NO_NEWS);
  const [fresh] = useState(() => new Set([...news, ...item.qa.filter((q) => q.unread).map((q) => q.id)]));
  const unread = item.qa.some((q) => q.unread);
  useEffect(() => { if (unread) onSeen(); }, [unread]);
  useEffect(() => { if (news.length) setNews(NO_NEWS); }, [news, setNews]);

  const job = jobs.find((j) => j.kind === "question");
  const busy = asking !== "" || job !== undefined; // after a refresh, only the job is known
  const count = item.qa.length;
  useEffect(() => { chat.current?.scrollTo({ top: chat.current.scrollHeight }); }, [count, busy]);

  const typed = question.trim().toLowerCase();
  const matches = typed.length < 3 ? [] : item.quick.filter((q) => new RegExp(q.keywords).test(typed));
  const few = count ? 3 : 6;
  const offered = matches.length ? matches.slice(0, few) : all ? item.quick : item.quick.slice(0, few);

  async function ask(text: string) {
    setAsking(text);
    setError("");
    setAll(false);
    setQuestion((now) => (now === text ? "" : now)); // an instant question leaves a half-typed one alone
    onSent();
    try {
      onAnswer(await postJson<QaEntry>(`/api/cases/${item.id}/ask`, { question: text }));
    } catch (e) {
      setError(message(e));
      setQuestion((now) => now || text);
      setNews((list) => [...list, "error"]);
    } finally {
      setAsking("");
    }
  }
  const submit = () => { if (!busy && question.trim()) void ask(question); };

  return (
    <>
      <div className="scroll chat" ref={chat}>
        {count === 0 && !busy && (
          <div className="welcome"><h3>What did the customer ask?</h3><p>Type the question below, or pick a common one for an instant answer.</p></div>
        )}
        {item.qa.map((entry) => <AnswerCard key={entry.id} isNew={fresh.has(entry.id)} caseId={item.id} entry={entry} />)}
        {busy && (
          <div className="turn">
            {asking && <p className="bubble customer">{asking}</p>}
            <div className="bubble assistant" aria-live="polite">
              {job?.partial && <p>{job.partial}</p>}
              <p className="hint"><span className="typing" aria-hidden><i /><i /><i /></span> {job?.partial ? "Still writing. The figures will be checked when it’s finished." : progressLine(job)}</p>
            </div>
          </div>
        )}
      </div>
      <form className="composer" onSubmit={(e: FormEvent) => { e.preventDefault(); submit(); }}>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="chips" role="group" aria-label="Instant answers">
          <strong>{matches.length ? "Is it one of these?" : "Instant answers"}</strong>
          {offered.map((q) => <button type="button" key={q.id} disabled={busy} onClick={() => ask(q.question)}>{q.question}</button>)}
          {!matches.length && item.quick.length > few && <button type="button" className="quiet" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${item.quick.length - few} more`}</button>}
        </div>
        <label className="sr" htmlFor="question">Customer’s question</label>
        <div className="ask">
          <textarea id="question" rows={2} maxLength={1000} placeholder="Type or paste what the customer asked" value={question} onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
          <button className="primary" disabled={busy || !question.trim()}>{busy ? "Answering…" : "Get answer"}</button>
        </div>
        <p className="hint keys">Press Enter to send, or Shift and Enter for a new line.</p>
      </form>
    </>
  );
}

function AnswerCard({ caseId, entry, isNew }: { caseId: string; isNew: boolean; entry: QaEntry }) {
  const key = `${caseId}/${entry.id}`;
  const [reply, setReply] = useKept<string | null>(`${key}/reply`, null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useKept(`${key}/status`, "");

  async function draft() {
    setBusy(true);
    setStatus("");
    try {
      const result = await postJson<{ reply: string }>(`/api/cases/${caseId}/reply`, { answer_id: entry.id });
      setReply(result.reply);
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(reply ?? "");
      setStatus("Copied.");
    } catch {
      setStatus("Couldn’t copy. Select the text and copy it manually.");
    }
  }

  return (
    <article className={`turn answer${isNew ? " new" : ""}`}>
      <h3 className="bubble customer">{entry.question}</h3>
      <div className="bubble assistant">
        {isNew && <span className="badge unread">New</span>}
        <p>{entry.answer}</p>
        {entry.warnings.length > 0 && <div className="note"><strong>Check these figures before replying</strong>{entry.warnings.map((w) => <p key={w}>{w}</p>)}</div>}
        {reply === null
          ? <button onClick={draft} disabled={busy}>{busy ? "Drafting…" : "Draft a reply"}</button>
          : <div className="reply">
              <label htmlFor={`reply-${entry.id}`}>Reply to the customer</label>
              <textarea id={`reply-${entry.id}`} rows={9} value={reply} onChange={(e) => { setReply(e.target.value); setStatus(""); }} />
              <div className="row"><button className="primary" onClick={copy}>Copy reply</button><button onClick={draft} disabled={busy}>Undo my edits</button></div>
            </div>}
        <p className="hint" aria-live="polite">{status}</p>
      </div>
    </article>
  );
}
