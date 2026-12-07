import { HttpException, Inject, Injectable } from "@nestjs/common";
import { CURRENCY_EXPONENTS, formatMoney, parseAmountWithSuffix, type IntentAction, type ItemChanges, type ItemKind, type ItemMatch } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { dayFromWords } from "../../common/day-words";
import { parsePeriodPhrase, resolvePeriod } from "../../common/period";
import { currencyOf } from "../ai/rule-router";
import { DocumentsService } from "../documents/documents.service";
import { TransactionsService } from "../finance/transactions.service";
import { resolveDateExpression } from "../organizer/date-expression";
import { NotesService } from "../organizer/notes.service";
import { RemindersService } from "../organizer/reminders.service";
import { TasksService } from "../organizer/tasks.service";
import { IN_TRASH, TRASH_DAYS, TrashService } from "../trash/trash.service";

export type ChangeAction = Extract<IntentAction, { type: "item.delete" | "item.update" | "item.restore" | "expense.confirm" }>;

/** One record a change applies to, as found in the user's own data. */
export interface Found {
  kind: ItemKind;
  id: string;
  label: string;
}

/** What "undo" needs to put a change back. */
export interface ChangeUndo {
  op: "delete" | "update" | "restore" | "confirm";
  items: Array<{ kind: ItemKind; id: string; before?: Record<string, unknown> }>;
  reverted?: boolean;
}

export type ChangeOutcome =
  | { kind: "done"; text: string; undo: ChangeUndo }
  /** Several records match: the user picks one by number. */
  | { kind: "pick"; text: string; found: Found[] }
  /** "All ..." matched several records: the user says yes first. */
  | { kind: "confirm"; text: string; found: Found[] }
  | { kind: "none"; text: string };

export interface ChangeContext {
  userId: string;
  today: string;
  timezone: string;
}

/** Most records one "all ..." request may change. */
export const MAX_BULK = 50;
const LIST_SHOWN = 8;

const FILLER = new Set(
  "my the a an all every each any of for from at on in to with that this these those it called named titled entry entries item items record records expense expenses income incomes payment payments note notes task tasks todo todos to-do reminder reminders document documents doc docs file files photo photos pdf one ones".split(" "),
);
const NOUN: Record<ItemKind, [string, string]> = {
  expense: ["expense", "expenses"],
  income: ["income record", "income records"],
  note: ["note", "notes"],
  task: ["task", "tasks"],
  reminder: ["reminder", "reminders"],
  document: ["document", "documents"],
};

