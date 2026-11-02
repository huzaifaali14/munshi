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

/**
 * Minimal Chat Completions client. Network errors, timeouts, 429 and 5xx throw ordinary errors so the
 * queue retries; other 4xx (bad key, bad request) are thrown too but carry no response body, which may echo input.
 */
export async function completeJson(messages: ChatMessage[], opts: { fetchImpl?: typeof fetch } = {}): Promise<JsonCompletion> {
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
  const started = Date.now();
  const res = await (opts.fetchImpl ?? fetch)(`${env.OPENAI_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: env.OPENAI_MODEL, temperature: 0, response_format: { type: "json_object" }, messages }),
    signal: AbortSignal.timeout(env.OPENAI_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`OpenAI request failed with status ${res.status}`);
  const body = (await res.json()) as { model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number }; choices?: Array<{ message?: { content?: string | null; refusal?: string | null } }> };
  const content = body.choices?.[0]?.message?.content;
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
export async function transcribeAudio(input: { bytes: Buffer; mime: string; ext: string }, opts: { fetchImpl?: typeof fetch } = {}): Promise<{ text: string; model: string; latencyMs: number }> {
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
  const started = Date.now();
  const form = new FormData();
  form.set("model", env.OPENAI_TRANSCRIBE_MODEL);
  form.set("response_format", "json");
  form.set("file", new Blob([new Uint8Array(input.bytes)], { type: input.mime }), `voice.${input.ext}`);
  const res = await (opts.fetchImpl ?? fetch)(`${env.OPENAI_BASE_URL}/audio/transcriptions`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(env.OPENAI_TIMEOUT_MS * 2),
  });
  if (!res.ok) throw new Error(`OpenAI transcription failed with status ${res.status}`);
  const body = (await res.json()) as { text?: unknown };
  if (typeof body.text !== "string") throw new OpenAiBadOutputError("transcription has no text");
  return { text: body.text.trim(), model: env.OPENAI_TRANSCRIBE_MODEL, latencyMs: Date.now() - started };
}
