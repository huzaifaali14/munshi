import { Inject, Injectable } from "@nestjs/common";
import { CURRENCY_EXPONENTS, formatMoney, parseAmountWithSuffix, type IntentAction } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { z } from "zod";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { PERIODS, resolvePeriod } from "../../common/period";
import { addDaysIso } from "../../common/time";
import type { ToolSpec } from "../ai/agent-chat";
import { currencyOf } from "../ai/rule-router";
import { AnalyticsService } from "../finance/analytics.service";
import { SearchService } from "../search/search.service";

export interface ToolContext {
  userId: string;
  timezone: string;
  today: string;
  defaultCurrency: string;
}

export interface ReadResult {
  content: string;
  /** The result holds text the user (or a receipt or document) stored earlier. */
  untrusted: boolean;
}

export type WriteProposal = { action: IntentAction } | { error: string };

const MAX_ROWS = 25;
const DEFAULT_ROWS = 10;
const CLIP = 300;

const clip = (text: string, max = CLIP) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dates are YYYY-MM-DD");
const limitArg = z.number().int().min(1).max(MAX_ROWS).default(DEFAULT_ROWS);
const rangeArgs = {
  period: z.enum(PERIODS).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
};

const RANGE_PROPS = {
  period: { type: "string", enum: [...PERIODS], description: "A calendar period in the user's time zone. Weeks start on Monday." },
  from: { type: "string", description: "Start date YYYY-MM-DD, only for exact dates the user gave. Overrides period." },
  to: { type: "string", description: "End date YYYY-MM-DD, inclusive. If only one of from/to is given, the range is that single day." },
};
const LIMIT_PROP = { type: "integer", minimum: 1, maximum: MAX_ROWS, description: `Rows to return (default ${DEFAULT_ROWS}).` };

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

/** Tools the model may call. Read tools run immediately; write tools are only proposals the server validates and runs afterwards. */
export const READ_TOOLS: ToolSpec[] = [
  {
    name: "list_notes",
    description: "List the user's saved notes, newest first. Use for \"what notes did I add today\", \"show my notes about X\". The period/from/to filter is when the note was created.",
    parameters: obj({ ...RANGE_PROPS, query: { type: "string", description: "Words to search in the note text." }, limit: LIMIT_PROP }),
  },
  {
    name: "list_tasks",
    description: "List the user's tasks. date_field says whether the period filters the due date or the creation date.",
    parameters: obj({ status: { type: "string", enum: ["open", "done", "all"], description: "Default open." }, date_field: { type: "string", enum: ["due", "created"], description: "Default due." }, ...RANGE_PROPS, query: { type: "string" }, limit: LIMIT_PROP }),
  },
  {
    name: "list_reminders",
    description: "List the user's reminders by when they fire. Default: active (upcoming) reminders.",
    parameters: obj({ status: { type: "string", enum: ["active", "completed", "cancelled", "all"] }, ...RANGE_PROPS, limit: LIMIT_PROP }),
  },
  {
    name: "list_transactions",
    description: "List individual expenses and/or income records. For totals, rankings and averages use spending_analytics instead.",
    parameters: obj({
      type: { type: "string", enum: ["expense", "income", "all"], description: "Default expense." },
      ...RANGE_PROPS,
      merchant: { type: "string", description: "Merchant or payer name contains this." },
      category: { type: "string" },
      status: { type: "string", enum: ["posted", "pending_review", "all"], description: "Default posted. pending_review means awaiting the user's confirmation." },
      order: { type: "string", enum: ["newest", "largest"] },
      limit: LIMIT_PROP,
    }),
  },
  {
    name: "list_documents",
    description: "List documents in the user's vault (PDFs, photos). Does not return file contents.",
    parameters: obj({ query: { type: "string" }, document_type: { type: "string" }, expiring_within_days: { type: "integer", minimum: 0, maximum: 3650 }, limit: LIMIT_PROP }),
  },
  {
    name: "search_everything",
    description: "Full-text search across notes, tasks, expenses, income and documents.",
    parameters: obj({ query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 20 } }, ["query"]),
  },
  {
    name: "spending_analytics",
    description:
      "Computed answers about spending and income, always exact. Operations: summary (income/spent/net), category_totals, top_transactions (largest single records), top_merchants, top_items (receipt line items), stats (count/total/average/largest/smallest), report (full period report). " +
      "params (all optional): period, from, to, type (expense|income), category, merchant, convert_to (ISO currency, also shows totals in it), limit (1-10), rank (total|count). \"Biggest/largest I spent\" = top_transactions with limit 1. \"How much on <category or merchant>\" = stats with category or merchant.",
    parameters: obj({ operation: { type: "string", enum: ["summary", "category_totals", "top_transactions", "top_merchants", "top_items", "stats", "report"] }, params: { type: "object" } }, ["operation"]),
  },
  {
    name: "convert_currency",
    description: "Convert an amount between currencies at current exchange rates. Never convert or guess a rate yourself.",
    parameters: obj({ amount: { type: "string", description: "The number exactly as the user wrote it, e.g. \"45,256\" or \"2.5k\"." }, from: { type: "string", description: "ISO code, e.g. USD." }, to: { type: "string", description: "ISO code, e.g. PKR." } }, ["amount", "from", "to"]),
  },
];

