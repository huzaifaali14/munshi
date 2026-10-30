import { Inject, Injectable } from "@nestjs/common";
import { CURRENCY_EXPONENTS, type CategoriesReport, CurrencySummary, ReportRangeQuery, SummaryReport, TrendsReport } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { toCsv } from "../../common/csv";
import { monthBounds, todayInTimeZone } from "../../common/time";

/**
 * Deterministic, server-side calculations over posted transactions only. Calendar periods follow the
 * user's time zone (occurred_on is already a user-local calendar date). Currencies are never combined.
 */
@Injectable()
export class ReportsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  private async timezone(userId: string): Promise<string> {
    return (await this.pool.query<{ timezone: string }>("SELECT timezone FROM users WHERE id = $1", [userId])).rows[0]!.timezone;
  }

  /** Defaults to the current calendar month in the user's time zone. */
  private async range(userId: string, q: ReportRangeQuery): Promise<{ from: string; to: string }> {
    if (q.from && q.to) return { from: q.from, to: q.to };
    const month = monthBounds(todayInTimeZone(await this.timezone(userId)));
    return { from: q.from ?? month.from, to: q.to ?? month.to };
  }

  async summary(userId: string, q: ReportRangeQuery): Promise<SummaryReport> {
    const { from, to } = await this.range(userId, q);
    return withUserScope(this.pool, userId, async (c) => {
      const rows = (
        await c.query<{ currency: string; income: string; expense: string; refund: string; n: string }>(
          `SELECT currency,
                  COALESCE(SUM(amount_minor) FILTER (WHERE type = 'income'), 0)  AS income,
                  COALESCE(SUM(amount_minor) FILTER (WHERE type = 'expense'), 0) AS expense,
                  COALESCE(SUM(amount_minor) FILTER (WHERE type = 'refund'), 0)  AS refund,
                  COUNT(*) AS n
             FROM transactions
            WHERE user_id = $1 AND deleted_at IS NULL AND status = 'posted' AND occurred_on BETWEEN $2 AND $3
            GROUP BY currency ORDER BY currency`,
          [userId, from, to],
        )
      ).rows;
      const pending = await c.query<{ n: string }>(
        "SELECT count(*) AS n FROM transactions WHERE user_id = $1 AND deleted_at IS NULL AND status = 'pending_review' AND occurred_on BETWEEN $2 AND $3",
        [userId, from, to],
      );
      const currencies: CurrencySummary[] = rows.map((r) => {
        const income = Number(r.income);
        const expense = Number(r.expense);
        const refund = Number(r.refund);
        return {
          currency: r.currency,
          income_minor: income,
          expense_minor: expense,
          refund_minor: refund,
          net_expense_minor: expense - refund,
          net_flow_minor: income - (expense - refund),
          transaction_count: Number(r.n),
        };
      });
      return { from, to, currencies, pending_review_count: Number(pending.rows[0]!.n) };
    });
  }

  /** Net spend per category (expenses minus refunds), largest first. */
  async categories(userId: string, q: ReportRangeQuery): Promise<CategoriesReport> {
    const { from, to } = await this.range(userId, q);
    return withUserScope(this.pool, userId, async (c) => {
      const rows = (
        await c.query<{ category_id: string | null; name: string | null; currency: string; total: string; n: string }>(
          `SELECT t.category_id, c.name, t.currency,
                  SUM(CASE t.type WHEN 'expense' THEN t.amount_minor ELSE -t.amount_minor END) AS total, COUNT(*) AS n
             FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
            WHERE t.user_id = $1 AND t.deleted_at IS NULL AND t.status = 'posted' AND t.type IN ('expense', 'refund')
              AND t.occurred_on BETWEEN $2 AND $3
            GROUP BY t.category_id, c.name, t.currency ORDER BY t.currency, total DESC`,
          [userId, from, to],
        )
      ).rows;
      return {
        from,
        to,
        items: rows.map((r) => ({
          category: r.category_id ? { id: r.category_id, name: r.name! } : null,
          currency: r.currency,
          total_minor: Number(r.total),
          transaction_count: Number(r.n),
        })),
      };
    });
  }

  /**
   * Every non-deleted transaction in the range as CSV, one row per record, amounts as plain decimals in the
   * currency's own precision. Text cells are neutralised against spreadsheet formula injection.
   */
  async exportCsv(userId: string, q: ReportRangeQuery, type?: "expense" | "income" | "refund"): Promise<string> {
    const { from, to } = await this.range(userId, q);
    const rows = await withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<{ occurred_on: string; type: string; counterparty: string | null; category: string | null; amount_minor: string; currency: string; status: string; payment_method: string | null; source: string }>(
          `SELECT to_char(t.occurred_on, 'YYYY-MM-DD') AS occurred_on, t.type, t.counterparty, c.name AS category, t.amount_minor,
                  t.currency, t.status, t.payment_method, t.source
             FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
            WHERE t.user_id = $1 AND t.deleted_at IS NULL AND t.occurred_on BETWEEN $2 AND $3 AND ($4::text IS NULL OR t.type = $4)
            ORDER BY t.occurred_on, t.created_at`,
          [userId, from, to, type ?? null],
        )
      ).rows,
    );
    const money = (minor: string, currency: string) => {
      const exp = CURRENCY_EXPONENTS[currency] ?? 2;
      const n = BigInt(minor);
      const divisor = 10n ** BigInt(exp);
      return exp === 0 ? String(n) : `${n / divisor}.${String(n % divisor).padStart(exp, "0")}`;
    };
    return toCsv(
      ["date", "type", "merchant_or_source", "category", "amount", "currency", "status", "payment_method", "source"],
      rows.map((r) => [r.occurred_on, r.type, r.counterparty, r.category, money(r.amount_minor, r.currency), r.currency, r.status, r.payment_method, r.source]),
    );
  }

  /** Month-by-month income and net spend for the last `months` calendar months including the current one. */
  async trends(userId: string, months: number): Promise<TrendsReport> {
    const today = todayInTimeZone(await this.timezone(userId));
    const from = monthBounds(today, months - 1).from;
    const to = monthBounds(today).to;
    return withUserScope(this.pool, userId, async (c) => {
      const rows = (
        await c.query<{ month: string; currency: string; income: string; net_expense: string }>(
          `SELECT to_char(occurred_on, 'YYYY-MM') AS month, currency,
                  COALESCE(SUM(amount_minor) FILTER (WHERE type = 'income'), 0) AS income,
                  COALESCE(SUM(CASE type WHEN 'expense' THEN amount_minor WHEN 'refund' THEN -amount_minor ELSE 0 END), 0) AS net_expense
             FROM transactions
            WHERE user_id = $1 AND deleted_at IS NULL AND status = 'posted' AND occurred_on BETWEEN $2 AND $3
            GROUP BY month, currency ORDER BY month, currency`,
          [userId, from, to],
        )
      ).rows;
      return {
        items: rows.map((r) => ({ month: r.month, currency: r.currency, income_minor: Number(r.income), net_expense_minor: Number(r.net_expense) })),
      };
    });
  }
}
