import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { SavingsContribution, SavingsGoal, SavingsGoalCreate, SavingsGoalUpdate } from "@munshi/contracts";
import type { Pool, PoolClient } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";

interface Row {
  id: string;
  name: string;
  target_minor: string;
  currency: string;
  target_date: string | null;
  status: SavingsGoal["status"];
  saved: string;
  version: number;
}

const SELECT = `
  SELECT g.id, g.name, g.target_minor, g.currency, to_char(g.target_date, 'YYYY-MM-DD') AS target_date, g.status, g.version,
         COALESCE((SELECT SUM(s.amount_minor) FROM savings_contributions s WHERE s.goal_id = g.id), 0) AS saved
    FROM savings_goals g`;

const toGoal = (r: Row): SavingsGoal => {
  const target = Number(r.target_minor);
  const saved = Number(r.saved);
  return {
    id: r.id,
    name: r.name,
    target_minor: target,
    currency: r.currency,
    target_date: r.target_date,
    status: r.status,
    saved_minor: saved,
    progress: Math.round((saved / target) * 10_000) / 10_000,
    version: r.version,
  };
};

/** A goal is a tracking feature: it records amounts the user sets aside and never holds or moves money. */
@Injectable()
export class SavingsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  list(userId: string): Promise<SavingsGoal[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<Row>(
          `${SELECT} WHERE g.user_id = $1 AND g.deleted_at IS NULL ORDER BY (g.status = 'active') DESC, g.target_date NULLS LAST, g.name`,
          [userId],
        )
      ).rows.map(toGoal),
    );
  }

  create(userId: string, input: SavingsGoalCreate): Promise<SavingsGoal> {
    return withUserScope(this.pool, userId, async (c) => {
      if (!(await c.query("SELECT 1 FROM currencies WHERE code = $1", [input.currency])).rowCount) {
        throw new UnprocessableEntityException(`Unsupported currency ${input.currency}`);
      }
      const { rows } = await c.query<{ id: string }>(
        "INSERT INTO savings_goals (user_id, name, target_minor, currency, target_date) VALUES ($1, $2, $3, $4, $5) RETURNING id",
        [userId, input.name, input.target_minor, input.currency, input.target_date ?? null],
      );
      return toGoal(await this.find(c, userId, rows[0]!.id));
    });
  }

  update(userId: string, id: string, input: SavingsGoalUpdate): Promise<SavingsGoal> {
    return withUserScope(this.pool, userId, async (c) => {
      await this.lock(c, userId, id);
      const current = await this.find(c, userId, id);
      if (current.version !== input.version) throw new ConflictException({ message: "Record was modified", current_version: current.version });
      await c.query(
        "UPDATE savings_goals SET name = $3, target_minor = $4, target_date = $5, status = $6, version = version + 1 WHERE id = $1 AND user_id = $2",
        [
          id,
          userId,
          input.name ?? current.name,
          input.target_minor ?? current.target_minor,
          input.target_date !== undefined ? input.target_date : current.target_date,
          input.status ?? current.status,
        ],
      );
      return toGoal(await this.find(c, userId, id));
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    await withUserScope(this.pool, userId, async (c) => {
      const res = await c.query("UPDATE savings_goals SET deleted_at = now(), version = version + 1 WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [id, userId]);
      if (!res.rowCount) throw new NotFoundException();
    });
  }

  contribute(userId: string, id: string, input: SavingsContribution): Promise<SavingsGoal> {
    return withUserScope(this.pool, userId, async (c) => {
      await this.lock(c, userId, id);
      const goal = await this.find(c, userId, id);
      if (goal.status !== "active") throw new ConflictException("Goal is not active");
      if (Number(goal.saved) + input.amount_minor < 0) throw new UnprocessableEntityException("Cannot withdraw more than has been saved");
      await c.query("INSERT INTO savings_contributions (user_id, goal_id, amount_minor, contributed_on) VALUES ($1, $2, $3, $4)", [
        userId,
        id,
        input.amount_minor,
        input.contributed_on,
      ]);
      return toGoal(await this.find(c, userId, id));
    });
  }

  /** Serializes concurrent contributions so the withdrawal check cannot race. */
  private async lock(c: PoolClient, userId: string, id: string): Promise<void> {
    await c.query("SELECT 1 FROM savings_goals WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE", [id, userId]);
  }

  private async find(c: PoolClient, userId: string, id: string): Promise<Row> {
    const row = (await c.query<Row>(`${SELECT} WHERE g.id = $1 AND g.user_id = $2 AND g.deleted_at IS NULL`, [id, userId])).rows[0];
    if (!row) throw new NotFoundException();
    return row;
  }
}
