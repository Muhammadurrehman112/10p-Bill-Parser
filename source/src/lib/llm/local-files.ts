import { readFileSync } from "node:fs";
import path from "node:path";
import { AppError } from "../errors";

interface RemoteFile { file: string; sha256: string }
interface ModelEntry { description: string; license: string; base_url: string; vision: RemoteFile; weights: RemoteFile }
interface Manifest {
  runtime: { version: string; base_url: string; platforms: Record<string, RemoteFile> };
  default_model: string;
  models: Record<string, ModelEntry>;
}

/** Downloaded files live here. The folder is excluded from git; models.json pins exactly what goes in it. */
export const modelsDir = () => path.resolve(/* turbopackIgnore: true */ process.env.MODELS_DIR || "models");

export const readManifest = () =>
  JSON.parse(readFileSync(path.resolve(/* turbopackIgnore: true */ "models.json"), "utf8")) as Manifest;

export function resolveLocal(name?: string) {
  const manifest = readManifest();
  const id = name || manifest.default_model;
  const model = manifest.models[id];
  if (!model) {
    throw new AppError("bad_config", `Unknown local model "${id}". Set MODEL_NAME to one of: ${Object.keys(manifest.models).join(", ")}.`);
  }
  const key = `${process.platform}-${process.arch}`;
  const platform = manifest.runtime.platforms[key];
  if (!platform) throw new AppError("bad_config", `The local model runtime isn't available for ${key}.`);
  const root = modelsDir();
  const runtimeDir = path.join(root, `llama.cpp-${manifest.runtime.version}`);
  return {
    id, model, runtimeDir, root,
    runtime: { url: manifest.runtime.base_url + platform.file, sha256: platform.sha256, archive: path.join(root, platform.file) },
    files: [model.vision, model.weights].map((f) => ({ url: model.base_url + f.file, sha256: f.sha256, target: path.join(root, id, f.file) })),
    visionPath: path.join(root, id, model.vision.file),
    weightsPath: path.join(root, id, model.weights.file),
  };
}
export type LocalSetup = ReturnType<typeof resolveLocal>;
