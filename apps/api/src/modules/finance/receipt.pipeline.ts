import { Inject, Injectable, Logger } from "@nestjs/common";
import { formatMinor, type ReceiptExtraction } from "@munshi/contracts";
import type { Pool, PoolClient } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { todayInTimeZone } from "../../common/time";
import { AiUsageService } from "../ai/ai-usage.service";
import { AiExtractionService, AiNotConfiguredError, ExtractionInvalidError, type ReceiptExtractionResult } from "../ai/ai.module";

import { evaluateReceipt, type ReceiptDecision } from "./receipt-policy";

export interface ReceiptInput {
  userId: string;
  inboundMessageId: string;
  caption: string | null;
  media: { key: string; mime: string; sha256: string; size: number; bytes: Buffer };
}

export interface PipelineResult {
  status: "done" | "needs_review" | "failed";
  error: string | null;
  reply: string;
  transactionId?: string;
}

interface UserRow {
  timezone: string;
  default_currency: string;
}

const REASON_TEXT: Record<string, string> = {
  currency_missing: "I couldn't find the currency",
  currency_low_confidence: "I'm not sure about the currency",
  total_low_confidence: "I'm not sure about the total",
  date_missing: "I couldn't find the date",
  date_low_confidence: "I'm not sure about the date",
  date_out_of_range: "the date looks unusual",
  merchant_missing: "I couldn't find the merchant",
  merchant_low_confidence: "I'm not sure about the merchant",
  items_do_not_sum_to_subtotal: "the items don't add up to the subtotal",
  total_does_not_reconcile: "the total doesn't match the subtotal and tax",
  duplicate_image: "this exact photo was already sent",
  possible_duplicate: "it looks like an expense you already have",
};

const FAILURE_REPLY: Record<string, string> = {
  missing_total: "I couldn't read the total on that receipt. Please resend a clearer photo, or tell me the amount. If it's a document, reply \"save as\" and a name.",
  unreadable: "I couldn't read that receipt. Please resend a clearer photo, or tell me the amount. If it's a document, reply \"save as\" and a name.",
  unsupported_currency: "I don't support that currency yet. You can add the expense in the dashboard.",
  invalid_extraction: "I couldn't make sense of that receipt. Please resend a clearer photo. If it's a document, reply \"save as\" and a name.",
  ai_not_configured: "Receipt scanning isn't set up yet.",
  ai_limit: "You've reached today's receipt scan limit. You can add this expense in the dashboard.",
};

function summarize(merchant: string | null, totalMinor: number, currency: string, exponent: number, category: string | null, date: string): string {
  return `${merchant ?? "Expense"} · ${formatMinor(totalMinor, currency, exponent)} · ${category ?? "Uncategorized"} · ${date}`;
}

@Injectable()
export class ReceiptPipeline {
  private readonly log = new Logger(ReceiptPipeline.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly ai: AiExtractionService,
    private readonly usage: AiUsageService,
  ) {}

