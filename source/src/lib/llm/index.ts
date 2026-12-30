import { AppError } from "../errors";
import { AnthropicClient } from "./anthropic";
import { LocalClient } from "./local";
import { OpenAiCompatibleClient } from "./openai-compatible";
import type { LlmClient } from "./types";

const BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  grok: "https://api.x.ai/v1",
};

/** Uses the model on this computer unless MODEL_PROVIDER names a hosted service. */
export function createLlm(env: Record<string, string | undefined> = process.env): LlmClient {
  const provider = (env.MODEL_PROVIDER || "local").toLowerCase();
  if (provider === "local") return new LocalClient(env.MODEL_NAME || undefined, Number(env.LOCAL_MODEL_PORT) || 8089);
  const key = env.API_KEY && env.API_KEY !== "your-api-key-here" ? env.API_KEY : "";
  if (!key) {
    throw new AppError("missing_api_key", "No API key is set. Copy .env.example to .env, add your API_KEY, then restart the app.");
  }
  if (provider === "anthropic") return new AnthropicClient(env.MODEL_NAME || "claude-opus-5-6", key);

  const baseUrl = env.MODEL_BASE_URL || BASE_URLS[provider];
  if (!baseUrl) {
    throw new AppError("bad_config", `Unknown MODEL_PROVIDER "${provider}". Use local, anthropic, ${Object.keys(BASE_URLS).join(", ")}.`);
  }
  if (!env.MODEL_NAME) throw new AppError("bad_config", `Set MODEL_NAME in .env for provider "${provider}".`);
  return new OpenAiCompatibleClient(env.MODEL_NAME, baseUrl, key);
}
