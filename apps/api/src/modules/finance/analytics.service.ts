import { Inject, Injectable } from "@nestjs/common";
import { analyticsParamsSchema, CURRENCY_EXPONENTS, convertParamsSchema, formatMoney, parseAmountWithSuffix, type AnalyticsParams } from "@munshi/contracts";
import type { Pool, PoolClient } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { closestNames } from "../../common/closest-name";
import { previousRange, resolvePeriod, type DateRange } from "../../common/period";
import { todayInTimeZone } from "../../common/time";
import { convertMinor, crossRate, FxService, type RateTable } from "./fx.service";
import { ReportsService } from "./reports.service";

const clip = (v: string, n: number) => (v.length > n ? `${v.slice(0, n - 1)}…` : v);

interface Filter {
  userId: string;
  type: "expense" | "income";
  range: DateRange;
  category?: string;
  merchant?: string;
  /** The saved names `merchant` stands for; every one of them is counted. */
  names?: string[];
}

/** Heads the records left out of the figures because the user hasn't confirmed them. */
export const AWAITING_REVIEW = "Not counted, waiting for you to confirm:";

/** Saved shop or payer names that fit the user's words. `sure` is false when the spelling had to be guessed. */
export async function merchantNames(c: PoolClient, userId: string, type: "expense" | "income" | "all", wanted: string): Promise<{ names: string[]; sure: boolean }> {
  const rows = await c.query<{ name: string }>(
    "SELECT DISTINCT counterparty AS name FROM transactions WHERE user_id = $1 AND ($2 = 'all' OR type = $2) AND deleted_at IS NULL AND status <> 'void' AND counterparty IS NOT NULL",
    [userId, type],
  );
  return closestNames(wanted, rows.rows.map((r) => r.name));
}

