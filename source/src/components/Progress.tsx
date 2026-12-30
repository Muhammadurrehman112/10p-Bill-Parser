import type { JobView } from "../lib/jobs";
import { duration, timeLeft } from "./format";

/** One line on where a job is, for tight spaces. */
export function progressLine(job: JobView | undefined): string {
  if (!job) return "Starting…";
  if (job.state === "waiting") return `Waiting for ${job.ahead === 1 ? "1 other task" : `${job.ahead} other tasks`} to finish`;
  const step = job.steps.find((s) => s.state === "now")?.label ?? "Getting ready";
  return job.remaining_seconds === null ? step : `${step}. ${timeLeft(job.remaining_seconds)}`;
}

export function ReadingProgress({ job, onCancel }: { job: JobView | undefined; onCancel: () => void }) {
  const waiting = job?.state === "waiting";
  const now = job?.steps.find((s) => s.state === "now");
  return (
    <div className="scroll reading">
      <div>
        <h2>{waiting ? "Waiting to read this bill" : "Reading the bill"}</h2>
        <p className="left">{!job ? "Starting…" : waiting ? progressLine(job) : job.remaining_seconds === null ? "This can take a minute" : timeLeft(job.remaining_seconds)}</p>
        {job && <p className="hint">{duration(job.elapsed_seconds)} {waiting ? "in the queue" : "so far"}</p>}
      </div>
      {job && job.steps.length > 0 && (
        <ol className="steps">{job.steps.map((s) => (
          <li key={s.label} className={s.state} aria-current={s.state === "now" ? "step" : undefined}>
            <span className="mark" aria-hidden>{s.state === "done" ? "✓" : ""}</span>
            <div><span>{s.label}{s.state === "done" && <span className="sr"> (done)</span>}</span>
              {s.fraction !== null && <progress value={s.fraction} max={1} aria-label={s.label} />}</div>
          </li>
        ))}</ol>
      )}
      <p className="sr" role="status">{waiting ? "Waiting" : now?.label}</p>
      {job && job.found.length > 0 && (
        <section><h3>Found so far</h3>
          <dl className="facts">{job.found.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>
          <p className="hint">These are as printed on the bill and haven’t been checked yet.</p>
        </section>
      )}
      <p className="hint">You can open other cases, add more bills or refresh this page. Reading carries on as long as the app is running.</p>
      <div className="row"><button onClick={onCancel}>Cancel reading</button></div>
    </div>
  );
}
