import { z } from "zod";
import { currencyCodeSchema, minorAmountSchema } from "./money";

const uuid = z.string().uuid();
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "invalid date");

// ---------- reports ----------

export const reportRangeQuerySchema = z
  .object({ from: isoDate.optional(), to: isoDate.optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, "from must not be after to");

export const trendsQuerySchema = z.object({ months: z.coerce.number().int().min(1).max(24).default(6) });

/** One currency is never added to another: every figure is per currency. */
export const currencySummarySchema = z.object({
  currency: currencyCodeSchema,
  income_minor: z.number().int(),
  expense_minor: z.number().int(),
  refund_minor: z.number().int(),
  /** expenses minus refunds */
  net_expense_minor: z.number().int(),
  /** income minus net expenses */
  net_flow_minor: z.number().int(),
  transaction_count: z.number().int(),
});

export const summaryReportSchema = z.object({
  from: isoDate,
  to: isoDate,
  /** Only posted records are counted. Records awaiting review are reported separately, never mixed in. */
  currencies: z.array(currencySummarySchema),
  pending_review_count: z.number().int(),
});

export const categoryTotalSchema = z.object({
  category: z.object({ id: uuid, name: z.string() }).nullable(),
  currency: currencyCodeSchema,
  total_minor: z.number().int(),
  transaction_count: z.number().int(),
});

export const categoriesReportSchema = z.object({ from: isoDate, to: isoDate, items: z.array(categoryTotalSchema) });

export const trendPointSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  currency: currencyCodeSchema,
  income_minor: z.number().int(),
  net_expense_minor: z.number().int(),
});

export const trendsReportSchema = z.object({ items: z.array(trendPointSchema) });

// ---------- budgets ----------

export const budgetCreateSchema = z
  .object({
    category_id: uuid,
    period_start: isoDate,
    period_end: isoDate,
    limit_minor: minorAmountSchema,
    currency: currencyCodeSchema,
  })
  .refine((v) => v.period_start <= v.period_end, "period_start must not be after period_end");

export const budgetUpdateSchema = z.object({
  period_start: isoDate.optional(),
  period_end: isoDate.optional(),
  limit_minor: minorAmountSchema.optional(),
  version: z.number().int().positive(),
});

export const budgetSchema = z.object({
  id: uuid,
  category: z.object({ id: uuid, name: z.string() }),
  period_start: isoDate,
  period_end: isoDate,
  limit_minor: z.number().int(),
  currency: currencyCodeSchema,
  spent_minor: z.number().int(),
  remaining_minor: z.number().int(),
  /** spent / limit, e.g. 0.82; above 1 means over budget */
  utilization: z.number(),
  version: z.number().int(),
});

// ---------- savings goals ----------

export const savingsGoalCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  target_minor: minorAmountSchema,
  currency: currencyCodeSchema,
  target_date: isoDate.nullable().optional(),
});

export const savingsGoalUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  target_minor: minorAmountSchema.optional(),
  target_date: isoDate.nullable().optional(),
  status: z.enum(["active", "achieved", "cancelled"]).optional(),
  version: z.number().int().positive(),
});

/** Positive = money set aside, negative = withdrawn. The app only tracks; it never holds or moves money. */
export const savingsContributionSchema = z.object({
  amount_minor: z.number().int().safe().refine((n) => n !== 0, "amount must not be zero"),
  contributed_on: isoDate,
});

export const savingsGoalSchema = z.object({
  id: uuid,
  name: z.string(),
  target_minor: z.number().int(),
  currency: currencyCodeSchema,
  target_date: isoDate.nullable(),
  status: z.enum(["active", "achieved", "cancelled"]),
  saved_minor: z.number().int(),
  progress: z.number(),
  version: z.number().int(),
});

export type ReportRangeQuery = z.infer<typeof reportRangeQuerySchema>;
export type SummaryReport = z.infer<typeof summaryReportSchema>;
export type CurrencySummary = z.infer<typeof currencySummarySchema>;
export type CategoriesReport = z.infer<typeof categoriesReportSchema>;
export type TrendsReport = z.infer<typeof trendsReportSchema>;
export type BudgetCreate = z.infer<typeof budgetCreateSchema>;
export type BudgetUpdate = z.infer<typeof budgetUpdateSchema>;
export type Budget = z.infer<typeof budgetSchema>;
export type SavingsGoalCreate = z.infer<typeof savingsGoalCreateSchema>;
export type SavingsGoalUpdate = z.infer<typeof savingsGoalUpdateSchema>;
export type SavingsContribution = z.infer<typeof savingsContributionSchema>;
export type SavingsGoal = z.infer<typeof savingsGoalSchema>;

export const budgetListSchema = z.array(budgetSchema);
export const savingsGoalListSchema = z.array(savingsGoalSchema);
