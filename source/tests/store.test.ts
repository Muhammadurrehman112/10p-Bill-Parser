import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addAnswer, createCase, getCase, markSeen } from "../src/lib/store";

const entry = (question: string) => ({ question, answer: "Yes.", warnings: [] });

describe("saved cases", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "cases-")); vi.stubEnv("DATA_DIR", dir); });
  afterEach(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

  it("marks a new answer as unread until it is seen", async () => {
    const { id } = await createCase("a.png", "image/png", Buffer.from("x"));
    await addAnswer(id, entry("One?"));
    expect((await getCase(id)).qa.map((q) => q.unread)).toEqual([true]);
    await markSeen(id);
    expect((await getCase(id)).qa.map((q) => q.unread)).toEqual([undefined]);
  });
  it("keeps every answer when several changes arrive together", async () => {
    const { id } = await createCase("a.png", "image/png", Buffer.from("x"));
    await Promise.all(["1", "2", "3", "4"].flatMap((q) => [addAnswer(id, entry(q)), markSeen(id)]));
    expect((await getCase(id)).qa.map((q) => q.question)).toEqual(["1", "2", "3", "4"]);
  });
});
