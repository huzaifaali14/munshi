import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { todayInTimeZone } from "../../common/time";
import { AiUsageService } from "../ai/ai-usage.service";
import { AiDocumentService, AiNotConfiguredError, ExtractionInvalidError } from "../ai/ai.module";
import { StorageService } from "../../common/storage/storage.module";
import { DocumentExpiryService } from "./document-expiry.service";

const TICK_MS = 20_000;
const MAX_ATTEMPTS = 3;
/** A claimed document is retried after this long if the worker died mid-analysis. */
const LEASE_MS = 5 * 60_000;
/** A date the model read with less confidence than this is left for the user to enter. */
const MIN_EXPIRY_CONFIDENCE = 0.7;
const RETRY_BACKOFF_MS = 2 * 60_000;
const LIMIT_BACKOFF_MS = 60 * 60_000;

interface Claimed {
  id: string;
  user_id: string;
  storage_key: string;
  filename: string | null;
  mime_type: string;
  analysis_attempts: number;
}

/**
 * Reads uploaded documents in the background: OCR text for search, a type, a title and an expiry date.
 * Postgres is the queue (claim with SKIP LOCKED plus a lease), so several instances are safe and a crash only delays a document.
 * Extracted text is stored and searched, never fed back into any prompt. User edits always win over model output.
 */
@Injectable()
export class DocumentAnalysisService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(DocumentAnalysisService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly ai: AiDocumentService,
    private readonly usage: AiUsageService,
    private readonly storage: StorageService,
    private readonly expiry: DocumentExpiryService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(max = 5): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let done = 0;
    try {
      while (done < max) {
        const doc = await this.claim();
        if (!doc) break;
        await this.analyze(doc).catch((err: Error) => this.log.error(`document ${doc.id} analysis failed: ${err.message}`));
        done++;
      }
    } finally {
      this.running = false;
    }
    return done;
  }

  private async claim(): Promise<Claimed | undefined> {
    return (
      await this.pool.query<Claimed>(
        `UPDATE documents SET analysis_attempts = analysis_attempts + 1, analysis_after = now() + $1 * interval '1 millisecond'
          WHERE id = (SELECT id FROM documents WHERE analysis_status = 'pending' AND deleted_at IS NULL AND analysis_after <= now()
                       ORDER BY analysis_after LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING id, user_id, storage_key, filename, mime_type, analysis_attempts`,
        [LEASE_MS],
      )
    ).rows[0];
  }

  private async finish(doc: Claimed, status: "failed" | "skipped", reason: string) {
    await this.pool.query("UPDATE documents SET analysis_status = $2, metadata = metadata || jsonb_build_object('analysis_error', $3::text) WHERE id = $1", [doc.id, status, reason]);
  }

  private async retryLater(doc: Claimed, ms: number, countAttempt: boolean) {
    await this.pool.query("UPDATE documents SET analysis_after = now() + $2 * interval '1 millisecond', analysis_attempts = analysis_attempts - $3 WHERE id = $1", [doc.id, ms, countAttempt ? 0 : 1]);
  }

  private async analyze(doc: Claimed): Promise<void> {
    if (doc.analysis_attempts > MAX_ATTEMPTS) return this.finish(doc, "failed", "too_many_attempts");
    if (!(await this.usage.allowed(doc.user_id))) return this.retryLater(doc, LIMIT_BACKOFF_MS, false);
    await this.usage.reserve(doc.user_id);

    const user = (await this.pool.query<{ timezone: string }>("SELECT timezone FROM users WHERE id = $1", [doc.user_id])).rows[0]!;
    let result;
    try {
      result = await this.ai.analyzeDocument({ bytes: await this.storage.get(doc.storage_key), mime: doc.mime_type, filename: doc.filename, today: todayInTimeZone(user.timezone) });
    } catch (err) {
      if (err instanceof AiNotConfiguredError) return this.finish(doc, "skipped", "ai_not_configured");
      if (err instanceof ExtractionInvalidError) return this.finish(doc, "failed", "invalid_output");
      return this.retryLater(doc, RETRY_BACKOFF_MS * doc.analysis_attempts, true); // transient
    }

    await this.usage.addCost(doc.user_id, result.costMicros);
    const a = result.analysis;
    const expiry = a.expiry_date && a.expiry_confidence >= MIN_EXPIRY_CONFIDENCE && !Number.isNaN(Date.parse(a.expiry_date)) ? a.expiry_date : null;

    const row = await withUserScope(this.pool, doc.user_id, async (c) => {
      await c.query(
        `INSERT INTO extraction_runs (user_id, entity_type, entity_id, provider, model, prompt_version, schema_version, output_json, latency_ms, cost_micros)
         VALUES ($1, 'document', $2, $3, $4, $5, 'document-v1', $6, $7, $8)`,
        [doc.user_id, doc.id, result.provider, result.model, result.promptVersion, JSON.stringify({ ...a, extracted_text: a.extracted_text ? `[${a.extracted_text.length} chars]` : null }), result.latencyMs, result.costMicros],
      );
      // Only fill what the user has not set: a typed title, type or date is never replaced.
      return (
        await c.query<{ title: string | null; expiry_date: string | null }>(
          `UPDATE documents SET
              extracted_text = $3,
              document_type = COALESCE(document_type, $4),
              title = CASE WHEN title IS NOT DISTINCT FROM filename AND $5::text IS NOT NULL THEN $5 ELSE title END,
              expiry_date = COALESCE(expiry_date, $6::date),
              metadata = CASE WHEN expiry_date IS NULL AND $6::date IS NOT NULL THEN metadata || '{"expiry_source":"ai"}' ELSE metadata END,
              analysis_status = 'done'
            WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
        RETURNING title, to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date`,
          [doc.id, doc.user_id, a.extracted_text, a.document_type, a.title, expiry],
        )
      ).rows[0];
    });
    if (row?.expiry_date) await this.expiry.sync(doc.user_id, doc.id, row.title ?? doc.filename ?? "Document", row.expiry_date);
  }
}
