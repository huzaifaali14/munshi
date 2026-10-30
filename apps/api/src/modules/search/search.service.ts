import { Inject, Injectable } from "@nestjs/common";
import { CURRENCY_EXPONENTS, formatMinor, type SearchRequest, type SearchResult } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const like = (q: string) => `%${q.replace(/[%_\\]/g, "\\$&")}%`;

/**
 * Read-only search over the caller's own records. Each source is a fixed, parameterized query, and results
 * only carry what a result list needs; nothing here is built from model output.
 */
@Injectable()
export class SearchService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async search(userId: string, req: SearchRequest): Promise<SearchResult[]> {
    const types = new Set(req.types ?? ["notes", "tasks", "expenses", "income", "documents"]);
    return withUserScope(this.pool, userId, async (c) => {
      const out: SearchResult[] = [];

      if (types.has("notes")) {
        const { rows } = await c.query<{ id: string; title: string | null; content: string; updated_at: Date }>(
          `SELECT id, title, content, updated_at FROM notes
            WHERE user_id = $1 AND deleted_at IS NULL AND archived_at IS NULL AND search @@ websearch_to_tsquery('english', $2)
            ORDER BY ts_rank(search, websearch_to_tsquery('english', $2)) DESC LIMIT $3`,
          [userId, req.q, req.limit],
        );
        out.push(...rows.map((r): SearchResult => ({ type: "note", id: r.id, title: r.title ?? clip(r.content, 60), snippet: clip(r.content, 140), date: r.updated_at.toISOString() })));
      }

      if (types.has("tasks")) {
        const { rows } = await c.query<{ id: string; title: string; description: string | null; due_at: Date | null }>(
          `SELECT id, title, description, due_at FROM tasks
            WHERE user_id = $1 AND deleted_at IS NULL AND (title ILIKE $2 OR description ILIKE $2)
            ORDER BY (status = 'open') DESC, created_at DESC LIMIT $3`,
          [userId, like(req.q), req.limit],
        );
        out.push(...rows.map((r): SearchResult => ({ type: "task", id: r.id, title: r.title, snippet: r.description ? clip(r.description, 140) : null, date: r.due_at?.toISOString() ?? null })));
      }

      if (types.has("documents")) {
        const { rows } = await c.query<{ id: string; title: string | null; filename: string | null; document_type: string | null; created_at: Date }>(
          `SELECT id, title, filename, document_type, created_at FROM documents
            WHERE user_id = $1 AND deleted_at IS NULL AND status = 'ready' AND search @@ websearch_to_tsquery('english', $2)
            ORDER BY ts_rank(search, websearch_to_tsquery('english', $2)) DESC LIMIT $3`,
          [userId, req.q, req.limit],
        );
        out.push(...rows.map((r): SearchResult => ({ type: "document", id: r.id, title: r.title ?? r.filename ?? "Untitled", snippet: r.document_type, date: r.created_at.toISOString() })));
      }

      for (const [key, type] of [["expenses", "expense"], ["income", "income"]] as const) {
        if (!types.has(key)) continue;
        const { rows } = await c.query<{ id: string; counterparty: string | null; amount_minor: string; currency: string; occurred_on: string }>(
          `SELECT id, counterparty, amount_minor, currency, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on FROM transactions
            WHERE user_id = $1 AND deleted_at IS NULL AND type = $2 AND counterparty ILIKE $3
            ORDER BY occurred_on DESC LIMIT $4`,
          [userId, type, like(req.q), req.limit],
        );
        out.push(
          ...rows.map((r): SearchResult => ({
            type,
            id: r.id,
            title: r.counterparty ?? (type === "expense" ? "Expense" : "Income"),
            snippet: formatMinor(Number(r.amount_minor), r.currency, CURRENCY_EXPONENTS[r.currency] ?? 2),
            date: r.occurred_on,
          })),
        );
      }
      return out;
    });
  }
}