/** The words that must all appear in the record's name. */
export function nameWords(query: string): string[] {
  return (query.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'.&-]*/gu) ?? []).filter((w) => !FILLER.has(w)).map((w) => w.replace(/[%_\\]/g, ""));
}

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const prettyDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export class ChangeRefused extends HttpException {
  constructor(message: string) {
    super(message, 422);
  }
}

/**
 * Edits, deletes, restores and confirms the user's records from chat. The model only describes the record in the user's words;
 * this service searches that user's own data, and acts only when exactly one record matches (or the user confirmed a list).
 * Every change returns what "undo" needs to put it back, and deletes stay in the trash for TRASH_DAYS.
 */
@Injectable()
export class ChangeService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionsService,
    private readonly notes: NotesService,
    private readonly tasks: TasksService,
    private readonly reminders: RemindersService,
    private readonly documents: DocumentsService,
    private readonly trash: TrashService,
  ) {}

  async execute(ctx: ChangeContext, action: ChangeAction): Promise<ChangeOutcome> {
    const m = action.payload;
    const state = action.type === "item.restore" ? "deleted" : action.type === "expense.confirm" ? "review" : "live";
    const found = m.ids ? await this.byIds(ctx, m.kind, m.ids, state) : await this.find(ctx, m, state);
    const [one, many] = NOUN[m.kind];

    if (found.length === 0) return { kind: "none", text: this.nothingFound(m, state) };
    if (!m.ids && found.length > 1) {
      if (found.length > MAX_BULK) return { kind: "none", text: `That matches more than ${MAX_BULK} ${many}. Please narrow it down, for example by month or name.` };
      const list = found.slice(0, LIST_SHOWN).map((f, i) => `${i + 1}. ${f.label}`).join("\n");
      const more = found.length > LIST_SHOWN ? `\n…and ${found.length - LIST_SHOWN} more.` : "";
      if (m.all) {
        return { kind: "confirm", found, text: `${this.verbOf(action)} these ${found.length} ${many}?\n${list}${more}\nReply "yes" to go ahead, or "cancel".` };
      }
      return { kind: "pick", found, text: `I found ${found.length} ${many}:\n${list}${more}\nWhich one? Reply with its number${found.length > 1 ? `, or "all"` : ""}.` };
    }

    switch (action.type) {
      case "item.delete": {
        for (const f of found) await this.remove(ctx.userId, f);
        const what = found.length === 1 ? `“${found[0]!.label}”` : `${found.length} ${many}`;
        const back = found.length === 1 ? "it" : "them";
        const restore = m.kind === "reminder" ? "" : `, or restore ${back} from Trash in the dashboard within ${TRASH_DAYS} days`;
        return { kind: "done", text: `Deleted ${what}. Reply "undo" to bring ${back} back${restore}.`, undo: { op: "delete", items: found.map((f) => ({ kind: f.kind, id: f.id })) } };
      }
      case "item.restore": {
        for (const f of found) await this.restore(ctx.userId, f);
        return { kind: "done", text: `Restored ${found.length === 1 ? `“${found[0]!.label}”` : `${found.length} ${many}`}.`, undo: { op: "restore", items: found.map((f) => ({ kind: f.kind, id: f.id })) } };
      }
      case "item.update": {
        if (found.length > 1) return { kind: "none", text: `I can change one ${one} at a time. Tell me which one.` };
        const { before, text } = await this.update(ctx, found[0]!, action.payload.changes);
        return { kind: "done", text: `${text} Reply "undo" to change it back.`, undo: { op: "update", items: [{ kind: found[0]!.kind, id: found[0]!.id, before }] } };
      }
      case "expense.confirm": {
        const items: ChangeUndo["items"] = [];
        const lines: string[] = [];
        for (const f of found) {
          let before: Record<string, unknown> | undefined;
          if (action.payload.changes && Object.values(action.payload.changes).some((v) => v != null)) {
            const updated = await this.update(ctx, f, action.payload.changes);
            before = updated.before;
            lines.push(updated.text);
          }
          const e = await this.transactions.confirm(ctx.userId, f.id);
          items.push({ kind: "expense", id: f.id, before });
          lines.push(`Confirmed: ${clip(e.merchant ?? "Expense", 40)} · ${formatMoney(e.amount_minor, e.currency)} · ${prettyDay(e.transaction_date)}. It now counts in your totals.`);
        }
        return { kind: "done", text: lines.join("\n"), undo: { op: "confirm", items } };
      }
    }
  }

  /** Puts a change back. Returns what was done, for the reply. */
  async revert(userId: string, undo: ChangeUndo): Promise<string> {
    const n = undo.items.length;
    const what = n === 1 ? "it" : `${n} items`;
    for (const item of [...undo.items].reverse()) {
      const f: Found = { kind: item.kind, id: item.id, label: "" };
      if (undo.op === "delete") await this.restore(userId, f);
      else if (undo.op === "restore") await this.remove(userId, f);
      else {
        if (item.before) await this.apply(userId, f, item.before);
        if (undo.op === "confirm") {
          await withUserScope(this.pool, userId, async (c) => {
            await c.query("UPDATE transactions SET status = 'pending_review', version = version + 1 WHERE id = $1 AND user_id = $2 AND status = 'posted'", [item.id, userId]);
            await c.query("UPDATE receipts SET review_status = 'needs_review' WHERE transaction_id = $1 AND user_id = $2", [item.id, userId]);
          });
        }
      }
    }
    return { delete: `Brought back ${what}.`, restore: `Deleted ${what} again.`, update: "Changed it back.", confirm: `Back to waiting for review: ${what}.` }[undo.op];
  }

  // ---------- finding ----------

  private nothingFound(m: ItemMatch, state: "live" | "deleted" | "review"): string {
    const [one, many] = NOUN[m.kind];
    const named = m.query ? ` matching “${clip(m.query, 40)}”` : "";
    if (state === "review") return m.query ? `I couldn't find an expense waiting for review${named}.` : "Nothing is waiting for your review.";
    if (state === "deleted") return `I couldn't find a deleted ${one}${named} from the last ${TRASH_DAYS} days.`;
    return `I couldn't find ${m.all ? `any ${many}` : `a ${one}`}${named}. Ask “show my ${many}” to see them.`;
  }

  /** The user's records matching their words, best first. Name words must all appear; exact names rank first. */
  async find(ctx: ChangeContext, m: ItemMatch, state: "live" | "deleted" | "review"): Promise<Found[]> {
    const words = nameWords(m.query);
    if (words.length === 0 && !m.all && !(state === "review" && !m.query) && !m.amount && !m.period) {
      throw new ChangeRefused(`tell me which ${NOUN[m.kind][0]} you mean, by its name`);
    }
    const range = m.period ? this.range(m.period, ctx.today) : null;
    const params: unknown[] = [ctx.userId, words, m.query.trim().toLowerCase(), MAX_BULK + 1];
    const add = (v: unknown) => `$${params.push(v)}`;
    const nameMatch = (name: string) => `NOT EXISTS (SELECT 1 FROM unnest($2::text[]) w WHERE ${name} NOT ILIKE '%' || w || '%')`;
    const deleted = IN_TRASH;
    let tz: string | undefined;
    const local = (col: string) => `(${col} AT TIME ZONE ${(tz ??= add(ctx.timezone))})::date`;
    // Lazy, so a placeholder is only added when the query uses it.
    const within = (col: () => string) => (range ? ` AND ${col()} BETWEEN ${add(range.from)}::date AND ${add(range.to)}::date` : "");
    let sql: string;

    switch (m.kind) {
      case "expense":
      case "income": {
        const name = "coalesce(t.counterparty, '')";
        const status = state === "review" ? "t.deleted_at IS NULL AND t.status = 'pending_review'" : state === "deleted" ? deleted.replace(/deleted_at/g, "t.deleted_at") : "t.deleted_at IS NULL";
        let amount = "";
        if (m.amount) {
          const parsed = parseAmountWithSuffix(m.amount, 2);
          if (!parsed || parsed.ambiguous) throw new ChangeRefused(`I couldn't read the amount "${clip(m.amount, 20)}"`);
          amount = ` AND t.amount_minor::numeric / power(10, coalesce(cur.exponent, 2)) = ${add(parsed.minor / 100)}`;
        }
        sql = `SELECT t.id, ${name} AS name, t.amount_minor, t.currency, to_char(t.occurred_on, 'YYYY-MM-DD') AS day, ${name} AS exact
                 FROM transactions t LEFT JOIN currencies cur ON cur.code = t.currency
                WHERE t.user_id = $1 AND t.type = ${add(m.kind)} AND ${status} AND ${nameMatch(name)}${amount}${within(() => "t.occurred_on")}
                ORDER BY (lower(${name}) = $3) DESC, t.occurred_on DESC, t.created_at DESC LIMIT $4`;
        break;
      }
      case "note": {
        const name = "(coalesce(title, '') || ' ' || content)";
        sql = `SELECT id, coalesce(title, left(content, 60)) AS name, coalesce(title, '') AS exact, to_char(${local("created_at")}, 'YYYY-MM-DD') AS day FROM notes
                WHERE user_id = $1 AND ${state === "deleted" ? deleted : "deleted_at IS NULL"} AND ${nameMatch(name)}${within(() => local("created_at"))}
                ORDER BY (lower(coalesce(title, '')) = $3) DESC, created_at DESC LIMIT $4`;
        break;
      }
      case "task":
        sql = `SELECT id, title AS name, title AS exact, status, to_char(${local("created_at")}, 'YYYY-MM-DD') AS day FROM tasks
                WHERE user_id = $1 AND ${state === "deleted" ? deleted : "deleted_at IS NULL"} AND ${nameMatch("title")}${within(() => local("created_at"))}
                ORDER BY (lower(title) = $3) DESC, (status = 'open') DESC, created_at DESC LIMIT $4`;
        break;
      case "reminder":
        sql = `SELECT id, title AS name, title AS exact, to_char(${local("coalesce(next_fire_at, scheduled_at)")}, 'YYYY-MM-DD') AS day FROM reminders
                WHERE user_id = $1 AND ${state === "deleted" ? "status = 'cancelled' AND scheduled_at > now()" : "status <> 'cancelled'"} AND ${nameMatch("title")}${within(() => local("coalesce(next_fire_at, scheduled_at)"))}
                ORDER BY (lower(title) = $3) DESC, (status = 'active') DESC, coalesce(next_fire_at, scheduled_at) LIMIT $4`;
        break;
      case "document": {
        const name = "(coalesce(title, '') || ' ' || coalesce(filename, ''))";
        sql = `SELECT id, coalesce(title, filename, 'Untitled') AS name, coalesce(title, filename, '') AS exact, to_char(${local("created_at")}, 'YYYY-MM-DD') AS day FROM documents
                WHERE user_id = $1 AND ${state === "deleted" ? deleted : "deleted_at IS NULL"} AND ${nameMatch(name)}${within(() => local("created_at"))}
                ORDER BY (lower(coalesce(title, filename, '')) = $3) DESC, created_at DESC LIMIT $4`;
        break;
      }
    }
    const rows = await withUserScope(this.pool, ctx.userId, async (c) => (await c.query<Row>(sql, params)).rows);
    // A record named exactly as the user said wins over others that merely contain the words.
    const exact = !m.all && m.query.trim() ? rows.filter((r) => r.exact.trim().toLowerCase() === m.query.trim().toLowerCase()) : [];
    return (exact.length === 1 ? exact : rows).map((r) => this.found(m.kind, r));
  }

  /** Records the user already picked or confirmed, re-checked against their current state. */
  private async byIds(ctx: ChangeContext, kind: ItemKind, ids: string[], state: "live" | "deleted" | "review"): Promise<Found[]> {
    const all = await this.find(ctx, { kind, query: "", all: true }, state).catch(() => []);
    const wanted = new Set(ids);
    return all.filter((f) => wanted.has(f.id));
  }

  private found(kind: ItemKind, r: Row): Found {
    const name = clip(r.name || (kind === "income" ? "Income" : kind === "expense" ? "Expense" : "Untitled"), 60);
    if (kind === "expense" || kind === "income") return { kind, id: r.id, label: `${name} · ${formatMoney(Number(r.amount_minor), r.currency!)} · ${prettyDay(r.day)}` };
    if (kind === "task") return { kind, id: r.id, label: `${name}${r.status === "done" ? " (done)" : ""}` };
    if (kind === "reminder") return { kind, id: r.id, label: `${name} · ${prettyDay(r.day)}` };
    return { kind, id: r.id, label: `${name} · added ${prettyDay(r.day)}` };
  }

  private range(words: string, today: string): { from: string; to: string } {
    const period = parsePeriodPhrase(words);
    if (period) return resolvePeriod(period, today);
    const day = dayFromWords(words, today, "past");
    if (!day) throw new ChangeRefused(`I couldn't tell which day "${clip(words, 30)}" is`);
    return { from: day, to: day };
  }

  // ---------- acting ----------

  private async remove(userId: string, f: Found): Promise<void> {
    if (f.kind === "expense" || f.kind === "income") await this.transactions.remove(userId, f.kind, f.id);
    else if (f.kind === "note") await this.notes.remove(userId, f.id);
    else if (f.kind === "task") await this.tasks.remove(userId, f.id);
    else if (f.kind === "reminder") await this.reminders.cancel(userId, f.id);
    else await this.documents.remove(userId, f.id);
  }

  private async restore(userId: string, f: Found): Promise<void> {
    await this.trash.restore(userId, f.kind, f.id);
  }

  /** Turns the user's words into new values, applies them, and returns the old values for undo. */
  private async update(ctx: ChangeContext, f: Found, ch: ItemChanges): Promise<{ before: Record<string, unknown>; text: string }> {
    const patch: Record<string, unknown> = {};
    const said: string[] = [];
    const refuse = (field: string) => {
      throw new ChangeRefused(`a ${NOUN[f.kind][0]} has no ${field} to change`);
    };

    if (f.kind === "expense" || f.kind === "income") {
      const current = f.kind === "expense" ? await this.transactions.getExpense(ctx.userId, f.id) : await this.transactions.getIncome(ctx.userId, f.id);
      if (ch.name) {
        patch[f.kind === "expense" ? "merchant" : "source"] = ch.name;
        said.push(`name “${clip(ch.name, 40)}”`);
      }
      if (ch.amount || ch.currency) {
        const currency = ch.currency ? currencyOf(ch.currency, current.currency) : current.currency;
        if (!(currency in CURRENCY_EXPONENTS)) throw new ChangeRefused(`I don't know the currency "${clip(ch.currency ?? "", 20)}"`);
        const parsed = parseAmountWithSuffix(ch.amount ?? String(current.amount_minor / 10 ** (CURRENCY_EXPONENTS[current.currency] ?? 2)), CURRENCY_EXPONENTS[currency]!);
        if (!parsed || parsed.ambiguous || parsed.minor <= 0) throw new ChangeRefused(`I couldn't read the amount "${clip(ch.amount ?? "", 20)}"`);
        patch.amount_minor = parsed.minor;
        patch.currency = currency;
        said.push(`amount ${formatMoney(parsed.minor, currency)}`);
      }
      if (ch.when) {
        const day = dayFromWords(ch.when, ctx.today, "past");
        if (!day) throw new ChangeRefused(`I couldn't tell which day "${clip(ch.when, 30)}" is`);
        patch[f.kind === "expense" ? "transaction_date" : "received_on"] = day;
        said.push(`date ${prettyDay(day)}`);
      }
      if (ch.category) {
        const name = await this.categoryName(ctx.userId, f.kind, ch.category);
        if (!name) throw new ChangeRefused(`there's no ${f.kind} category named "${clip(ch.category, 40)}"`);
        patch.category = name;
        said.push(`category ${name}`);
      }
      if (ch.content) refuse("text");
      if (ch.status) refuse("status");
      const c = current as { merchant?: string | null; source?: string; amount_minor: number; currency: string; transaction_date?: string; received_on?: string; category: { name: string } | null };
      const before = Object.fromEntries(
        Object.keys(patch).map((k) => [k, k === "category" ? (c.category?.name ?? null) : (c as unknown as Record<string, unknown>)[k]]),
      );
      await this.apply(ctx.userId, f, patch);
      return { before, text: `Updated ${f.kind} ${this.short(f)}: ${said.join(", ")}.` };
    }

    if (ch.amount || ch.currency) refuse("amount");
    if (ch.category) refuse("category");
    if (f.kind === "note") {
      const n = await this.notes.get(ctx.userId, f.id);
      if (ch.name) (patch.title = ch.name), said.push(`title “${clip(ch.name, 40)}”`);
      if (ch.content) (patch.content = ch.content), said.push("new text");
      if (ch.when) refuse("date");
      if (ch.status) refuse("status");
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, (n as unknown as Record<string, unknown>)[k]]));
      await this.apply(ctx.userId, f, patch);
      return { before, text: `Updated note ${this.short(f)}: ${said.join(", ")}.` };
    }
    if (f.kind === "task") {
      const t = await this.tasks.get(ctx.userId, f.id);
      if (ch.name) (patch.title = ch.name), said.push(`title “${clip(ch.name, 40)}”`);
      if (ch.when) {
        patch.due_at = this.instant(ch.when, ctx.timezone);
        said.push(`due ${this.when(patch.due_at as string, ctx.timezone)}`);
      }
      if (ch.status) (patch.status = ch.status), said.push(ch.status === "done" ? "marked done" : "reopened");
      if (ch.content) refuse("text");
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, (t as unknown as Record<string, unknown>)[k]]));
      await this.apply(ctx.userId, f, patch);
      const only = Object.keys(patch).length === 1 && ch.status;
      return { before, text: only ? `${ch.status === "done" ? "Done" : "Reopened"}: “${clip(t.title, 60)}”.` : `Updated task ${this.short(f)}: ${said.join(", ")}.` };
    }
    if (f.kind === "reminder") {
      const r = (await this.reminders.list(ctx.userId, { limit: 200 })).find((x) => x.id === f.id);
      if (!r) throw new ChangeRefused("that reminder no longer exists");
      if (ch.name) (patch.title = ch.name), said.push(`title “${clip(ch.name, 40)}”`);
      if (ch.when) {
        patch.scheduled_at = this.instant(ch.when, ctx.timezone);
        said.push(`time ${this.when(patch.scheduled_at as string, ctx.timezone)}`);
      }
      if (ch.content) refuse("text");
      if (ch.status) refuse("status");
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, (r as unknown as Record<string, unknown>)[k]]));
      await this.apply(ctx.userId, f, patch);
      return { before, text: `Updated reminder ${this.short(f)}: ${said.join(", ")}.` };
    }
    // document
    const d = (await this.documents.list(ctx.userId, undefined, undefined, 500)).find((x) => x.id === f.id);
    if (!d) throw new ChangeRefused("that document no longer exists");
    if (ch.name) (patch.title = ch.name), said.push(`name “${clip(ch.name, 40)}”`);
    if (ch.when) {
      const none = /^(?:none|no expiry|never|no date|remove)$/i.test(ch.when.trim());
      const day = none ? null : dayFromWords(ch.when, ctx.today, "future");
      if (!none && !day) throw new ChangeRefused(`I couldn't tell which day "${clip(ch.when, 30)}" is`);
      patch.expiry_date = day;
      said.push(day ? `expires ${prettyDay(day)}` : "no expiry date");
    }
    if (ch.content) refuse("text");
    if (ch.status) refuse("status");
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, (d as unknown as Record<string, unknown>)[k]]));
    await this.apply(ctx.userId, f, patch);
    return { before, text: `Updated document ${this.short(f)}: ${said.join(", ")}.` };
  }

  /** Writes field values through the owning service, at the record's current version. */
  private async apply(userId: string, f: Found, patch: Record<string, unknown>): Promise<void> {
    if (Object.keys(patch).length === 0) throw new ChangeRefused("tell me what to change");
    switch (f.kind) {
      case "expense":
      case "income": {
        const current = f.kind === "expense" ? await this.transactions.getExpense(userId, f.id) : await this.transactions.getIncome(userId, f.id);
        await this.transactions.update(userId, f.kind, f.id, { version: current.version, ...patch } as never);
        return;
      }
      case "note":
        await this.notes.update(userId, f.id, { version: (await this.notes.get(userId, f.id)).version, ...patch } as never);
        return;
      case "task":
        await this.tasks.update(userId, f.id, { version: (await this.tasks.get(userId, f.id)).version, ...patch } as never);
        return;
      case "reminder": {
        const r = (await this.reminders.list(userId, { limit: 200 })).find((x) => x.id === f.id);
        if (!r) throw new ChangeRefused("that reminder no longer exists");
        await this.reminders.update(userId, f.id, { version: r.version, ...patch } as never);
        return;
      }
      case "document":
        await this.documents.update(userId, f.id, patch as never);
        return;
    }
  }

  private instant(words: string, timezone: string): string {
    const res = resolveDateExpression(words, Date.now(), timezone);
    if (res.kind === "ambiguous") throw new ChangeRefused(`${res.reason} Say the day and time, for example "friday 5pm"`);
    if (res.kind !== "resolved") throw new ChangeRefused(`I couldn't work out when "${clip(words, 30)}" is. Try "tomorrow 5pm" or "monday 9am"`);
    return new Date(res.instant).toISOString();
  }

  private when(iso: string, timeZone: string): string {
    return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  }

  private short(f: Found): string {
    return `“${clip(f.label.split(" · ")[0]!, 50)}”`;
  }

  private verbOf(a: ChangeAction): string {
    return { "item.delete": "Delete", "item.update": "Change", "item.restore": "Restore", "expense.confirm": "Confirm" }[a.type];
  }

  private async categoryName(userId: string, kind: "expense" | "income", wanted: string): Promise<string | undefined> {
    const row = (await this.pool.query<{ name: string }>("SELECT name FROM categories WHERE user_id = $1 AND kind = $2 AND archived_at IS NULL AND lower(name) = lower($3)", [userId, kind, wanted.trim()])).rows[0];
    return row?.name;
  }
}

interface Row {
  id: string;
  name: string;
  exact: string;
  day: string;
  amount_minor?: string;
  currency?: string;
  status?: string;
}
