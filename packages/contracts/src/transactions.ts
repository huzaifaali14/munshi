import { z } from "zod";
import { currencyCodeSchema, minorAmountSchema } from "./money";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "invalid date");

const uuid = z.string().uuid();
const paymentStatus = z.enum(["paid", "unpaid", "partial"]);
const txStatus = z.enum(["posted", "pending_review", "void"]);

const categoryRef = z.object({ id: uuid, name: z.string() });

// ---------- requests ----------

export const expenseCreateSchema = z.object({
  merchant: z.string().trim().min(1).max(200),
  transaction_date: isoDate,
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
  /** Either an id, or the name of one of the user's categories. */
  category_id: uuid.nullable().optional(),
  category: z.string().trim().min(1).max(100).nullable().optional(),
  payment_method: z.string().trim().max(50).nullable().optional(),
  payment_status: paymentStatus.nullable().optional(),
  source: z.literal("manual").optional(),
});

export const expenseUpdateSchema = expenseCreateSchema
  .omit({ source: true })
  .partial()
  .extend({ version: z.number().int().positive() });

export const incomeCreateSchema = z.object({
  source: z.string().trim().min(1).max(200),
  received_on: isoDate,
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
  category_id: uuid.nullable().optional(),
  category: z.string().trim().min(1).max(100).nullable().optional(),
});

export const incomeUpdateSchema = incomeCreateSchema.partial().extend({ version: z.number().int().positive() });

export const transactionListQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  status: txStatus.optional(),
  category_id: uuid.optional(),
  currency: currencyCodeSchema.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});

// ---------- responses ----------

export const expenseSchema = z.object({
  id: uuid,
  merchant: z.string().nullable(),
  transaction_date: isoDate,
  amount_minor: z.number().int(),
  currency: currencyCodeSchema,
  category: categoryRef.nullable(),
  payment_method: z.string().nullable(),
  payment_status: paymentStatus.nullable(),
  status: txStatus,
  source: z.string(),
  review_reasons: z.array(z.string()),
  receipt_id: uuid.nullable(),
  version: z.number().int(),
  created_at: z.string(),
});

export const expenseDetailSchema = expenseSchema.extend({
  items: z.array(
    z.object({
      description: z.string(),
      quantity: z.number(),
      unit_price_minor: z.number().int().nullable(),
      total_minor: z.number().int(),
    }),
  ),
});

export const incomeSchema = z.object({
  id: uuid,
  source: z.string().nullable(),
  received_on: isoDate,
  amount_minor: z.number().int(),
  currency: currencyCodeSchema,
  category: categoryRef.nullable(),
  status: txStatus,
  version: z.number().int(),
  created_at: z.string(),
});

export const categorySchema = z.object({ id: uuid, name: z.string(), kind: z.enum(["expense", "income"]) });

export const categoryListSchema = z.array(categorySchema);

export const pageSchema = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), next_cursor: z.string().nullable() });

export type ExpenseCreate = z.infer<typeof expenseCreateSchema>;
export type ExpenseUpdate = z.infer<typeof expenseUpdateSchema>;
export type IncomeCreate = z.infer<typeof incomeCreateSchema>;
export type IncomeUpdate = z.infer<typeof incomeUpdateSchema>;
export type TransactionListQuery = z.infer<typeof transactionListQuerySchema>;
export type Expense = z.infer<typeof expenseSchema>;
export type ExpenseDetail = z.infer<typeof expenseDetailSchema>;
export type Income = z.infer<typeof incomeSchema>;
export type Category = z.infer<typeof categorySchema>;

// ---------- recurring transactions ----------

/** Only FREQ and INTERVAL are supported, e.g. "FREQ=MONTHLY" or "FREQ=WEEKLY;INTERVAL=2". */
export const recurrenceRuleSchema = z.string().regex(/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;INTERVAL=\d{1,3})?$/);

export const recurringCreateSchema = z.object({
  type: z.enum(["income", "expense"]),
  label: z.string().trim().min(1).max(200),
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
  category: z.string().trim().min(1).max(100).nullable().optional(),
  rrule: recurrenceRuleSchema,
  /** First occurrence, a calendar date in the user's time zone. */
  start_on: isoDate,
});

export const recurringUpdateSchema = z.object({ active: z.boolean() });

export const recurringSchema = z.object({
  id: uuid,
  type: z.enum(["income", "expense"]),
  label: z.string(),
  amount_minor: z.number().int(),
  currency: currencyCodeSchema,
  category: z.string().nullable(),
  rrule: z.string(),
  next_run_on: isoDate,
  active: z.boolean(),
});

export const recurringListSchema = z.array(recurringSchema);

export type RecurringCreate = z.infer<typeof recurringCreateSchema>;
export type Recurring = z.infer<typeof recurringSchema>;
