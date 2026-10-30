import type { ReceiptExtraction } from "@munshi/contracts";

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

/**
 * Provider-agnostic seam. Core business logic depends only on this class; each vendor is one subclass.
 * Implementations send only the image and the minimum context above, never unrelated user data, and
 * must throw ordinary errors for transient failures so the job is retried.
 */
export abstract class AiExtractionService {
  abstract extractReceipt(input: ReceiptExtractionInput): Promise<ReceiptExtractionResult>;
}
