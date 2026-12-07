import type { DocumentAnalysis, ReceiptExtraction } from "@munshi/contracts";

export interface ReceiptExtractionInput {
  image: Buffer;
  mime: string;
  caption: string | null;
  /** The user's own expense categories; the model must choose from these or return null. */
  categories: string[];
  today: string;
  timezone: string;
  defaultCurrency: string;
}

export interface ReceiptExtractionResult {
  extraction: ReceiptExtraction;
  provider: string;
  model: string;
  promptVersion: string;
  latencyMs: number;
  costMicros: number;
}

/** No AI provider is configured: a permanent condition, not retried. */
export class AiNotConfiguredError extends Error {}
/** The provider answered but not with a valid extraction: permanent for this image. */
export class ExtractionInvalidError extends Error {}

/** The voice note is longer than the reader accepts. */
export class VoiceTooLongError extends ExtractionInvalidError {}

/**
 * Provider-agnostic seam. Core business logic depends only on this class; each vendor is one subclass.
 * Implementations send only the image and the minimum context above, never unrelated user data, and
 * must throw ordinary errors for transient failures so the job is retried.
 */
export abstract class AiExtractionService {
  abstract extractReceipt(input: ReceiptExtractionInput): Promise<ReceiptExtractionResult>;
}

export interface DocumentAnalysisInput {
  bytes: Buffer;
  /** Sniffed from the bytes (see sniffDocumentMime). */
  mime: string;
  filename: string | null;
  today: string;
}

export interface DocumentAnalysisResult {
  analysis: DocumentAnalysis;
  provider: string;
  model: string;
  promptVersion: string;
  latencyMs: number;
  costMicros: number;
}

/** Same contract as AiExtractionService: only the file and minimal context go out; transient failures throw ordinary errors. */
export abstract class AiDocumentService {
  abstract analyzeDocument(input: DocumentAnalysisInput): Promise<DocumentAnalysisResult>;
}

export interface TranscriptionInput {
  bytes: Buffer;
  mime: string;
  ext: string;
}

export interface TranscriptionResult {
  text: string;
  provider: string;
  model: string;
  latencyMs: number;
  costMicros: number;
}

/** Speech to text for voice notes. The transcript is treated exactly like a typed message afterwards. */
export abstract class AiTranscriptionService {
  abstract transcribe(input: TranscriptionInput): Promise<TranscriptionResult>;
}
