import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AppError } from "../errors";
import type { JsonRequest, LlmClient } from "./types";

export class AnthropicClient implements LlmClient {
  readonly label: string;
  private readonly client: Anthropic;

  constructor(private readonly model: string, apiKey: string) {
    this.client = new Anthropic({ apiKey, timeout: 5 * 60_000 });
    this.label = `anthropic/${model}`;
  }

  async generateJson<T>(request: JsonRequest<T>): Promise<T> {
    try {
      const response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 16_000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // if a safety classifier declines, retry on the provider's fallback model
        system: request.system,
        output_config: { effort: request.effort, format: betaZodOutputFormat(request.schema) },
        messages: [{
          role: "user",
          content: [
            ...(request.images ?? []).map((image) => ({
              type: "image" as const,
              source: { type: "base64" as const, media_type: image.mediaType, data: image.base64 },
            })),
            { type: "text" as const, text: request.text },
          ],
        }],
      });
      if (response.stop_reason !== "end_turn" || response.parsed_output === null) {
        throw new AppError("model_error", `The AI model returned no usable output (${response.stop_reason}). Please try again.`);
      }
      return request.schema.parse(response.parsed_output);
    } catch (error) {
      throw describe(error, this.model);
    }
  }
}

function describe(error: unknown, model: string): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Anthropic.AuthenticationError) {
    return new AppError("missing_api_key", "The AI provider rejected the API key. Check API_KEY in the .env file.");
  }
  if (error instanceof Anthropic.NotFoundError) {
    return new AppError("bad_config", `The model "${model}" wasn't found. Check MODEL_NAME in the .env file.`);
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new AppError("model_error", "The AI provider's rate limit was reached. Wait a minute, then try again.");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AppError("model_error", "Couldn't reach the AI provider. Check the internet connection, then try again.");
  }
  if (error instanceof Anthropic.APIError) {
    return new AppError("model_error", `The AI provider returned an error (${error.status}): ${error.message}`);
  }
  console.error(error);
  return new AppError("model_error", "The AI model returned a reply that couldn't be read. Please try again.");
}
