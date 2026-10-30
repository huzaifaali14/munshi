import { z } from "zod";
import { currencyCodeSchema, minorAmountSchema } from "./money";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const expenseDraftSchema = z.object({
  merchant: z.string().min(1).nullable(),
  transaction_date: isoDate.nullable(),
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
  category: z.string().nullable(),
  payment_method: z.string().nullable(),
});

export const incomeDraftSchema = z.object({
  source: z.string().min(1),
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
  received_on: isoDate.nullable(),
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

export const documentDraftSchema = z.object({
  title: z.string().nullable().optional(),
});

export const queryDraftSchema = z.object({
  operation: z.enum(["summary", "category_totals", "search", "list_transactions"]),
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
  z.object({ type: z.literal("document.save"), payload: documentDraftSchema }),
  z.object({ type: z.literal("query"), payload: queryDraftSchema }),
  z.object({ type: z.literal("clarify"), payload: clarificationDraftSchema }),
]);

export const routerResultSchema = z.object({
  actions: z.array(intentActionSchema),
  needs_clarification: z.boolean(),
});

export type IntentAction = z.infer<typeof intentActionSchema>;
export type RouterResult = z.infer<typeof routerResultSchema>;
