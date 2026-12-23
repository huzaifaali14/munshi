import { z } from "zod";
import { currencyCodeSchema, minorAmountSchema } from "./money";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Models often omit a field they mean as null. Treat a missing key and an explicit null the same. */
const orNull = <T extends z.ZodTypeAny>(schema: T) => schema.nullish().transform((v): z.infer<T> | null => v ?? null);

export const expenseDraftSchema = z.object({
  merchant: orNull(z.string().min(1)),
  transaction_date: orNull(isoDate),
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
  category: orNull(z.string()),
  payment_method: orNull(z.string()),
});

export const incomeDraftSchema = z.object({
  source: z.string().min(1),
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
  received_on: orNull(isoDate),
});

export const noteDraftSchema = z.object({
  content: z.string().min(1),
  title: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
});

export const taskDraftSchema = z.object({
  title: z.string().min(1),
  due_expression: z.string().nullable().optional(),
});

export const reminderDraftSchema = z.object({
  title: z.string().min(1),
  date_expression: z.string().min(1),
  /** Subset of RRULE, e.g. "FREQ=WEEKLY". The model proposes it; the server validates it. */
  recurrence_rule: z.string().nullable().optional(),
});

/** Changes the category of the expense saved from the user's latest receipt. The server picks that expense, never the model. */
export const recategorizeDraftSchema = z.object({
  category: z.string().trim().min(1).max(100),
});

/** Sends one of the user's saved documents back to them on WhatsApp. `query` is their words for it; the server picks the file. */
export const documentSendDraftSchema = z.object({
  query: z.string().trim().min(1).max(200),
  /** The document the user picked from a list. Set only by the server, never by the model. */
  ids: z.array(z.string().uuid()).max(1).optional(),
});

export const documentDraftSchema = z.object({
  title: z.string().nullable().optional(),
});

export const ITEM_KINDS = ["expense", "income", "note", "task", "reminder", "document"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** How the user described the item(s). The server searches only that user's records; the model never picks an id. */
export const itemMatchSchema = z.object({
  kind: z.enum(ITEM_KINDS),
  /** The user's words for it ("fridge warranty", "lunch at Cafe Flo"). Empty only together with `all`. */
  query: z.string().trim().max(200).default(""),
  /** An amount the user gave to tell expenses apart, as written ("1,250"). */
  amount: z.string().trim().max(40).nullish(),
  /** When it happened, in the user's words ("yesterday", "last week"), for expenses and income. */
  period: z.string().trim().max(40).nullish(),
  /** The user asked for every match ("delete all ..."). Several matches are then confirmed with "yes" first. */
  all: z.boolean().default(false),
  /** Set by the server only, after the user picked from a list or confirmed. Never taken from a model. */
  ids: z.array(z.string().uuid()).max(50).optional(),
});

/** New values, in the user's words. Only the fields the user asked to change are given. */
export const itemChangesSchema = z.object({
  /** New title, merchant (expense) or source (income). */
  name: z.string().trim().min(1).max(200).nullish(),
  amount: z.string().trim().max(40).nullish(),
  currency: z.string().trim().max(20).nullish(),
  /** A date or time in the user's words: an expense's date, a task's due date, a reminder's time, a document's expiry. */
  when: z.string().trim().max(60).nullish(),
  category: z.string().trim().max(100).nullish(),
  /** A note's new text. */
  content: z.string().trim().min(1).max(5000).nullish(),
  /** Notes only: text added at the end, keeping what is there. */
  append: z.string().trim().min(1).max(2000).nullish(),
  /** Tasks only. */
  status: z.enum(["done", "open"]).nullish(),
});

export const QUERY_OPERATIONS = ["summary", "category_totals", "search", "list_transactions", "top_transactions", "top_merchants", "top_items", "stats", "report", "convert"] as const;

export const QUERY_PERIODS = ["today", "yesterday", "this_week", "last_week", "last_7_days", "last_30_days", "this_month", "last_month", "this_year", "last_year", "all_time"] as const;

/** Parameters the analytics queries accept. Unknown keys are ignored; wrong types are rejected, never guessed at. */
export const analyticsParamsSchema = z.object({
  period: z.enum(QUERY_PERIODS).default("this_month"),
  from: isoDate.optional(),
  to: isoDate.optional(),
  type: z.enum(["expense", "income"]).default("expense"),
  category: z.string().trim().min(1).max(80).optional(),
  merchant: z.string().trim().min(1).max(80).optional(),
  limit: z.coerce.number().int().min(1).max(10).default(5),
  /** For merchant and item rankings: by money spent (default) or by how many times they appear. */
  rank: z.enum(["total", "count"]).default("total"),
  /** Also express totals in this currency, using current exchange rates. */
  convert_to: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((v) => v.toUpperCase()).optional(),
});
/** A currency conversion. `amount` is text as written ("45,256", "2.5k"); the server reads it, never the model. */
export const convertParamsSchema = z.object({
  amount: z.union([z.string(), z.number()]).default("1").transform(String),
  from: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((v) => v.toUpperCase()),
  to: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((v) => v.toUpperCase()),
});

export type AnalyticsParams = z.infer<typeof analyticsParamsSchema>;

export const queryDraftSchema = z.object({
  operation: z.enum(QUERY_OPERATIONS),
  params: z.record(z.unknown()).default({}),
});

export const clarificationDraftSchema = z.object({
  question: z.string().min(1),
});

/** Allowlisted actions the model may propose. The server validates and executes them. */
export const intentActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("expense.create"), payload: expenseDraftSchema }),
  z.object({ type: z.literal("income.create"), payload: incomeDraftSchema }),
  z.object({ type: z.literal("note.create"), payload: noteDraftSchema }),
  z.object({ type: z.literal("task.create"), payload: taskDraftSchema }),
  z.object({ type: z.literal("reminder.create"), payload: reminderDraftSchema }),
  z.object({ type: z.literal("expense.recategorize"), payload: recategorizeDraftSchema }),
  z.object({ type: z.literal("document.save"), payload: documentDraftSchema }),
  z.object({ type: z.literal("document.send"), payload: documentSendDraftSchema }),
  z.object({ type: z.literal("item.delete"), payload: itemMatchSchema }),
  z.object({ type: z.literal("item.update"), payload: itemMatchSchema.extend({ changes: itemChangesSchema }) }),
  /** Brings back something deleted in the last 30 days. */
  z.object({ type: z.literal("item.restore"), payload: itemMatchSchema }),
  /** Accepts an expense waiting for review, optionally with corrections. Without a query: the most recent one. */
  z.object({ type: z.literal("expense.confirm"), payload: itemMatchSchema.extend({ kind: z.literal("expense").default("expense"), changes: itemChangesSchema.optional() }) }),
  z.object({ type: z.literal("query"), payload: queryDraftSchema }),
  z.object({ type: z.literal("clarify"), payload: clarificationDraftSchema }),
]);

export const routerResultSchema = z.object({
  actions: z.array(intentActionSchema),
  needs_clarification: z.boolean().default(false),
});

export type IntentAction = z.infer<typeof intentActionSchema>;
export type ItemMatch = z.infer<typeof itemMatchSchema>;
export type ItemChanges = z.infer<typeof itemChangesSchema>;
/** Actions that change saved records. Only the agent's own tool calls and the user's replies can produce them. */
export const CHANGE_ACTIONS = new Set(["item.delete", "item.update", "item.restore", "expense.confirm"]);
export type RouterResult = z.infer<typeof routerResultSchema>;
