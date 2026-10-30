import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { Budget, BudgetCreate, BudgetUpdate } from "@munshi/contracts";
import type { Pool, PoolClient } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";

interface Row {
  id: string;
  category_id: string;
  category_name: string;
  period_start: string;
  period_end: string;
  limit_minor: string;
  currency: string;
  spent: string;
  version: number;
}

/** Spent = posted expenses minus refunds in the budget's category and currency during its period. */
const SELECT = `
  SELECT b.id, b.category_id, c.name AS category_name,
         to_char(lower(b.period), 'YYYY-MM-DD') AS period_start,
         to_char(upper(b.period) - 1, 'YYYY-MM-DD') AS period_end,
         b.limit_minor, b.currency, b.version,
         COALESCE((SELECT SUM(CASE t.type WHEN 'expense' THEN t.amount_minor ELSE -t.amount_minor END)
                     FROM transactions t
                    WHERE t.user_id = b.user_id AND t.category_id = b.category_id AND t.currency = b.currency
                      AND t.type IN ('expense', 'refund') AND t.status = 'posted' AND t.deleted_at IS NULL
                      AND t.occurred_on <@ b.period), 0) AS spent
    FROM budgets b JOIN categories c ON c.id = b.category_id`;

const toBudget = (r: Row): Budget => {
  const limit = Number(r.limit_minor);
  const spent = Number(r.spent);
  return {
    id: r.id,
    category: { id: r.category_id, name: r.category_name },
    period_start: r.period_start,
    period_end: r.period_end,
    limit_minor: limit,
    currency: r.currency,
    spent_minor: spent,
    remaining_minor: limit - spent,
    utilization: Math.round((spent / limit) * 10_000) / 10_000,
    version: r.version,
  };
};

const EXCLUSION_VIOLATION = "23P01";

@Injectable()
export class BudgetsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  list(userId: string): Promise<Budget[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (await c.query<Row>(`${SELECT} WHERE b.user_id = $1 AND b.deleted_at IS NULL ORDER BY upper(b.period) DESC, c.name`, [userId])).rows.map(toBudget),
    );
  }

  create(userId: string, input: BudgetCreate): Promise<Budget> {
    return withUserScope(this.pool, userId, async (c) => {
      await this.assertExpenseCategory(c, userId, input.category_id);
      await this.assertCurrency(c, input.currency);
      try {
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO budgets (user_id, category_id, period, limit_minor, currency)
           VALUES ($1, $2, daterange($3::date, $4::date, '[]'), $5, $6) RETURNING id`,
          [userId, input.category_id, input.period_start, input.period_end, input.limit_minor, input.currency],
        );
        return toBudget(await this.find(c, userId, rows[0]!.id));
      } catch (err) {
        throw this.translate(err);
      }
    });
  }

  update(userId: string, id: string, input: BudgetUpdate): Promise<Budget> {
    return withUserScope(this.pool, userId, async (c) => {
      // Lock the budget row first; the usage subquery in SELECT cannot be combined with FOR UPDATE.
      await c.query("SELECT 1 FROM budgets WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE", [id, userId]);
      const current = await this.find(c, userId, id);
      if (current.version !== input.version) throw new ConflictException({ message: "Record was modified", current_version: current.version });
      const start = input.period_start ?? current.period_start;
      const end = input.period_end ?? current.period_end;
      if (start > end) throw new UnprocessableEntityException("period_start must not be after period_end");
      try {
        await c.query(
          `UPDATE budgets SET period = daterange($3::date, $4::date, '[]'), limit_minor = $5, version = version + 1
            WHERE id = $1 AND user_id = $2`,
          [id, userId, start, end, input.limit_minor ?? current.limit_minor],
        );
      } catch (err) {
        throw this.translate(err);
      }
      return toBudget(await this.find(c, userId, id));
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    await withUserScope(this.pool, userId, async (c) => {
      const res = await c.query("UPDATE budgets SET deleted_at = now(), version = version + 1 WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [id, userId]);
      if (!res.rowCount) throw new NotFoundException();
    });
  }

  private async find(c: PoolClient, userId: string, id: string): Promise<Row> {
    const row = (await c.query<Row>(`${SELECT} WHERE b.id = $1 AND b.user_id = $2 AND b.deleted_at IS NULL`, [id, userId])).rows[0];
    if (!row) throw new NotFoundException();
    return row;
  }

  private async assertExpenseCategory(c: PoolClient, userId: string, categoryId: string) {
    const found = await c.query("SELECT 1 FROM categories WHERE id = $1 AND user_id = $2 AND kind = 'expense' AND archived_at IS NULL", [categoryId, userId]);
    if (!found.rowCount) throw new UnprocessableEntityException("Unknown expense category");
  }

  private async assertCurrency(c: PoolClient, code: string) {
    if (!(await c.query("SELECT 1 FROM currencies WHERE code = $1", [code])).rowCount) {
      throw new UnprocessableEntityException(`Unsupported currency ${code}`);
    }
  }

  private translate(err: unknown): Error {
    if ((err as { code?: string }).code === EXCLUSION_VIOLATION) {
      return new ConflictException("A budget for this category already covers part of that period");
    }
    return err as Error;
  }
}
