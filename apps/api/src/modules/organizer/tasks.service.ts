import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { Task, TaskCreate, TaskListQuery, TaskUpdate } from "@munshi/contracts";
import type { Pool, PoolClient } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { isValidTimeZone } from "../../common/time";

interface Row {
  id: string;
  title: string;
  description: string | null;
  status: Task["status"];
  due_at: Date | null;
  timezone: string | null;
  completed_at: Date | null;
  version: number;
  created_at: Date;
}

const COLUMNS = "id, title, description, status, due_at, timezone, completed_at, version, created_at";

const toTask = (r: Row): Task => ({
  id: r.id,
  title: r.title,
  description: r.description,
  status: r.status,
  due_at: r.due_at?.toISOString() ?? null,
  timezone: r.timezone,
  completed_at: r.completed_at?.toISOString() ?? null,
  version: r.version,
  created_at: r.created_at.toISOString(),
});

@Injectable()
export class TasksService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  list(userId: string, q: TaskListQuery): Promise<Task[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<Row>(
          `SELECT ${COLUMNS} FROM tasks
            WHERE user_id = $1 AND deleted_at IS NULL AND ($2::text IS NULL OR status = $2)
            ORDER BY (status = 'open') DESC, due_at NULLS LAST, created_at DESC LIMIT $3`,
          [userId, q.status ?? null, q.limit],
        )
      ).rows.map(toTask),
    );
  }

  get(userId: string, id: string): Promise<Task> {
    return withUserScope(this.pool, userId, async (c) => {
      const row = (await c.query<Row>(`SELECT ${COLUMNS} FROM tasks WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [id, userId])).rows[0];
      if (!row) throw new NotFoundException();
      return toTask(row);
    });
  }

  create(userId: string, input: TaskCreate, dedupeKey?: string): Promise<Task> {
    if (input.timezone && !isValidTimeZone(input.timezone)) throw new UnprocessableEntityException("Unknown time zone");
    return withUserScope(this.pool, userId, async (c) => {
      const { rows } = await c.query<Row>(
        `INSERT INTO tasks (user_id, title, description, due_at, timezone, dedupe_key)
         VALUES ($1, $2, $3, $4, COALESCE($5, (SELECT timezone FROM users WHERE id = $1)), $6)
         ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING ${COLUMNS}`,
        [userId, input.title, input.description ?? null, input.due_at ?? null, input.timezone ?? null, dedupeKey ?? null],
      );
      if (!rows[0]) {
        return toTask((await c.query<Row>(`SELECT ${COLUMNS} FROM tasks WHERE user_id = $1 AND dedupe_key = $2`, [userId, dedupeKey])).rows[0]!);
      }
      await this.audit(c, userId, "task.created", rows[0].id);
      return toTask(rows[0]);
    });
  }

  update(userId: string, id: string, input: TaskUpdate): Promise<Task> {
    if (input.timezone && !isValidTimeZone(input.timezone)) throw new UnprocessableEntityException("Unknown time zone");
    return withUserScope(this.pool, userId, async (c) => {
      const current = (await c.query<Row>(`SELECT ${COLUMNS} FROM tasks WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE`, [id, userId])).rows[0];
      if (!current) throw new NotFoundException();
      if (current.version !== input.version) throw new ConflictException({ message: "Record was modified", current_version: current.version });

      const sets: string[] = [];
      const params: unknown[] = [];
      const set = (sql: string, value: unknown) => {
        params.push(value);
        sets.push(sql.replace("?", `$${params.length}`));
      };
      if (input.title !== undefined) set("title = ?", input.title);
      if (input.description !== undefined) set("description = ?", input.description);
      if (input.due_at !== undefined) set("due_at = ?", input.due_at);
      if (input.timezone !== undefined) set("timezone = ?", input.timezone);
      if (input.status !== undefined && input.status !== current.status) {
        set("status = ?", input.status);
        sets.push(input.status === "done" ? "completed_at = now()" : "completed_at = NULL");
      }
      if (sets.length === 0) return toTask(current);

      params.push(id, userId);
      const { rows } = await c.query<Row>(
        `UPDATE tasks SET ${sets.join(", ")}, version = version + 1 WHERE id = $${params.length - 1} AND user_id = $${params.length} RETURNING ${COLUMNS}`,
        params,
      );
      await this.audit(c, userId, input.status === "done" ? "task.completed" : "task.updated", id);
      return toTask(rows[0]!);
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    await withUserScope(this.pool, userId, async (c) => {
      const res = await c.query("UPDATE tasks SET deleted_at = now(), version = version + 1 WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [id, userId]);
      if (!res.rowCount) throw new NotFoundException();
      await c.query("UPDATE reminders SET status = 'cancelled', next_fire_at = NULL WHERE task_id = $1 AND user_id = $2 AND status = 'active'", [id, userId]);
      await this.audit(c, userId, "task.deleted", id);
    });
  }

  private async audit(c: PoolClient, userId: string, action: string, id: string): Promise<void> {
    await c.query("INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', $2, 'task', $3)", [userId, action, id]);
  }
}
