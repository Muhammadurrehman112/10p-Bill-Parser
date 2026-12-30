import type { z } from "zod";

export interface LlmImage {
  mediaType: "image/jpeg";
  base64: string;
}
/** What the model is doing. Hosted services don't report this. */
export type Progress = { at: "starting" } | { at: "looking"; fraction: number } | { at: "writing"; tokens: number; text: string };
export interface JsonRequest<T> {
  name: string;
  system: string;
  text: string;
  images?: LlmImage[];
  schema: z.ZodType<T>;
  /** "high" for reading images and arithmetic-heavy work, "low" for rewording. */
  effort: "low" | "medium" | "high";
  onProgress?: (progress: Progress) => void;
  signal?: AbortSignal;
}
export interface LlmClient {
  readonly label: string;
  /** How many requests to run at once. */
  readonly concurrency?: number;
  /** True when progress is reported, so the time left can be estimated. */
  readonly timed?: boolean;
  generateJson<T>(request: JsonRequest<T>): Promise<T>;
}
