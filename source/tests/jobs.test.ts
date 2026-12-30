import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { cancelJobs, foundValues, isReading, jobSteps, listJobs, remainingSeconds, runJob, type JobHandle, type JobState } from "../src/lib/jobs";

const local = { concurrency: 1, timed: true };
const deferred = () => { let done!: () => void; const wait = new Promise<void>((r) => { done = r; }); return { wait, done }; };
const state = (s: Partial<JobState>): JobState =>
  ({ kind: "read", stage: "read", stageAt: 0, form: "summary", starting: false, rechecked: false, look: 0, tokens: 0, writingAt: null, text: "", ...s });

describe("job queue", () => {
  it("runs one local job at a time and lets questions go before waiting bills", async () => {
    const order: string[] = [];
    const gate = deferred();
    const first = runJob("read", "a", local, async () => { order.push("a"); await gate.wait; });
    const second = runJob("read", "b", local, async () => { order.push("b"); });
    const third = runJob("question", "c", local, async () => { order.push("c"); });
    expect(listJobs().map((j) => [j.case_id, j.state, j.ahead])).toEqual([["a", "running", 0], ["c", "waiting", 1], ["b", "waiting", 2]]);
    gate.done();
    await Promise.all([first, second, third]);
    expect(order).toEqual(["a", "c", "b"]);
    expect(listJobs()).toEqual([]);
  });
  it("cancels waiting and running jobs, then carries on with the rest", async () => {
    const running = runJob("read", "a", local, ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("closed")))));
    const waiting = runJob("read", "b", local, async () => "never");
    const last = runJob("read", "c", local, async () => "done");
    const ended = Promise.allSettled([running, waiting]);
    cancelJobs("b");
    cancelJobs("a");
    expect((await ended).map((r) => r.status === "rejected" && r.reason.code)).toEqual(["cancelled", "cancelled"]);
    expect(await last).toBe("done");
    expect(isReading("a")).toBe(false);
  });
  it("frees its place when a job fails", async () => {
    await expect(runJob("read", "a", local, async () => { throw new Error("broken"); })).rejects.toThrow("broken");
    expect(await runJob("read", "b", local, async () => 1)).toBe(1);
  });
});

describe("progress", () => {
  it("shows the current step and only mentions a second look when there is one", async () => {
    const gate = deferred();
    let handle!: JobHandle;
    const job = runJob("read", "a", local, async (h) => { handle = h; await gate.wait; });
    await Promise.resolve();
    const now = () => listJobs()[0]!.steps.find((s) => s.state === "now")?.label;
    handle.stage("layout")({ at: "looking", fraction: 0.5 });
    expect(now()).toBe("Identify the bill’s layout");
    const report = handle.stage("read", "ke");
    report({ at: "looking", fraction: 0.4 });
    expect(now()).toBe("Look closely at the bill");
    report({ at: "writing", tokens: 400, text: '{"tariff":"A1-R","bill_month":"Apr-26","due_date":"21-Ap' });
    expect(now()).toBe("Copy the figures");
    expect(listJobs()[0]!.found).toEqual([{ label: "Bill month", value: "Apr-26" }, { label: "Tariff", value: "A1-R" }]);
    expect(listJobs()[0]!.steps.map((s) => s.label).join()).not.toContain("again");
    handle.stage("recheck", "ke")({ at: "looking", fraction: 0.1 });
    expect(now()).toBe("Some figures didn’t agree, so look again");
    gate.done();
    await job;
  });
  it("shows the model starting before anything else", () => {
    expect(jobSteps(state({ stage: "layout", starting: true })).map((s) => s.state)).toEqual(["now", "next", "next", "next", "next"]);
    expect(jobSteps(state({ stage: "read", starting: true })).map((s) => s.state)).toEqual(["done", "done", "now", "next", "next"]);
  });
  it("estimates the time left from the measured writing speed", () => {
    expect(remainingSeconds(state({ writingAt: 0, tokens: 395 }), 100_000)).toBe(100);
    expect(remainingSeconds(state({ writingAt: 0, tokens: 2000 }), 100_000)).toBe(3);
    expect(remainingSeconds(state({ look: 0.5 }), 30_000)).toBeGreaterThan(30);
  });
  it("ignores half-written and unlisted values", () => {
    expect(foundValues('{"tariff":"A-1","customer_name":"X","due_date":""')).toEqual([{ label: "Tariff", value: "A-1" }]);
  });
});

describe("local model connection", () => {
  let server: Server | undefined;
  afterEach(() => { server?.closeAllConnections(); server?.close(); });
  const connect = async (chunks: object[], finish = true) => {
    const closed = deferred();
    server = createServer((req, res) => {
      if (req.url === "/health") return void res.end("{}");
      if (req.url === "/v1/models") return void res.end('{"data":[{"id":"qwen3.5-4b"}]}');
      req.resume();
      res.on("close", closed.done);
      res.setHeader("content-type", "text/event-stream");
      // Split mid-line, as a network can.
      const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + (finish ? "data: [DONE]\n\n" : "");
      res.write(text.slice(0, 25));
      setTimeout(() => { res.write(text.slice(25)); if (finish) res.end(); }, 20);
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const { LocalClient } = await import("../src/lib/llm/local");
    return { llm: new LocalClient("qwen3.5-4b", (server.address() as AddressInfo).port), closed: closed.wait };
  };
  const request = { name: "x", system: "", text: "", schema: z.object({ a: z.string() }), effort: "low" as const };
  const piece = (content: string) => ({ choices: [{ delta: { content } }] });

  it("joins the streamed reply and reports each part", async () => {
    const { llm } = await connect([{ prompt_progress: { total: 10, processed: 5 } }, piece('{"a":'), piece('"b"}')]);
    const seen: string[] = [];
    expect(await llm.generateJson({ ...request, onProgress: (p) => seen.push(p.at) })).toEqual({ a: "b" });
    expect(seen).toEqual(["looking", "writing", "writing"]);
  });
  it("explains errors sent mid-reply", async () => {
    const { llm } = await connect([piece("{"), { error: { message: "out of memory" } }]);
    await expect(llm.generateJson(request)).rejects.toThrow("out of memory");
  });
  it("disconnects when cancelled, which stops the model", async () => {
    const { llm, closed } = await connect([piece("{")], false);
    const controller = new AbortController();
    await expect(llm.generateJson({ ...request, signal: controller.signal, onProgress: () => controller.abort() })).rejects.toThrow();
    await closed;
  });
});