  async process(input: ReceiptInput): Promise<PipelineResult> {
    const { userId } = input;
    const replay = await this.existingResult(input);
    if (replay) return replay;

    const user = (await this.pool.query<UserRow>("SELECT timezone, default_currency FROM users WHERE id = $1", [userId])).rows[0]!;
    const today = todayInTimeZone(user.timezone);

    if (!(await this.usage.reserve(userId))) return this.fail(input, "ai_limit");

    const categories = (
      await withUserScope(this.pool, userId, (c) =>
        c.query<{ id: string; name: string }>("SELECT id, name FROM categories WHERE kind = 'expense' AND archived_at IS NULL"),
      )
    ).rows;

    let result: ReceiptExtractionResult;
    try {
      result = await this.ai.extractReceipt({
        image: input.media.bytes,
        mime: input.media.mime,
        caption: input.caption,
        categories: categories.map((c) => c.name),
        today,
        timezone: user.timezone,
        defaultCurrency: user.default_currency,
      });
    } catch (err) {
      if (err instanceof AiNotConfiguredError) return this.fail(input, "ai_not_configured");
      if (err instanceof ExtractionInvalidError) return this.fail(input, "invalid_extraction");
      throw err; // transient: the job is retried
    }

    await this.usage.addCost(userId, result.costMicros);
    const x = result.extraction;
    return withUserScope(this.pool, userId, async (c) => {
      const run = await c.query<{ id: string }>(
        `INSERT INTO extraction_runs
           (user_id, entity_type, entity_id, provider, model, prompt_version, schema_version, output_json, field_confidence, warnings, latency_ms, cost_micros)
         VALUES ($1, 'receipt', $2, $3, $4, $5, 'receipt-v1', $6, $7, $8, $9, $10) RETURNING id`,
        [userId, input.inboundMessageId, result.provider, result.model, result.promptVersion, JSON.stringify(x), JSON.stringify(x.confidence), JSON.stringify(x.warnings), result.latencyMs, result.costMicros],
      );

      const currency = x.currency ?? user.default_currency;
      const exponent = (await c.query<{ exponent: number }>("SELECT exponent FROM currencies WHERE code = $1", [currency])).rows[0]?.exponent ?? null;
      const occurredOn = x.transaction_date ?? today;

      const sameImageSeen = (await c.query("SELECT 1 FROM receipts WHERE sha256 = $1 AND inbound_message_id IS DISTINCT FROM $2 LIMIT 1", [input.media.sha256, input.inboundMessageId])).rowCount! > 0;
      const similar =
        x.total_minor && x.merchant
          ? (
              await c.query<{ id: string }>(
                `SELECT id FROM transactions
                  WHERE type = 'expense' AND deleted_at IS NULL AND currency = $1 AND amount_minor = $2
                    AND occurred_on = $3 AND lower(counterparty) = lower($4)
                    AND (source_message_id IS DISTINCT FROM $5) LIMIT 1`,
                [currency, x.total_minor, occurredOn, x.merchant, input.inboundMessageId],
              )
            ).rows[0]?.id ?? null
          : null;

      const decision = evaluateReceipt(x, { today, exponent, sameImageSeen, similarTransactionId: similar });
      if (decision.outcome === "failed") {
        await this.storeReceipt(c, input, null, "failed", decision.reasons[0]!);
        return this.failureResult(decision.reasons[0]!);
      }

      const category = this.pickCategory(x, categories);
      const created = await this.createExpense(c, input, x, decision, { currency, occurredOn, categoryId: category?.id ?? null, runId: run.rows[0]!.id });
      const summary = summarize(x.merchant, x.total_minor!, currency, exponent ?? 2, category?.name ?? null, occurredOn);

      if (decision.outcome === "auto") return { status: "done", error: null, reply: `Saved: ${summary}`, transactionId: created };
      const why = decision.reasons.map((r) => REASON_TEXT[r] ?? r).join("; ");
      return {
        status: "needs_review",
        error: decision.reasons.join(","),
        reply: `I saved this as pending: ${summary}. Please check it: ${why}. Reply "confirm" if it's right, or tell me what to fix ("the total is 3500").`,
        transactionId: created,
      };
    });
  }

  /**
   * A retried job (worker crash, redelivery) must not call the AI again or re-judge against records that
   * appeared since: it replays the outcome that was persisted for this message.
   */
  private async existingResult(input: ReceiptInput): Promise<PipelineResult | null> {
    const { rows } = await withUserScope(this.pool, input.userId, (c) =>
      c.query<{
        review_status: string;
        failure_reason: string | null;
        transaction_id: string | null;
        amount_minor: string | null;
        currency: string | null;
        counterparty: string | null;
        occurred_on: string | null;
        category: string | null;
        exponent: number | null;
        reasons: string[] | null;
      }>(
        `SELECT r.review_status, r.failure_reason, r.transaction_id, t.amount_minor, t.currency, t.counterparty,
                to_char(t.occurred_on, 'YYYY-MM-DD') AS occurred_on, cat.name AS category, cur.exponent,
                ARRAY(SELECT jsonb_array_elements_text(t.metadata->'review_reasons')) AS reasons
           FROM receipts r
           LEFT JOIN transactions t ON t.id = r.transaction_id
           LEFT JOIN categories cat ON cat.id = t.category_id
           LEFT JOIN currencies cur ON cur.code = t.currency
          WHERE r.inbound_message_id = $1`,
        [input.inboundMessageId],
      ),
    );
    const r = rows[0];
    if (!r) return null;
    if (r.review_status === "failed" || !r.transaction_id) return this.failureResult(r.failure_reason ?? "unknown");

    const summary = summarize(r.counterparty, Number(r.amount_minor), r.currency!, r.exponent ?? 2, r.category, r.occurred_on!);
    if (r.review_status === "auto_saved") return { status: "done", error: null, reply: `Saved: ${summary}`, transactionId: r.transaction_id };
    const reasons = r.reasons ?? [];
    return {
      status: "needs_review",
      error: reasons.join(","),
      reply: `I saved this as pending: ${summary}. Please check it: ${reasons.map((x) => REASON_TEXT[x] ?? x).join("; ")}. Reply "confirm" if it's right, or tell me what to fix ("the total is 3500").`,
      transactionId: r.transaction_id,
    };
  }

