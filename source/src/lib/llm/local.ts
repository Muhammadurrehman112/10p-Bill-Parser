import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import path from "node:path";
import { z } from "zod";
import { AppError } from "../errors";
import { resolveLocal, type LocalSetup } from "./local-files";
import type { JsonRequest, LlmClient } from "./types";

const HOST = "127.0.0.1";
const START_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 45 * 60_000; // a local model can take many minutes, so don't use fetch's shorter limits
const CONTEXT_TOKENS = 32_768;
const MAX_OUTPUT_TOKENS = 8_000;
const DLL_NOT_FOUND = 0xc0000135;

export const VC_RUNTIME_HELP =
  "Windows is missing the Microsoft Visual C++ runtime that the local model needs. Install it with: winget install Microsoft.VCRedist.2015+.x64";

function http(port: number, method: string, route: string, body?: string, timeout = 5_000): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: HOST, port, method, path: route, timeout, headers: body ? { "content-type": "application/json" } : {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end(body);
  });
}

interface Chunk {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  prompt_progress?: { total: number; processed: number };
  timings?: Record<string, number>;
  error?: { message?: string };
}

/** Sends a chat request and hands over each piece of the reply as it is written. Returns the body of a refused request. */
function streamChat(port: number, body: string, signal: AbortSignal | undefined, onChunk: (chunk: Chunk) => void): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: HOST, port, method: "POST", path: "/v1/chat/completions", timeout: REQUEST_TIMEOUT_MS, signal, headers: { "content-type": "application/json" } }, (res) => {
      const status = res.statusCode ?? 0;
      let buffer = "";
      res.setEncoding("utf8");
      res.on("data", (piece: string) => {
        buffer += piece;
        if (status !== 200) return;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith("data: ") || line.startsWith("data: [DONE]")) continue;
          try {
            onChunk(JSON.parse(line.slice(6)) as Chunk);
          } catch (error) {
            req.destroy(error as Error);
          }
        }
      });
      res.on("end", () => resolve({ status, text: buffer }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end(body);
  });
}

/** Starts llama.cpp on this computer when first needed and stops it when this process ends. */
class LocalServer {
  private child: ChildProcess | null = null;
  private starting: Promise<void> | null = null;

  constructor(private readonly setup: LocalSetup, readonly port: number) {}

  ensure(onStart?: () => void): Promise<void> {
    this.starting ??= this.start(onStart).catch((error) => {
      this.starting = null;
      throw error;
    });
    return this.starting;
  }

  /** True when a server with this model already runs, for example one started by the app while the CSV command runs. */
  private async ready(): Promise<boolean> {
    try {
      if ((await http(this.port, "GET", "/health")).status !== 200) return false;
      return (await http(this.port, "GET", "/v1/models")).text.includes(`"${this.setup.id}"`);
    } catch {
      return false;
    }
  }

  private async start(onStart?: () => void): Promise<void> {
    if (await this.ready()) return;
    onStart?.();
    const { runtimeDir, visionPath, weightsPath, id } = this.setup;
    const nested = path.join(runtimeDir, path.basename(runtimeDir).replace("llama.cpp", "llama"));
    const binary = [runtimeDir, nested].map((d) => path.join(d, process.platform === "win32" ? "llama-server.exe" : "llama-server")).find((f) => existsSync(f));
    if (!binary || !existsSync(visionPath) || !existsSync(weightsPath)) {
      throw new AppError("bad_config", `The local model "${id}" isn't downloaded yet. Run: npm run setup`);
    }
    const child = spawn(binary, [
      "--model", weightsPath, "--mmproj", visionPath, "--alias", id, "--host", HOST, "--port", String(this.port),
      "--ctx-size", String(CONTEXT_TOKENS), "--parallel", "1",
      // Don't keep old prompts in memory (up to 8 GB by default). A few small checkpoints of the latest one let
      // follow-up questions about the same bill skip re-reading its data.
      "--cache-ram", "0", "--ctx-checkpoints", "4", "--checkpoint-min-step", "0", "--reasoning", "off", "--offline", "--no-ui",
    ], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    this.child = child;
    let log = "";
    let failure: string | null = null;
    child.stderr?.on("data", (d: Buffer) => { log = (log + d.toString()).slice(-2000); });
    child.on("error", (e) => { failure = e.message; });
    child.on("exit", (code) => {
      failure = code !== null && code >>> 0 === DLL_NOT_FOUND ? VC_RUNTIME_HELP : `The local model stopped unexpectedly (${code}).`;
      this.child = null;
      this.starting = null; // the next request starts it again
    });
    process.once("exit", () => child.kill());

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (failure) {
        console.error(log);
        throw new AppError("bad_config", failure);
      }
      if (await this.ready()) return;
      await new Promise((r) => setTimeout(r, 500));
    }
    child.kill();
    throw new AppError("model_error", "The local model took too long to start. Close other programs to free memory, then try again.");
  }