export const WRITE_TOOLS: ToolSpec[] = [
  {
    name: "create_expense",
    description: "Record an expense the user says they spent. Only when the user's own message says so.",
    parameters: obj(
      {
        merchant: { type: "string" },
        amount: { type: "string", description: "The number exactly as the user wrote it (\"45,256\", \"2.5k\", \"1200\"). Never convert, round or compute it." },
        currency: { type: "string", description: "ISO code. Omit to use the user's default currency." },
        date: { type: "string", description: "YYYY-MM-DD, only if the user named a past date; otherwise omit for today." },
        category: { type: "string" },
        payment_method: { type: "string" },
      },
      ["merchant", "amount"],
    ),
  },
  {
    name: "create_income",
    description: "Record money the user received.",
    parameters: obj({ source: { type: "string" }, amount: { type: "string", description: "Exactly as written by the user." }, currency: { type: "string" }, date: { type: "string" } }, ["source", "amount"]),
  },
  {
    name: "create_note",
    description: "Save a note.",
    parameters: obj({ content: { type: "string" }, title: { type: "string" }, tags: { type: "array", items: { type: "string" } } }, ["content"]),
  },
  {
    name: "create_task",
    description: "Add a to-do. `due` is the user's own words (\"friday\", \"tomorrow 5pm\"); the server works out the date.",
    parameters: obj({ title: { type: "string" }, due: { type: "string" } }, ["title"]),
  },
  {
    name: "create_reminder",
    description: "Set a reminder. `when` is the user's own words (\"tomorrow 5pm\"); never compute dates yourself. `repeat` is an RRULE like FREQ=WEEKLY for recurring ones.",
    parameters: obj({ title: { type: "string" }, when: { type: "string" }, repeat: { type: "string" } }, ["title", "when"]),
  },
];

export const TOOL_SPECS: ToolSpec[] = [...READ_TOOLS, ...WRITE_TOOLS];
const WRITE_NAMES = new Set(WRITE_TOOLS.map((t) => t.name));
export const isWriteTool = (name: string) => WRITE_NAMES.has(name);

/** Resolves period/from/to to an inclusive local date range, or null when none was given. */
function rangeOf(args: { period?: (typeof PERIODS)[number]; from?: string; to?: string }, today: string): { from: string; to: string } | null {
  if (args.from || args.to) {
    const from = args.from ?? args.to!;
    const to = args.to ?? from;
    if (from > to) throw new ToolArgError("from must not be after to");
    return { from, to };
  }
  if (args.period && args.period !== "all_time") {
    const r = resolvePeriod(args.period, today);
    return { from: r.from, to: r.to };
  }
  return null;
}

class ToolArgError extends Error {}

