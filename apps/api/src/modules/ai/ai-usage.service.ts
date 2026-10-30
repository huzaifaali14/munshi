import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { env } from "../../config/env";

/** Per-user daily AI budget: a call count and a cost in micro-USD, both reset by calendar day (database time). */
@Injectable()
export class AiUsageService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Counts one model call and reports whether the user may make it. A refused call still counts as an attempt. */
  async reserve(userId: string): Promise<boolean> {
    const { calls, cost_micros } = (
      await this.pool.query<{ calls: number; cost_micros: string }>(
        `INSERT INTO ai_usage (user_id, day, calls) VALUES ($1, current_date, 1)
         ON CONFLICT (user_id, day) DO UPDATE SET calls = ai_usage.calls + 1 RETURNING calls, cost_micros`,
        [userId],
      )
    ).rows[0]!;
    return calls <= env.DAILY_AI_CALL_LIMIT && !this.overCost(Number(cost_micros));
  }

  /** Read-only check, for callers that only sometimes reach the model. */
  async allowed(userId: string): Promise<boolean> {
    const row = (await this.pool.query<{ calls: number; cost_micros: string }>("SELECT calls, cost_micros FROM ai_usage WHERE user_id = $1 AND day = current_date", [userId])).rows[0];
    return !row || (row.calls < env.DAILY_AI_CALL_LIMIT && !this.overCost(Number(row.cost_micros)));
  }

  async addCost(userId: string, micros: number): Promise<void> {
    if (micros <= 0) return;
    await this.pool.query(
      `INSERT INTO ai_usage (user_id, day, cost_micros) VALUES ($1, current_date, $2)
       ON CONFLICT (user_id, day) DO UPDATE SET cost_micros = ai_usage.cost_micros + $2`,
      [userId, micros],
    );
  }

  private overCost(spent: number): boolean {
    return env.DAILY_AI_COST_LIMIT_MICROS > 0 && spent >= env.DAILY_AI_COST_LIMIT_MICROS;
  }
}
