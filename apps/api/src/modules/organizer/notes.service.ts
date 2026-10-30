import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { Note, NoteCreate, NoteListQuery, NoteUpdate } from "@munshi/contracts";
import type { Pool, PoolClient } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";

interface Row {
  id: string;
  title: string | null;
  content: string;
  tags: string[];
  pinned_at: Date | null;
  archived_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = "id, title, content, tags, pinned_at, archived_at, version, created_at, updated_at";

const toNote = (r: Row): Note => ({
  id: r.id,
  title: r.title,
  content: r.content,
  tags: r.tags,
  pinned: r.pinned_at != null,
  archived: r.archived_at != null,
  version: r.version,
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});

/** Cursor = [pinned, updated_at, id], matching ORDER BY pinned DESC, updated_at DESC, id DESC. */
function decodeCursor(cursor: string): [boolean, string, string] {
  try {
    const [pinned, updatedAt, id] = JSON.parse(Buffer.from(cursor, "base64url").toString()) as [boolean, string, string];
    if (typeof pinned !== "boolean" || Number.isNaN(Date.parse(updatedAt)) || !/^[0-9a-f-]{36}$/.test(id)) throw new Error();
    return [pinned, updatedAt, id];
  } catch {
    throw new UnprocessableEntityException("Invalid cursor");
  }
}

@Injectable()
export class NotesService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async list(userId: string, q: NoteListQuery) {
    const where = ["user_id = $1", "deleted_at IS NULL", q.archived === "true" ? "archived_at IS NOT NULL" : "archived_at IS NULL"];
    const params: unknown[] = [userId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (q.tag) add("? = ANY(tags)", q.tag);

    let order = "(pinned_at IS NOT NULL) DESC, updated_at DESC, id DESC";
    if (q.q) {
      // Full-text search: ranked, no cursor paging (result sets are small and relevance-ordered).
      add("search @@ websearch_to_tsquery('english', ?)", q.q);
      order = `ts_rank(search, websearch_to_tsquery('english', $${params.length})) DESC, id DESC`;
    } else if (q.cursor) {
      const [pinned, updatedAt, id] = decodeCursor(q.cursor);
      params.push(pinned, updatedAt, id);
      where.push(`((pinned_at IS NOT NULL), updated_at, id) < ($${params.length - 2}::boolean, $${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }
    params.push(q.limit + 1);

    const rows = await withUserScope(this.pool, userId, async (c) =>
      (await c.query<Row>(`SELECT ${COLUMNS} FROM notes WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT $${params.length}`, params)).rows,
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    const next =
      !q.q && rows.length > q.limit && last
        ? Buffer.from(JSON.stringify([last.pinned_at != null, last.updated_at.toISOString(), last.id])).toString("base64url")
        : null;
    return { items: page.map(toNote), next_cursor: next };
  }

  get(userId: string, id: string): Promise<Note> {
    return withUserScope(this.pool, userId, async (c) => toNote(await this.find(c, userId, id)));
  }

  /** Also used by the message orchestrator, so notes from WhatsApp and the dashboard share validation. */
  async create(userId: string, input: NoteCreate, dedupeKey?: string): Promise<Note> {
    return withUserScope(this.pool, userId, async (c) => {
      const { rows } = await c.query<Row>(
        `INSERT INTO notes (user_id, title, content, tags, dedupe_key) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING ${COLUMNS}`,
        [userId, input.title ?? null, input.content, [...new Set(input.tags ?? [])], dedupeKey ?? null],
      );
      if (!rows[0]) {
        // Same key already used (retried message): return the existing note instead of a duplicate.
        return toNote((await c.query<Row>(`SELECT ${COLUMNS} FROM notes WHERE user_id = $1 AND dedupe_key = $2`, [userId, dedupeKey])).rows[0]!);
      }
      await this.audit(c, userId, "note.created", rows[0].id);
      return toNote(rows[0]);
    });
  }

  async update(userId: string, id: string, input: NoteUpdate): Promise<Note> {
    return withUserScope(this.pool, userId, async (c) => {
      const current = (await c.query<Row>(`SELECT ${COLUMNS} FROM notes WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE`, [id, userId])).rows[0];
      if (!current) throw new NotFoundException();
      if (current.version !== input.version) throw new ConflictException({ message: "Record was modified", current_version: current.version });

      const sets: string[] = [];
      const params: unknown[] = [];
      const set = (sql: string, value: unknown) => {
        params.push(value);
        sets.push(sql.replace("?", `$${params.length}`));
      };
      if (input.title !== undefined) set("title = ?", input.title);
      if (input.content !== undefined) set("content = ?", input.content);
      if (input.tags !== undefined) set("tags = ?", [...new Set(input.tags)]);
      if (input.pinned !== undefined) sets.push(input.pinned ? "pinned_at = COALESCE(pinned_at, now())" : "pinned_at = NULL");
      if (input.archived !== undefined) sets.push(input.archived ? "archived_at = COALESCE(archived_at, now())" : "archived_at = NULL");

      if (sets.length === 0) return toNote(current);
      params.push(id, userId);
      const { rows } = await c.query<Row>(
        `UPDATE notes SET ${sets.join(", ")}, version = version + 1, updated_at = now()
          WHERE id = $${params.length - 1} AND user_id = $${params.length} RETURNING ${COLUMNS}`,
        params,
      );
      await this.audit(c, userId, "note.updated", id);
      return toNote(rows[0]!);
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    await withUserScope(this.pool, userId, async (c) => {
      const res = await c.query("UPDATE notes SET deleted_at = now(), version = version + 1 WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [id, userId]);
      if (!res.rowCount) throw new NotFoundException();
      await this.audit(c, userId, "note.deleted", id);
    });
  }

  private async find(c: PoolClient, userId: string, id: string): Promise<Row> {
    const row = (await c.query<Row>(`SELECT ${COLUMNS} FROM notes WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [id, userId])).rows[0];
    if (!row) throw new NotFoundException();
    return row;
  }

  private async audit(c: PoolClient, userId: string, action: string, id: string): Promise<void> {
    await c.query("INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', $2, 'note', $3)", [userId, action, id]);
  }
}