@Injectable()
export class AgentToolsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly analytics: AnalyticsService,
    private readonly search: SearchService,
  ) {}

  async executeRead(ctx: ToolContext, name: string, rawArgs: unknown): Promise<ReadResult> {
    try {
      switch (name) {
        case "list_notes":
          return this.listNotes(ctx, rawArgs);
        case "list_tasks":
          return this.listTasks(ctx, rawArgs);
        case "list_reminders":
          return this.listReminders(ctx, rawArgs);
        case "list_transactions":
          return this.listTransactions(ctx, rawArgs);
        case "list_documents":
          return this.listDocuments(ctx, rawArgs);
        case "search_everything":
          return this.searchEverything(ctx, rawArgs);
        case "spending_analytics": {
          const a = z.object({ operation: z.string(), params: z.record(z.unknown()).default({}) }).parse(rawArgs);
          return { content: await this.analytics.answer(ctx.userId, a.operation, a.params), untrusted: true };
        }
        case "convert_currency": {
          const a = z.object({ amount: z.union([z.string(), z.number()]).transform(String), from: z.string(), to: z.string() }).parse(rawArgs);
          const from = currencyOf(a.from, ctx.defaultCurrency);
          const to = currencyOf(a.to, ctx.defaultCurrency);
          return { content: await this.analytics.answer(ctx.userId, "convert", { amount: a.amount, from, to }), untrusted: false };
        }
        default:
          return { content: JSON.stringify({ error: `unknown tool ${name}` }), untrusted: false };
      }
    } catch (err) {
      if (err instanceof z.ZodError) return { content: JSON.stringify({ error: `invalid arguments: ${err.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` }), untrusted: false };
      if (err instanceof ToolArgError) return { content: JSON.stringify({ error: err.message }), untrusted: false };
      throw err;
    }
  }

  /** Turns a write call into an action the orchestrator validates and executes. Nothing is saved here. */
  toAction(ctx: ToolContext, name: string, rawArgs: unknown): WriteProposal {
    try {
      switch (name) {
        case "create_expense": {
          const a = z.object({ merchant: z.string().min(1), amount: z.union([z.string(), z.number()]).transform(String), currency: z.string().optional(), date: isoDate.optional(), category: z.string().optional(), payment_method: z.string().optional() }).parse(rawArgs);
          const money = this.money(a.amount, a.currency, ctx);
          if ("error" in money) return money;
          return { action: { type: "expense.create", payload: { merchant: a.merchant, transaction_date: a.date ?? null, amount_minor: money.minor, currency: money.currency, category: a.category ?? null, payment_method: a.payment_method ?? null } } };
        }
        case "create_income": {
          const a = z.object({ source: z.string().min(1), amount: z.union([z.string(), z.number()]).transform(String), currency: z.string().optional(), date: isoDate.optional() }).parse(rawArgs);
          const money = this.money(a.amount, a.currency, ctx);
          if ("error" in money) return money;
          return { action: { type: "income.create", payload: { source: a.source, amount_minor: money.minor, currency: money.currency, received_on: a.date ?? null } } };
        }
        case "create_note": {
          const a = z.object({ content: z.string().min(1), title: z.string().optional(), tags: z.array(z.string()).optional() }).parse(rawArgs);
          return { action: { type: "note.create", payload: { content: a.content, title: a.title ?? null, tags: a.tags } } };
        }
        case "create_task": {
          const a = z.object({ title: z.string().min(1), due: z.string().optional() }).parse(rawArgs);
          return { action: { type: "task.create", payload: { title: a.title, due_expression: a.due ?? null } } };
        }
        case "create_reminder": {
          const a = z.object({ title: z.string().min(1), when: z.string().min(1), repeat: z.string().optional() }).parse(rawArgs);
          return { action: { type: "reminder.create", payload: { title: a.title, date_expression: a.when, recurrence_rule: a.repeat ?? null } } };
        }
        default:
          return { error: `unknown tool ${name}` };
      }
    } catch (err) {
      if (err instanceof z.ZodError) return { error: `invalid arguments: ${err.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` };
      throw err;
    }
  }

  private money(amount: string, currencyWord: string | undefined, ctx: ToolContext): { minor: number; currency: string } | { error: string } {
    const currency = currencyOf(currencyWord, ctx.defaultCurrency);
    if (!(currency in CURRENCY_EXPONENTS)) return { error: `unknown currency ${currency}` };
    const parsed = parseAmountWithSuffix(amount, CURRENCY_EXPONENTS[currency]!);
    if (!parsed || parsed.ambiguous || parsed.minor <= 0) return { error: `the amount "${amount}" is ambiguous or unreadable; ask the user to write it again` };
    return { minor: parsed.minor, currency };
  }

  // ---------- reads: fixed parameterised SQL, always scoped to the user ----------

  private local(ctx: ToolContext, at: Date | string | null): string | null {
    if (!at) return null;
    return new Intl.DateTimeFormat("sv-SE", { timeZone: ctx.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
  }

  private pack(rows: unknown[], limit: number): ReadResult {
    return { content: JSON.stringify({ count: rows.length, may_have_more: rows.length === limit, items: rows }), untrusted: true };
  }

  private async listNotes(ctx: ToolContext, raw: unknown): Promise<ReadResult> {
    const a = z.object({ ...rangeArgs, query: z.string().trim().min(1).optional(), limit: limitArg }).parse(raw);
    const range = rangeOf(a, ctx.today);
    const rows = await withUserScope(this.pool, ctx.userId, async (c) =>
      (
        await c.query<{ id: string; title: string | null; content: string; tags: string[]; created_at: Date }>(
          `SELECT id, title, content, tags, created_at FROM notes
            WHERE user_id = $1 AND deleted_at IS NULL AND archived_at IS NULL
              AND ($2::date IS NULL OR created_at >= $2::date::timestamp AT TIME ZONE $4)
              AND ($3::date IS NULL OR created_at <  ($3::date + 1)::timestamp AT TIME ZONE $4)
              AND ($5::text IS NULL OR search @@ websearch_to_tsquery('english', $5))
            ORDER BY created_at DESC LIMIT $6`,
          [ctx.userId, range?.from ?? null, range?.to ?? null, ctx.timezone, a.query ?? null, a.limit],
        )
      ).rows,
    );
    return this.pack(rows.map((r) => ({ title: r.title, content: clip(r.content), tags: r.tags, created: this.local(ctx, r.created_at) })), a.limit);
  }

  private async listTasks(ctx: ToolContext, raw: unknown): Promise<ReadResult> {
    const a = z.object({ status: z.enum(["open", "done", "all"]).default("open"), date_field: z.enum(["due", "created"]).default("due"), ...rangeArgs, query: z.string().trim().min(1).optional(), limit: limitArg }).parse(raw);
    const range = rangeOf(a, ctx.today);
    const column = a.date_field === "due" ? "due_at" : "created_at";
    const rows = await withUserScope(this.pool, ctx.userId, async (c) =>
      (
        await c.query<{ title: string; status: string; due_at: Date | null; created_at: Date }>(
          `SELECT title, status, due_at, created_at FROM tasks
            WHERE user_id = $1 AND deleted_at IS NULL AND ($5 = 'all' OR status = $5)
              AND ($2::date IS NULL OR ${column} >= $2::date::timestamp AT TIME ZONE $4)
              AND ($3::date IS NULL OR ${column} <  ($3::date + 1)::timestamp AT TIME ZONE $4)
              AND ($6::text IS NULL OR title ILIKE '%' || $6 || '%')
            ORDER BY ${column} ${a.date_field === "due" ? "ASC NULLS LAST" : "DESC"} LIMIT $7`,
          [ctx.userId, range?.from ?? null, range?.to ?? null, ctx.timezone, a.status, a.query ?? null, a.limit],
        )
      ).rows,
    );
    return this.pack(rows.map((r) => ({ title: clip(r.title), status: r.status, due: this.local(ctx, r.due_at), created: this.local(ctx, r.created_at) })), a.limit);
  }

  private async listReminders(ctx: ToolContext, raw: unknown): Promise<ReadResult> {
    const a = z.object({ status: z.enum(["active", "completed", "cancelled", "all"]).default("active"), ...rangeArgs, limit: limitArg }).parse(raw);
    const range = rangeOf(a, ctx.today);
    const rows = await withUserScope(this.pool, ctx.userId, async (c) =>
      (
        await c.query<{ title: string; status: string; fires_at: Date; recurrence_rule: string | null }>(
          `SELECT title, status, COALESCE(next_fire_at, scheduled_at) AS fires_at, recurrence_rule FROM reminders
            WHERE user_id = $1 AND ($5 = 'all' OR status = $5)
              AND ($2::date IS NULL OR COALESCE(next_fire_at, scheduled_at) >= $2::date::timestamp AT TIME ZONE $4)
              AND ($3::date IS NULL OR COALESCE(next_fire_at, scheduled_at) <  ($3::date + 1)::timestamp AT TIME ZONE $4)
            ORDER BY COALESCE(next_fire_at, scheduled_at) ASC LIMIT $6`,
          [ctx.userId, range?.from ?? null, range?.to ?? null, ctx.timezone, a.status, a.limit],
        )
      ).rows,
    );
    return this.pack(rows.map((r) => ({ title: clip(r.title), status: r.status, when: this.local(ctx, r.fires_at), repeats: r.recurrence_rule })), a.limit);
  }

  private async listTransactions(ctx: ToolContext, raw: unknown): Promise<ReadResult> {
    const a = z
      .object({ type: z.enum(["expense", "income", "all"]).default("expense"), ...rangeArgs, merchant: z.string().trim().min(1).optional(), category: z.string().trim().min(1).optional(), status: z.enum(["posted", "pending_review", "all"]).default("posted"), order: z.enum(["newest", "largest"]).default("newest"), limit: limitArg })
      .parse(raw);
    const range = rangeOf(a, ctx.today);
    const rows = await withUserScope(this.pool, ctx.userId, async (c) =>
      (
        await c.query<{ type: string; counterparty: string | null; amount_minor: string; currency: string; occurred_on: string; category: string | null; status: string }>(
          `SELECT t.type, t.counterparty, t.amount_minor, t.currency, to_char(t.occurred_on, 'YYYY-MM-DD') AS occurred_on, k.name AS category, t.status
             FROM transactions t LEFT JOIN categories k ON k.id = t.category_id
            WHERE t.user_id = $1 AND t.deleted_at IS NULL AND t.status <> 'void' AND t.type <> 'refund'
              AND ($2 = 'all' OR t.type = $2) AND ($3 = 'all' OR t.status = $3)
              AND ($4::date IS NULL OR t.occurred_on >= $4::date) AND ($5::date IS NULL OR t.occurred_on <= $5::date)
              AND ($6::text IS NULL OR t.counterparty ILIKE '%' || $6 || '%')
              AND ($7::text IS NULL OR k.name ILIKE $7)
            ORDER BY ${a.order === "largest" ? "t.amount_minor DESC, t.occurred_on DESC" : "t.occurred_on DESC, t.created_at DESC"} LIMIT $8`,
          [ctx.userId, a.type, a.status, range?.from ?? null, range?.to ?? null, a.merchant ?? null, a.category ?? null, a.limit],
        )
      ).rows,
    );
    return this.pack(
      rows.map((r) => ({ type: r.type, merchant: r.counterparty ? clip(r.counterparty, 80) : null, amount: formatMoney(Number(r.amount_minor), r.currency), date: r.occurred_on, category: r.category, status: r.status })),
      a.limit,
    );
  }

  private async listDocuments(ctx: ToolContext, raw: unknown): Promise<ReadResult> {
    const a = z.object({ query: z.string().trim().min(1).optional(), document_type: z.string().trim().min(1).optional(), expiring_within_days: z.number().int().min(0).max(3650).optional(), limit: limitArg }).parse(raw);
    const until = a.expiring_within_days === undefined ? null : addDaysIso(ctx.today, a.expiring_within_days);
    const rows = await withUserScope(this.pool, ctx.userId, async (c) =>
      (
        await c.query<{ title: string | null; filename: string | null; document_type: string | null; expiry_date: string | null; status: string; created_at: Date }>(
          `SELECT title, filename, document_type, to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date, status, created_at FROM documents
            WHERE user_id = $1 AND deleted_at IS NULL
              AND ($2::text IS NULL OR search @@ websearch_to_tsquery('english', $2))
              AND ($3::text IS NULL OR document_type ILIKE $3)
              AND ($4::date IS NULL OR (expiry_date IS NOT NULL AND expiry_date <= $4::date))
            ORDER BY ${until ? "expiry_date ASC" : "created_at DESC"} LIMIT $5`,
          [ctx.userId, a.query ?? null, a.document_type ?? null, until, a.limit],
        )
      ).rows,
    );
    return this.pack(rows.map((r) => ({ title: clip(r.title ?? r.filename ?? "Untitled", 100), type: r.document_type, expires: r.expiry_date, status: r.status, added: this.local(ctx, r.created_at) })), a.limit);
  }

  private async searchEverything(ctx: ToolContext, raw: unknown): Promise<ReadResult> {
    const a = z.object({ query: z.string().trim().min(2).max(200), limit: z.number().int().min(1).max(20).default(5) }).parse(raw);
    const found = await this.search.search(ctx.userId, { q: a.query, limit: a.limit });
    return { content: JSON.stringify({ count: found.length, items: found.map((r) => ({ type: r.type, title: clip(r.title, 100), snippet: r.snippet ? clip(r.snippet, 160) : null, date: r.date })) }), untrusted: true };
  }
}
