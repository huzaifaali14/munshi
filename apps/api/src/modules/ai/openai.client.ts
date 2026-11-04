import OpenAI, { toFile } from "openai";
import { env } from "../../config/env";

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail: "high" } }
  | { type: "file"; file: { filename: string; file_data: string } };

export interface ChatMessage {
  role: "system" | "user";
  content: string | ContentPart[];
}

export interface JsonCompletion {
  json: unknown;
  model: string;
  latencyMs: number;
  /** USD per million tokens equals micro-USD per token, so no unit conversion is needed. */
  costMicros: number;
}

/** The provider replied with something that is not JSON: permanent for this input. */
export class OpenAiBadOutputError extends Error {}

let cached: { key: string; client: OpenAI } | undefined;

function client(): OpenAI {
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
  if (cached?.key !== env.OPENAI_API_KEY) {
    cached = { key: env.OPENAI_API_KEY, client: new OpenAI({ apiKey: env.OPENAI_API_KEY, baseURL: env.OPENAI_BASE_URL, timeout: env.OPENAI_TIMEOUT_MS, maxRetries: 1 }) };
  }
  return cached.client;
}

/** SDK errors can carry the response body, which may echo user input; only the status is kept. */
function sanitize(err: unknown, what: string): never {
  if (err instanceof OpenAI.APIError) throw new Error(`${what} failed with status ${err.status ?? "unknown"}`);
  throw err;
}

/**
 * JSON-mode Chat Completions through the official SDK. Network errors, timeouts, 429 and 5xx throw ordinary errors
 * so the queue retries; other failures are thrown too but carry no response body.
 */
export async function completeJson(messages: ChatMessage[]): Promise<JsonCompletion> {
  const started = Date.now();
  let body;
  try {
    body = await client().chat.completions.create({
      model: env.OPENAI_MODEL,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: messages as OpenAI.Chat.ChatCompletionMessageParam[],
    });
  } catch (err) {
    sanitize(err, "OpenAI request");
  }
  const content = body.choices[0]?.message?.content;
  if (!content) throw new OpenAiBadOutputError("empty or refused completion");
  try {
    return { json: JSON.parse(content), model: body.model ?? env.OPENAI_MODEL, latencyMs: Date.now() - started, costMicros: costOf(body.usage) };
  } catch {
    throw new OpenAiBadOutputError("completion is not JSON");
  }
}

export function costOf(usage: { prompt_tokens?: number; completion_tokens?: number } | undefined, inPrice = env.OPENAI_INPUT_USD_PER_MTOK, outPrice = env.OPENAI_OUTPUT_USD_PER_MTOK): number {
  return Math.ceil((usage?.prompt_tokens ?? 0) * inPrice + (usage?.completion_tokens ?? 0) * outPrice);
}

/** Audio transcription. Same error policy as completeJson: transient failures throw, bodies are never echoed. */
export async function transcribeAudio(input: { bytes: Buffer; mime: string; ext: string }): Promise<{ text: string; model: string; latencyMs: number }> {
  const started = Date.now();
  let body;
  try {
    const file = await toFile(input.bytes, `voice.${input.ext}`, { type: input.mime });
    body = await client().audio.transcriptions.create({ model: env.OPENAI_TRANSCRIBE_MODEL, response_format: "json", file }, { timeout: env.OPENAI_TIMEOUT_MS * 2 });
  } catch (err) {
    sanitize(err, "OpenAI transcription");
  }
  if (typeof body.text !== "string") throw new OpenAiBadOutputError("transcription has no text");
  return { text: body.text.trim(), model: env.OPENAI_TRANSCRIBE_MODEL, latencyMs: Date.now() - started };
}
