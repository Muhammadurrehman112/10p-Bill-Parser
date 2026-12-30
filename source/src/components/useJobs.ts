import { useCallback, useEffect, useRef, useState } from "react";
import type { JobView } from "../lib/jobs";
import { api } from "./format";

/** Follows the server's jobs every second while there are any, and says when a case has a new reading or answer. */
export function useJobs(onEnded: (caseId: string) => void, onError: (error: unknown) => void) {
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const [following, setFollowing] = useState(true); // true at first, to pick up reads that began before a refresh
  const active = useRef(new Set<string>());
  const failures = useRef(0);

  const accept = useCallback((next: JobView[]) => {
    const now = new Set(next.map((j) => j.case_id));
    for (const id of active.current) if (!now.has(id)) onEnded(id);
    active.current = now;
    setJobs(next);
  }, [onEnded]);

  useEffect(() => {
    if (!following) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let again = true;
      try {
        const next = await api<JobView[]>("/api/progress");
        if (stopped) return;
        failures.current = 0;
        accept(next);
        again = next.length > 0;
      } catch (error) {
        if (stopped) return;
        if (++failures.current === 5) onError(error);
      }
      if (again) timer = setTimeout(poll, failures.current > 4 ? 5000 : 1000);
      else setFollowing(false);
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [following, accept, onError]);

  const startRead = useCallback(async (id: string) => {
    setStarting((set) => new Set(set).add(id));
    try {
      const next = await api<JobView[]>(`/api/cases/${id}/read`, { method: "POST" });
      active.current.add(id); // so a read that ends at once is still noticed
      accept(next);
      setFollowing(true);
    } catch (error) {
      onError(error);
    } finally {
      setStarting((set) => new Set([...set].filter((x) => x !== id)));
    }
  }, [accept, onError]);

  /** Call after sending a question or reply, which the server runs as a job too. */
  const follow = useCallback(() => { setTimeout(() => setFollowing(true), 300); }, []);
  const readJob = (id: string) => jobs.find((j) => j.case_id === id && j.kind === "read");
  const isReading = (id: string) => starting.has(id) || readJob(id) !== undefined;
  return { jobs, readJob, isReading, startRead, follow };
}
