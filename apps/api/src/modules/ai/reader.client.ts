import { Logger } from "@nestjs/common";
import { env } from "../../config/env";

export interface ReadText {
  text: string;
  /** "text" was stored in the file; "ocr" was recognised from a picture. */
  method: "text" | "ocr";
  /** Mean recognition score, 0..1. */
  quality: number;
  /** Share of lines recognised with a low score. */
  lowLines: number;
  ms: number;
}

export interface HeardText {
  text: string;
  quality: number;
  seconds: number;
  ms: number;
}

/** "unreadable" is about the file itself; "unavailable" means the reader is off, down or too slow. */
export type ReaderResult<T> = { status: "ok"; value: T } | { status: "unreadable"; reason: string } | { status: "unavailable" };

/** The free, self-hosted file and voice reader (apps/reader). Callers fall back to the paid provider when it can't help. */
export interface LocalReader {
  read(bytes: Buffer, mime: string): Promise<ReaderResult<ReadText>>;
  transcribe(bytes: Buffer, mime: string): Promise<ReaderResult<HeardText>>;
}

const READ_TIMEOUT_MS = 60_000;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export class HttpReader implements LocalReader {
  private readonly log = new Logger("Reader");

  constructor(
    private readonly base: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async read(bytes: Buffer, mime: string): Promise<ReaderResult<ReadText>> {
    return this.post("/read", bytes, mime, READ_TIMEOUT_MS, (j) => ({
      text: String(j.text).trim(),
      method: j.method === "text" ? "text" : "ocr",
      quality: num(j.quality),
      lowLines: num(j.low_lines),
      ms: num(j.ms),
    }));
  }

  async transcribe(bytes: Buffer, mime: string): Promise<ReaderResult<HeardText>> {
    return this.post("/transcribe", bytes, mime, env.READER_VOICE_TIMEOUT_MS, (j) => ({ text: String(j.text).trim(), quality: num(j.quality), seconds: num(j.seconds), ms: num(j.ms) }));
  }

  private async post<T>(path: string, bytes: Buffer, mime: string, timeoutMs: number, parse: (json: Record<string, unknown>) => T): Promise<ReaderResult<T>> {
    try {
      const res = await this.fetcher(this.base + path, { method: "POST", headers: { "content-type": mime }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(timeoutMs) });
      const json = (await res.json()) as Record<string, unknown>;
      if (res.status === 422 || res.status === 413) return { status: "unreadable", reason: String(json.error) };
      if (!res.ok || typeof json.text !== "string") throw new Error(`status ${res.status}`);
      return { status: "ok", value: parse(json) };
    } catch (err) {
      this.log.warn(`${path} unavailable: ${(err as Error).message}`);
      return { status: "unavailable" };
    }
  }
}

export const localReader = (): LocalReader | null => (env.READER_URL ? new HttpReader(env.READER_URL.replace(/\/$/, "")) : null);

const MIN_OCR_QUALITY = 0.9;
const MAX_LOW_LINES = 0.15;
const MIN_OCR_CHARS = 20;
/** Characters a PDF with broken fonts yields instead of its real text. */
const BROKEN = /[�-\u0000-\u0008\u000E-\u001F]/g;
const MAX_BROKEN_SHARE = 0.05;

/** Good enough to describe and search a document. */
export function readsWell(r: ReadText): boolean {
  if (!r.text || (r.text.match(BROKEN)?.length ?? 0) / r.text.length > MAX_BROKEN_SHARE) return false;
  return r.method === "text" || (r.quality >= MIN_OCR_QUALITY && r.lowLines <= MAX_LOW_LINES && r.text.length >= MIN_OCR_CHARS);
}

/** Money needs more: every line recognised clearly. */
export const readsExactly = (r: ReadText): boolean => readsWell(r) && (r.method === "text" || (r.quality >= 0.95 && r.lowLines === 0));
