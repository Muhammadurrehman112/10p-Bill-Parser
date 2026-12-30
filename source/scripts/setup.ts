import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { VC_RUNTIME_HELP } from "../src/lib/llm/local";
import { resolveLocal } from "../src/lib/llm/local-files";

const ATTEMPTS = 50;
const STALL_MS = 60_000;
const gb = (bytes: number) => `${(bytes / 1e9).toFixed(2)} GB`;
const sizeOf = (file: string) => stat(file).then((s) => s.size, () => 0);

async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** Downloads to a .part file, resumes after interruptions, and renames only once the checksum matches. */
async function download(url: string, target: string, checksum: string): Promise<void> {
  const name = path.basename(target);
  if (existsSync(target)) return console.log(`${name}: already downloaded`);
  await mkdir(path.dirname(target), { recursive: true });
  const part = `${target}.part`;

  for (let attempt = 1; ; attempt++) {
    const start = await sizeOf(part);
    const abort = new AbortController();
    let stall = setTimeout(() => abort.abort(), STALL_MS);
    try {
      const response = await fetch(url, { headers: start ? { range: `bytes=${start}-` } : {}, signal: abort.signal });
      if (response.status !== 416) { // 416: the .part file is already complete
        if (!response.ok || !response.body) throw new Error(`the server returned ${response.status}`);
        const resumed = response.status === 206;
        let done = resumed ? start : 0;
        const total = done + Number(response.headers.get("content-length") ?? 0);
        let shown = 0;
        const progress = new Transform({
          transform(chunk: Buffer, _encoding, next) {
            clearTimeout(stall);
            stall = setTimeout(() => abort.abort(), STALL_MS);
            done += chunk.length;
            if (Date.now() - shown > 15_000) {
              shown = Date.now();
              console.log(`${name}: ${gb(done)} of ${gb(total)} (${Math.floor((done / total) * 100)}%)`);
            }
            next(null, chunk);
          },
        });
        await pipeline(Readable.fromWeb(response.body as never), progress, createWriteStream(part, { flags: resumed ? "a" : "w" }), { signal: abort.signal });
      }
      break;
    } catch (error) {
      if (attempt >= ATTEMPTS) throw new Error(`${name} couldn't be downloaded. Run setup again to continue from where it stopped.`, { cause: error });
      console.log(`${name}: connection interrupted, continuing (${attempt})`);
      await new Promise((r) => setTimeout(r, Math.min(30_000, 2_000 * attempt)));
    } finally {
      clearTimeout(stall);
    }
  }

  console.log(`${name}: checking`);
  if ((await sha256(part)) !== checksum) {
    await rm(part);
    throw new Error(`${name} didn't match its expected checksum, so it was removed. Run setup again.`);
  }
  await rename(part, target);
  console.log(`${name}: ready`);
}

try {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const requested = process.argv[2] ?? ((process.env.MODEL_PROVIDER || "local") === "local" ? process.env.MODEL_NAME : undefined);
  const setup = resolveLocal(requested);
  console.log(`Setting up ${setup.id} (${setup.model.description}, ${setup.model.license}) in ${setup.root}`);

  const marker = path.join(setup.runtimeDir, ".complete");
  if (!existsSync(marker)) {
    await download(setup.runtime.url, setup.runtime.archive, setup.runtime.sha256);
    await rm(setup.runtimeDir, { recursive: true, force: true });
    await mkdir(setup.runtimeDir, { recursive: true });
    // Windows ships a tar that also opens zip files; naming it avoids picking up Git Bash's tar.
    const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    execFileSync(tar, ["-xf", setup.runtime.archive, "-C", setup.runtimeDir]);
    await writeFile(marker, "");
    await rm(setup.runtime.archive);
  }
  for (const file of setup.files) await download(file.url, file.target, file.sha256);
  if (process.platform === "win32") {
    const test = spawnSync(path.join(setup.runtimeDir, "llama-server.exe"), ["--version"], { windowsHide: true });
    if ((test.status ?? 0) >>> 0 === 0xc0000135) throw new Error(`The downloads are complete, but ${VC_RUNTIME_HELP}`);
  }
  console.log("Setup finished. Start the app with: npm start");
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