  private pickCategory(x: ReceiptExtraction, categories: { id: string; name: string }[]) {
    const wanted = x.category?.trim().toLowerCase();
    return (wanted && categories.find((c) => c.name.toLowerCase() === wanted)) || categories.find((c) => c.name.toLowerCase() === "other") || null;
  }

  /** Idempotent per message: the dedupe key makes a retried job return the expense it already created. */
  private async createExpense(
    c: PoolClient,
    input: ReceiptInput,
    x: ReceiptExtraction,
    decision: ReceiptDecision,
    ctx: { currency: string; occurredOn: string; categoryId: string | null; runId: string },
  ): Promise<string> {
    const dedupeKey = `msg:${input.inboundMessageId}`;
    const inserted = await c.query<{ id: string }>(
      `INSERT INTO transactions
         (user_id, type, status, amount_minor, currency, occurred_on, counterparty, category_id, payment_method,
          payment_status, source, source_message_id, dedupe_key, metadata)
       VALUES ($1, 'expense', $2, $3, $4, $5, $6, $7, $8, 'paid', 'whatsapp', $9, $10, $11)
       ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id`,
      [
        input.userId,
        decision.outcome === "auto" ? "posted" : "pending_review",
        x.total_minor,
        ctx.currency,
        ctx.occurredOn,
        x.merchant,
        ctx.categoryId,
        x.payment_method,
        input.inboundMessageId,
        dedupeKey,
        JSON.stringify({ review_reasons: decision.reasons, extraction_run_id: ctx.runId }),
      ],
    );
    if (!inserted.rows[0]) {
      return (await c.query<{ id: string }>("SELECT id FROM transactions WHERE dedupe_key = $1", [dedupeKey])).rows[0]!.id;
    }
    const id = inserted.rows[0].id;

    for (const item of x.items) {
      const total = item.total_minor ?? (item.unit_price_minor != null ? Math.round(item.unit_price_minor * item.quantity) : 0);
      await c.query(
        "INSERT INTO transaction_items (user_id, transaction_id, description, quantity, unit_price_minor, total_minor) VALUES ($1, $2, $3, $4, $5, $6)",
        [input.userId, id, item.name, item.quantity, item.unit_price_minor, total],
      );
    }
    await this.storeReceipt(c, input, id, decision.outcome === "auto" ? "auto_saved" : "needs_review", null);
    await c.query(
      `INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id, metadata)
       VALUES ($1, 'system', 'expense.created_from_receipt', 'transaction', $2, $3)`,
      [input.userId, id, JSON.stringify({ outcome: decision.outcome, reasons: decision.reasons })],
    );
    return id;
  }

  private async storeReceipt(c: PoolClient, input: ReceiptInput, transactionId: string | null, reviewStatus: string, failureReason: string | null) {
    await c.query(
      `INSERT INTO receipts (user_id, transaction_id, storage_key, sha256, mime_type, size_bytes, review_status, inbound_message_id, failure_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (inbound_message_id) DO NOTHING`,
      [input.userId, transactionId, input.media.key, input.media.sha256, input.media.mime, input.media.size, reviewStatus, input.inboundMessageId, failureReason],
    );
  }

  private async fail(input: ReceiptInput, reason: string): Promise<PipelineResult> {
    await withUserScope(this.pool, input.userId, (c) => this.storeReceipt(c, input, null, "failed", reason));
    return this.failureResult(reason);
  }

  private failureResult(reason: string): PipelineResult {
    this.log.warn(`receipt failed: ${reason}`);
    return { status: "failed", error: reason, reply: FAILURE_REPLY[reason] ?? "I couldn't process that receipt." };
  }
}
