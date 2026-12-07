import { Module } from "@nestjs/common";
import { documentAnalysisSchema, receiptExtractionSchema, routerResultSchema, type RouterResult } from "@munshi/contracts";
import { env } from "../../config/env";
import { AiRouterService, RouterInput, RouterOutputInvalidError } from "./router";
import { AiDocumentService, AiExtractionService, AiTranscriptionService, AiNotConfiguredError, ExtractionInvalidError, VoiceTooLongError, type DocumentAnalysisResult, type TranscriptionResult, type ReceiptExtractionInput, type ReceiptExtractionResult } from "./extraction";
import { AiUsageService } from "./ai-usage.service";
import { AiToolChatService, DisabledToolChatService, OpenAiToolChatService } from "./agent-chat";
import { completeJson } from "./openai.client";
import { OpenAiDocumentService, OpenAiExtractionService, OpenAiRouterService, OpenAiTranscriptionService } from "./openai.services";
import { localReader } from "./reader.client";
import { routeByRules } from "./rule-router";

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

class NotConfiguredDocumentService extends AiDocumentService {
  async analyzeDocument(): Promise<DocumentAnalysisResult> {
    throw new AiNotConfiguredError("no AI provider configured");
  }
}

/** Development only: finds nothing, so uploads exercise the pipeline without a model. */
class MockDocumentService extends AiDocumentService {
  async analyzeDocument(): Promise<DocumentAnalysisResult> {
    const analysis = documentAnalysisSchema.parse({ document_type: null, title: null, expiry_date: null, extracted_text: null });
    return { analysis, provider: "mock", model: "mock", promptVersion: "mock-1", latencyMs: 0, costMicros: 0 };
  }
}

class NotConfiguredTranscriptionService extends AiTranscriptionService {
  async transcribe(): Promise<TranscriptionResult> {
    throw new AiNotConfiguredError("no AI provider configured");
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

function requireOpenAiKey() {
  if (!env.OPENAI_API_KEY) throw new Error("AI_PROVIDER=openai requires OPENAI_API_KEY");
  return completeJson;
}

@Module({
  providers: [
    AiUsageService,
    {
      provide: AiRouterService,
      useFactory: (): AiRouterService => {
        if (env.AI_PROVIDER === "mock") {
          if (env.NODE_ENV === "production") throw new Error("AI_PROVIDER=mock is not allowed in production");
          return new MockRouterService();
        }
        if (env.AI_PROVIDER === "openai") return new OpenAiRouterService(requireOpenAiKey());
        return new RuleRouterService();
      },
    },
    {
      provide: AiToolChatService,
      useFactory: (): AiToolChatService => {
        if (env.AI_PROVIDER === "openai") {
          requireOpenAiKey();
          return new OpenAiToolChatService();
        }
        return new DisabledToolChatService();
      },
    },
    {
      provide: AiExtractionService,
      useFactory: (): AiExtractionService => {
        if (env.AI_PROVIDER === "mock") {
          if (env.NODE_ENV === "production") throw new Error("AI_PROVIDER=mock is not allowed in production");
          return new MockExtractionService();
        }
        if (env.AI_PROVIDER === "openai") return new OpenAiExtractionService(requireOpenAiKey(), localReader());
        return new NotConfiguredExtractionService();
      },
    },
    {
      provide: AiDocumentService,
      useFactory: (): AiDocumentService => {
        if (env.AI_PROVIDER === "mock") {
          if (env.NODE_ENV === "production") throw new Error("AI_PROVIDER=mock is not allowed in production");
          return new MockDocumentService();
        }
        if (env.AI_PROVIDER === "openai") return new OpenAiDocumentService(requireOpenAiKey(), localReader());
        return new NotConfiguredDocumentService();
      },
    },
    {
      provide: AiTranscriptionService,
      useFactory: (): AiTranscriptionService => {
        if (env.AI_PROVIDER === "openai") {
          requireOpenAiKey();
          return new OpenAiTranscriptionService(undefined, localReader());
        }
        return new NotConfiguredTranscriptionService();
      },
    },
  ],
  exports: [AiToolChatService, AiExtractionService, AiRouterService, AiDocumentService, AiTranscriptionService, AiUsageService],
})
export class AiModule {}

export { AiDocumentService, AiExtractionService, AiTranscriptionService, AiNotConfiguredError, ExtractionInvalidError, VoiceTooLongError };
export type { ReceiptExtractionInput, ReceiptExtractionResult };
