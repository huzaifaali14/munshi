import { Module } from "@nestjs/common";
import { receiptExtractionSchema, routerResultSchema, type ReceiptExtraction, type RouterResult } from "@munshi/contracts";
import { env } from "../../config/env";
import { AiRouterService, RouterInput, RouterOutputInvalidError } from "./router";
import { routeByRules } from "./rule-router";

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

class NotConfiguredExtractionService extends AiExtractionService {
  async extractReceipt(): Promise<ReceiptExtractionResult> {
    throw new AiNotConfiguredError("no AI provider configured");
  }
}

/** Development only: takes the extraction from a caption of the form `mock:{...json...}`. */
export class MockExtractionService extends AiExtractionService {
  async extractReceipt(input: ReceiptExtractionInput): Promise<ReceiptExtractionResult> {
    const started = Date.now();
    const match = input.caption?.match(/^mock:(.*)$/s);
    const unreadable = receiptExtractionSchema.parse({
      merchant: null,
      transaction_date: null,
      currency: null,
      subtotal_minor: null,
      tax_minor: null,
      discount_minor: null,
      total_minor: null,
      payment_method: null,
      category: null,
      items: [],
      confidence: {},
      warnings: ["unreadable"],
    });

    let extraction = unreadable;
    if (match) {
      let raw: unknown;
      try {
        raw = JSON.parse(match[1]!);
      } catch {
        throw new ExtractionInvalidError("mock caption is not JSON");
      }
      const parsed = receiptExtractionSchema.safeParse(raw);
      if (!parsed.success) throw new ExtractionInvalidError(parsed.error.message);
      extraction = parsed.data;
    }
    return { extraction, provider: "mock", model: "mock", promptVersion: "mock-1", latencyMs: Date.now() - started, costMicros: 0 };
  }
}

/** Default router: deterministic commands only (no model involved). */
class RuleRouterService extends AiRouterService {
  async route(input: RouterInput): Promise<RouterResult> {
    return routeByRules(input);
  }
}

/** Development only: `mock:{"actions":[...],"needs_clarification":false}` injects a model-style result. */
class MockRouterService extends AiRouterService {
  async route(input: RouterInput): Promise<RouterResult> {
    const match = input.text.match(/^mock:([\s\S]*)$/);
    if (!match) return routeByRules(input);
    let raw: unknown;
    try {
      raw = JSON.parse(match[1]!);
    } catch {
      throw new RouterOutputInvalidError("mock router payload is not JSON");
    }
    // Model output is untrusted until it passes the action contract.
    const parsed = routerResultSchema.safeParse(raw);
    if (!parsed.success) throw new RouterOutputInvalidError(parsed.error.message);
    return parsed.data;
  }
}

@Module({
  providers: [
    {
      provide: AiRouterService,
      useFactory: (): AiRouterService => {
        if (env.AI_PROVIDER === "mock") {
          if (env.NODE_ENV === "production") throw new Error("AI_PROVIDER=mock is not allowed in production");
          return new MockRouterService();
        }
        return new RuleRouterService();
      },
    },
    {
      provide: AiExtractionService,
      useFactory: (): AiExtractionService => {
        if (env.AI_PROVIDER === "mock") {
          if (env.NODE_ENV === "production") throw new Error("AI_PROVIDER=mock is not allowed in production");
          return new MockExtractionService();
        }
        return new NotConfiguredExtractionService();
      },
    },
  ],
  exports: [AiExtractionService, AiRouterService],
})
export class AiModule {}