/**
 * Read-only answers to spending questions. Every query is fixed SQL with bound parameters; the model (or
 * rule router) only picks an operation and values, which are validated first. Posted records only, and one
 * currency is never added to another: every figure is grouped per currency.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly reports: ReportsService,
    private readonly fx: FxService,
  ) {}

  /** Returns the reply text for an analytics operation. Never throws for bad parameters. */
  async answer(userId: string, operation: string, rawParams: Record<string, unknown>): Promise<string> {
    if (operation === "convert") return this.convert(rawParams);
    const parsed = analyticsParamsSchema.safeParse(rawParams);
    if (!parsed.success) return "I couldn't understand the period or filter in that question. Try: \"biggest expense last month\".";
    const p = parsed.data;

    const tz = (await this.pool.query<{ timezone: string }>("SELECT timezone FROM users WHERE id = $1", [userId])).rows[0]!.timezone;
    const range = this.rangeFor(p, todayInTimeZone(tz));
    if (!range) return "That date range doesn't look right (the start must not be after the end).";
    const filter: Filter = { userId, type: p.type, range, category: p.category, merchant: p.merchant };

    return withUserScope(this.pool, userId, async (c) => {
      if (!p.merchant || !["top_transactions", "top_merchants", "top_items", "stats"].includes(operation)) return this.compute(c, operation, p, filter);
      const match = await merchantNames(c, userId, p.type, p.merchant);
      if (match.names.length === 0) return `Nothing is saved under a name like "${clip(p.merchant, 60)}", on any date.`;
      filter.names = match.names;
      const shown = match.names.slice(0, 5).map((n) => `"${clip(n, 60)}"`).join(", ");
      const parts = [await this.compute(c, operation, p, filter)];
      if (!match.sure) parts.unshift(`No saved name is exactly "${clip(p.merchant, 60)}". Closest: ${shown}.`);
      const elsewhere = await this.leftOut(c, filter);
      if (elsewhere) parts.push(elsewhere);
      return parts.join("\n");
    });
  }

  private async compute(c: PoolClient, operation: string, p: AnalyticsParams, filter: Filter): Promise<string> {
      const { userId, range } = filter;
      switch (operation) {
        case "top_transactions":
          return this.topTransactions(c, filter, p.limit);
        case "top_merchants":
          return this.topMerchants(c, filter, p.limit, p.rank);
        case "top_items":
          return this.topItems(c, filter, p.limit, p.rank);
        case "stats":
          return this.stats(c, filter, p.convert_to);
        case "summary":
          return this.summary(userId, range, p.convert_to);
        case "category_totals":
          return this.categories(userId, range, p.limit);
        case "report":
          return this.report(c, userId, range, p.convert_to);
        default:
          return "I can't answer that yet.";
      }
  }

  /** Records of the same shop the figures don't include: ones awaiting review, and ones on other dates if these dates have none. */
  private async leftOut(c: PoolClient, f: Filter): Promise<string | null> {
    const rows = (
      await c.query<{ counterparty: string; amount_minor: string; currency: string; day: string; status: string; inside: boolean }>(
        `SELECT t.counterparty, t.amount_minor, t.currency, to_char(t.occurred_on, 'YYYY-MM-DD') AS day, t.status, (t.occurred_on BETWEEN $3 AND $4) AS inside
           FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
          WHERE t.user_id = $1 AND t.type = $2 AND t.deleted_at IS NULL AND t.status IN ('posted', 'pending_review') AND t.counterparty = ANY($5::text[])
            AND ($6::text IS NULL OR lower(c.name) = lower($6))
          ORDER BY t.occurred_on DESC, t.created_at DESC LIMIT 50`,
        [f.userId, f.type, f.range.from, f.range.to, f.names ?? [], f.category ?? null],
      )
    ).rows;
    const line = (r: (typeof rows)[number]) => `${clip(r.counterparty, 40)} · ${formatMoney(Number(r.amount_minor), r.currency)} · ${r.day}`;
    const pending = rows.filter((r) => r.inside && r.status === "pending_review");
    const others = rows.some((r) => r.inside) ? [] : rows.filter((r) => r.status === "posted").slice(0, 3);
    const out = [...(others.length ? ["Nothing on these dates, but found on other dates:", ...others.map(line)] : []), ...(pending.length ? [AWAITING_REVIEW, ...pending.slice(0, 3).map(line)] : [])];
    return out.length ? out.join("\n") : null;
  }

  private rangeFor(p: AnalyticsParams, today: string): DateRange | null {
    if (p.from || p.to) {
      const from = p.from ?? "1900-01-01";
      const to = p.to ?? today;
      if (from > to) return null;
      return { from, to, label: `${p.from ?? "the beginning"} to ${p.to ?? "today"}` };
    }
    return resolvePeriod(p.period, today);
  }

  private where(f: Filter, firstParam = 1): { sql: string; params: unknown[] } {
    const n = firstParam;
    return {
      sql: `t.user_id = $${n} AND t.deleted_at IS NULL AND t.status = 'posted' AND t.type = $${n + 1}
            AND t.occurred_on BETWEEN $${n + 2} AND $${n + 3}
            AND ($${n + 4}::text IS NULL OR lower(c.name) = lower($${n + 4}))
            AND ($${n + 5}::text[] IS NULL OR t.counterparty = ANY($${n + 5}))`,
      params: [f.userId, f.type, f.range.from, f.range.to, f.category ?? null, f.names ?? null],
    };
  }

  private heading(f: Filter, what: string): string {
    const filters = [f.category ? `category ${f.category}` : null, f.merchant ? `matching "${f.merchant}"` : null].filter(Boolean).join(", ");
    return `${what} ${f.range.label}${filters ? ` · ${filters}` : ""}`;
  }

  private nothing(f: Filter): string {
    return `No ${f.type === "income" ? "income" : "spending"} recorded for ${f.range.label}${f.category || f.merchant ? " with that filter" : ""}.`;
  }

  private async topTransactions(c: PoolClient, f: Filter, limit: number): Promise<string> {
    const w = this.where(f);
    const rows = (
      await c.query<{ occurred_on: string; counterparty: string | null; amount_minor: string; currency: string; category: string | null }>(
        `SELECT occurred_on, counterparty, amount_minor, currency, category FROM (
           SELECT to_char(t.occurred_on, 'YYYY-MM-DD') AS occurred_on, t.counterparty, t.amount_minor, t.currency, c.name AS category,
                  row_number() OVER (PARTITION BY t.currency ORDER BY t.amount_minor DESC, t.occurred_on DESC) AS rn
             FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE ${w.sql}) x
          WHERE rn <= $7 ORDER BY currency, amount_minor DESC`,
        [...w.params, limit],
      )
    ).rows;
    if (rows.length === 0) return this.nothing(f);
    const label = f.type === "income" ? "Largest income" : "Largest expenses";
    return `${this.heading(f, label)}:\n${rows
      .map((r, i) => `${i + 1}. ${formatMoney(Number(r.amount_minor), r.currency)} · ${r.counterparty ?? (f.type === "income" ? "Income" : "Expense")}${r.category ? ` (${r.category})` : ""} · ${r.occurred_on}`)
      .join("\n")}`;
  }

  private async topMerchants(c: PoolClient, f: Filter, limit: number, rank: "total" | "count"): Promise<string> {
    const w = this.where(f);
    const rows = (
      await c.query<{ name: string; total: string; n: string; currency: string }>(
        `SELECT name, total, n, currency FROM (
           SELECT coalesce(max(t.counterparty), '(no name)') AS name, sum(t.amount_minor) AS total, count(*) AS n, t.currency,
                  row_number() OVER (PARTITION BY t.currency ORDER BY ${rank === "count" ? "count(*) DESC, sum(t.amount_minor)" : "sum(t.amount_minor)"} DESC) AS rn
             FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE ${w.sql}
            GROUP BY t.currency, lower(coalesce(t.counterparty, ''))) x
          WHERE rn <= $7 ORDER BY currency, rn`,
        [...w.params, limit],
      )
    ).rows;
    if (rows.length === 0) return this.nothing(f);
    return `${this.heading(f, f.type === "income" ? "Top sources" : rank === "count" ? "Places you went most often" : "Where you spent most")}:\n${rows
      .map((r, i) => `${i + 1}. ${clip(r.name, 40)} · ${formatMoney(Number(r.total), r.currency)} (${r.n}×)`)
      .join("\n")}`;
  }

  /** Line items exist only for receipts that were read from a photo, so the answer says how much of the period they cover. */
  private async topItems(c: PoolClient, f: Filter, limit: number, rank: "total" | "count"): Promise<string> {
    const w = this.where({ ...f, type: "expense" });
    const rows = (
      await c.query<{ name: string; total: string; n: string; currency: string }>(
        `SELECT name, total, n, currency FROM (
           SELECT max(ti.description) AS name, sum(ti.total_minor) AS total, count(*) AS n, t.currency,
                  row_number() OVER (PARTITION BY t.currency ORDER BY ${rank === "count" ? "count(*) DESC, sum(ti.total_minor)" : "sum(ti.total_minor)"} DESC) AS rn
             FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id LEFT JOIN categories c ON c.id = t.category_id
            WHERE ${w.sql} GROUP BY t.currency, lower(ti.description)) x
          WHERE rn <= $7 ORDER BY currency, rn`,
        [...w.params, limit],
      )
    ).rows;
    if (rows.length === 0) return `No itemised receipts for ${f.range.label}. Items come from receipt photos; expenses typed in as text have no item list.`;
    return `${this.heading(f, "Items you spent most on")}:\n${rows.map((r, i) => `${i + 1}. ${clip(r.name, 40)} · ${formatMoney(Number(r.total), r.currency)}${Number(r.n) > 1 ? ` (${r.n}×)` : ""}`).join("\n")}\n(Only receipts with an item list are counted.)`;
  }

  private async stats(c: PoolClient, f: Filter, convertTo?: string): Promise<string> {
    const w = this.where(f);
    const rows = (
      await c.query<{ currency: string; n: string; total: string; avg: string; max: string; min: string }>(
        `SELECT t.currency, count(*) AS n, sum(t.amount_minor) AS total, round(avg(t.amount_minor)) AS avg, max(t.amount_minor) AS max, min(t.amount_minor) AS min
           FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE ${w.sql} GROUP BY t.currency ORDER BY t.currency`,
        w.params,
      )
    ).rows;
    if (rows.length === 0) return this.nothing(f);
    const noun = f.type === "income" ? "income" : "spending";
    const lines = rows.map((r) => `${r.currency}: ${r.n} ${Number(r.n) === 1 ? "entry" : "entries"} · total ${formatMoney(Number(r.total), r.currency)} · average ${formatMoney(Number(r.avg), r.currency)} · largest ${formatMoney(Number(r.max), r.currency)} · smallest ${formatMoney(Number(r.min), r.currency)}`);
    if (convertTo) lines.push(...(await this.combined([{ label: "total", parts: rows.map((r) => ({ currency: r.currency, minor: Number(r.total) })) }], convertTo)));
    return `${this.heading(f, `Your ${noun}`)}:\n${lines.join("\n")}`;
  }

  private async summary(userId: string, range: DateRange, convertTo?: string): Promise<string> {
    const s = await this.reports.summary(userId, { from: range.from, to: range.to });
    if (s.currencies.length === 0) return `Nothing recorded for ${range.label}.`;
    const lines = s.currencies.map((x) => `${x.currency}: income ${formatMoney(x.income_minor, x.currency)} · spent ${formatMoney(x.net_expense_minor, x.currency)} · net ${formatMoney(x.net_flow_minor, x.currency)}`);
    if (convertTo) lines.push(...(await this.combined(this.currencyFigures(s.currencies), convertTo)));
    if (s.pending_review_count) lines.push(`${s.pending_review_count} record(s) await your review and are not counted.`);
    return `${range.label[0]!.toUpperCase()}${range.label.slice(1)}:\n${lines.join("\n")}`;
  }

  private async categories(userId: string, range: DateRange, limit: number): Promise<string> {
    const r = await this.reports.categories(userId, { from: range.from, to: range.to });
    if (r.items.length === 0) return `No spending recorded for ${range.label}.`;
    return `Spending by category, ${range.label}:\n${r.items.slice(0, Math.max(limit, 6)).map((i) => `${i.category?.name ?? "Uncategorized"}: ${formatMoney(i.total_minor, i.currency)}`).join("\n")}`;
  }

  /** One message that answers "how did I do": totals, change vs the previous period, categories, merchants, largest expense. */
  private async report(c: PoolClient, userId: string, range: DateRange, convertTo?: string): Promise<string> {
    const s = await this.reports.summary(userId, { from: range.from, to: range.to });
    if (s.currencies.length === 0) return `Nothing recorded for ${range.label}.`;
    const base: Filter = { userId, type: "expense", range };
    const prev = previousRange(range);
    const prevSummary = prev ? await this.reports.summary(userId, { from: prev.from, to: prev.to }) : null;

    const out: string[] = [`Report: ${range.label}`];
    for (const cur of s.currencies) {
      const before = prevSummary?.currencies.find((x) => x.currency === cur.currency);
      let change = "";
      if (before && before.net_expense_minor > 0) {
        const pct = Math.round(((cur.net_expense_minor - before.net_expense_minor) / before.net_expense_minor) * 100);
        change = ` (${pct >= 0 ? "+" : ""}${pct}% vs previous period)`;
      }
      out.push(`${cur.currency}: income ${formatMoney(cur.income_minor, cur.currency)} · spent ${formatMoney(cur.net_expense_minor, cur.currency)}${change} · net ${formatMoney(cur.net_flow_minor, cur.currency)}`);
    }

    if (convertTo) out.push(...(await this.combined(this.currencyFigures(s.currencies), convertTo)));

    const w = this.where(base);
    const cats = (
      await c.query<{ name: string | null; total: string; currency: string }>(
        `SELECT c.name, sum(t.amount_minor) AS total, t.currency FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
          WHERE ${w.sql} GROUP BY c.name, t.currency ORDER BY total DESC LIMIT 4`,
        w.params,
      )
    ).rows;
    if (cats.length) out.push(`Top categories: ${cats.map((r) => `${r.name ?? "Uncategorized"} ${formatMoney(Number(r.total), r.currency)}`).join(", ")}`);

    const merchants = (
      await c.query<{ name: string; total: string; currency: string }>(
        `SELECT coalesce(max(t.counterparty), '(no name)') AS name, sum(t.amount_minor) AS total, t.currency FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
          WHERE ${w.sql} GROUP BY t.currency, lower(coalesce(t.counterparty, '')) ORDER BY total DESC LIMIT 3`,
        w.params,
      )
    ).rows;
    if (merchants.length) out.push(`Top merchants: ${merchants.map((r) => `${clip(r.name, 24)} ${formatMoney(Number(r.total), r.currency)}`).join(", ")}`);

    const largest = (
      await c.query<{ counterparty: string | null; amount_minor: string; currency: string; occurred_on: string }>(
        `SELECT t.counterparty, t.amount_minor, t.currency, to_char(t.occurred_on, 'YYYY-MM-DD') AS occurred_on FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
          WHERE ${w.sql} ORDER BY t.amount_minor DESC LIMIT 1`,
        w.params,
      )
    ).rows[0];
    if (largest) out.push(`Largest expense: ${formatMoney(Number(largest.amount_minor), largest.currency)} · ${largest.counterparty ?? "Expense"} · ${largest.occurred_on}`);

    if (s.pending_review_count) out.push(`${s.pending_review_count} record(s) await your review and are not counted.`);
    out.push("Full statement: Statement page in the dashboard.");
    return out.join("\n");
  }

  // ---------- currency conversion ----------

  private currencyFigures(currencies: Array<{ currency: string; income_minor: number; net_expense_minor: number; net_flow_minor: number }>) {
    return [
      { label: "income", parts: currencies.map((c) => ({ currency: c.currency, minor: c.income_minor })) },
      { label: "spent", parts: currencies.map((c) => ({ currency: c.currency, minor: c.net_expense_minor })) },
      { label: "net", parts: currencies.map((c) => ({ currency: c.currency, minor: c.net_flow_minor })) },
    ];
  }

  private rateNote(table: RateTable): string {
    return `Rates as of ${table.updatedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} (ExchangeRate-API), indicative only`;
  }

  /** Adds the per-currency figures together in one currency. Currencies without a rate are named instead of dropped silently. */
  private async combined(figures: Array<{ label: string; parts: Array<{ currency: string; minor: number }> }>, to: string): Promise<string[]> {
    const table = await this.fx.table();
    if (!table) return [`I couldn't fetch exchange rates just now, so I can't show ${to} totals.`];
    if (!table.rates[to]) return [`I don't have a rate for ${to}.`];
    const missing = new Set<string>();
    const sums = figures.map((f) => {
      let total = 0;
      for (const p of f.parts) {
        const v = p.currency === to ? p.minor : convertMinor(p.minor, p.currency, to, table);
        if (v == null) missing.add(p.currency);
        else total += v;
      }
      return `${f.label} ${formatMoney(total, to)}`;
    });
    const out = [`All in ${to} (approx.): ${sums.join(" · ")}`];
    if (missing.size) out.push(`No rate for ${[...missing].join(", ")}, so it is left out.`);
    out.push(this.rateNote(table));
    return out;
  }

  private async convert(raw: Record<string, unknown>): Promise<string> {
    const parsed = convertParamsSchema.safeParse(raw);
    if (!parsed.success) return 'Tell me what to convert, for example: "convert 50 usd to pkr".';
    const { amount, from, to } = parsed.data;
    const read = parseAmountWithSuffix(amount, CURRENCY_EXPONENTS[from] ?? 2);
    if (!read || read.ambiguous || read.minor <= 0) return `I couldn't read the amount "${amount}". Try something like: convert 50 usd to pkr.`;
    if (from === to) return `${formatMoney(read.minor, from)} is already in ${to}.`;

    const table = await this.fx.table();
    if (!table) return "I couldn't fetch exchange rates just now. Please try again in a minute.";
    const converted = convertMinor(read.minor, from, to, table);
    if (converted == null) return `I don't have a rate for ${!table.rates[from] ? from : to}.`;
    return `${formatMoney(read.minor, from)} ≈ ${formatMoney(converted, to)}\n1 ${from} = ${crossRate(from, to, table)} ${to}\n${this.rateNote(table)}`;
  }
}