  stop(): void {
    this.child?.kill();
  }
}

// Kept on globalThis because Next.js can load this module more than once.
const shared = globalThis as typeof globalThis & { localServers?: Map<string, LocalServer> };
const servers = (shared.localServers ??= new Map());

export function stopLocalServers(): void {
  for (const server of servers.values()) server.stop();
}

export class LocalClient implements LlmClient {
  readonly label: string;
  readonly concurrency = 1;
  readonly timed = true;
  private readonly server: LocalServer;

  constructor(name: string | undefined, port: number) {
    const setup = resolveLocal(name);
    this.label = `${setup.id} on this computer`;
    const key = `${setup.id}:${port}`;
    this.server = servers.get(key) ?? new LocalServer(setup, port);
    servers.set(key, this.server);
  }

  async generateJson<T>(request: JsonRequest<T>): Promise<T> {
    await this.server.ensure(() => request.onProgress?.({ at: "starting" }));
    const body = JSON.stringify({
      temperature: 0,
      max_tokens: MAX_OUTPUT_TOKENS,
      stream: true,
      return_progress: true,
      messages: [
        { role: "system", content: request.system },
        {
          role: "user",
          content: [
            ...(request.images ?? []).map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.base64}` } })),
            { type: "text", text: request.text },
          ],
        },
      ],
      response_format: { type: "json_schema", json_schema: { name: request.name, strict: true, schema: z.toJSONSchema(request.schema) } },
    });
    let content = "";
    let tokens = 0;
    let finish: string | null = null;
    let timings: Record<string, number> | undefined;
    let failure = "";
    let response;
    try {
      response = await streamChat(this.server.port, body, request.signal, (chunk) => {
        if (chunk.error) failure = chunk.error.message ?? "unknown error";
        if (chunk.prompt_progress) request.onProgress?.({ at: "looking", fraction: chunk.prompt_progress.processed / Math.max(1, chunk.prompt_progress.total) });
        timings = chunk.timings ?? timings;
        const choice = chunk.choices?.[0];
        finish = choice?.finish_reason ?? finish;
        if (choice?.delta?.content) {
          content += choice.delta.content;
          request.onProgress?.({ at: "writing", tokens: ++tokens, text: content });
        }
      });
    } catch {
      throw new AppError("model_error", "The local model stopped or took too long. Try again.");
    }
    if (response.status !== 200 || failure) {
      throw new AppError("model_error", `The local model returned an error (${response.status}): ${(failure || response.text).slice(0, 300)}`);
    }
    if (process.env.LOCAL_TIMINGS && timings) {
      const t = timings;
      console.log(`[${request.name}] read ${t.prompt_n} tokens in ${Math.round(t.prompt_ms! / 1000)}s, wrote ${t.predicted_n} in ${Math.round(t.predicted_ms! / 1000)}s`);
    }
    try {
      return request.schema.parse(JSON.parse(content));
    } catch {
      throw new AppError("model_error", finish === "length"
        ? "The local model's reply was cut off. Try again, or use the larger model."
        : "The local model returned a reply that couldn't be read. Try again.");
    }
  }
}
