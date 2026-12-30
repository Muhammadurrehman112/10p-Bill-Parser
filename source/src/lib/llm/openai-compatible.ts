import { z } from "zod";
import { AppError } from "../errors";
import type { JsonRequest, LlmClient } from "./types";

const ATTEMPTS = 3;

/** Any service with an OpenAI-style /chat/completions endpoint: OpenAI, Gemini, Grok, or a local Ollama. */
export class OpenAiCompatibleClient implements LlmClient {
  readonly label: string;

  constructor(private readonly model: string, private readonly baseUrl: string, private readonly apiKey: string) {
    this.label = `${new URL(baseUrl).host}/${model}`;
  }

  async generateJson<T>(request: JsonRequest<T>): Promise<T> {
    const body = JSON.stringify({
      model: this.model,
      messages: [
        { role: "system", content: request.system },
        {
          role: "user",
          content: [
            ...(request.images ?? []).map((image) => ({
              type: "image_url",
              image_url: { url: `data:${image.mediaType};base64,${image.base64}` },
            })),
            { type: "text", text: request.text },
          ],
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: request.name, strict: true, schema: z.toJSONSchema(request.schema) },
      },
    });

    let last = new AppError("model_error", "The AI model didn't respond. Please try again.");
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 2_000 * 2 ** attempt));
      let response: Response;
      try {
        response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
          body,
          signal: AbortSignal.timeout(5 * 60_000),
        });
      } catch {
        last = new AppError("model_error", "Couldn't reach the AI provider. Check the connection and MODEL_BASE_URL.");
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw new AppError("missing_api_key", "The AI provider rejected the API key. Check API_KEY in the .env file.");
      }
      if (response.status === 429 || response.status >= 500) {
        last = new AppError("model_error", `The AI provider is busy or rate limited (${response.status}). Wait a minute, then try again.`);
        continue;
      }
      if (!response.ok) {
        throw new AppError("model_error", `The AI provider returned an error (${response.status}): ${(await response.text()).slice(0, 300)}`);
      }
      try {
        const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
        return request.schema.parse(JSON.parse(data.choices?.[0]?.message?.content ?? ""));
      } catch {
        last = new AppError("model_error", "The AI model returned a reply that couldn't be read. Please try again.");
      }
    }
    throw last;
  }
}
