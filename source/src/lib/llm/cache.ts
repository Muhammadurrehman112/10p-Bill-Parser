import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { JsonRequest, LlmClient } from "./types";

/**
 * Saves each model reply under a hash of the exact request, so an interrupted CSV run can continue where it stopped.
 * Any change to an image, prompt, schema or model gives a new hash, so a stale reply is never reused.
 */
export class CachedClient implements LlmClient {
  readonly label: string;
  constructor(private readonly inner: LlmClient, private readonly dir: string) {
    this.label = inner.label;
  }

  async generateJson<T>(request: JsonRequest<T>): Promise<T> {
    const { name, system, text, images, schema, effort } = request;
    const key = createHash("sha256").update(JSON.stringify([this.label, name, system, text, images, z.toJSONSchema(schema), effort])).digest("hex");
    const file = path.join(this.dir, `${name}-${key.slice(0, 32)}.json`);
    try {
      return schema.parse(JSON.parse(await readFile(file, "utf8")));
    } catch {
      const reply = await this.inner.generateJson(request);
      await mkdir(this.dir, { recursive: true });
      await writeFile(file, JSON.stringify(reply));
      return reply;
    }
  }
}
