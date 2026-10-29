import { z } from "zod";
import { currencyCodeSchema } from "./money";

const minor = z.number().int().nonnegative().safe();
const confidence = z.number().min(0).max(1);

/** What the AI adapter must return for a receipt image. Unknown values are null, never invented. */
export const receiptExtractionSchema = z.object({
  merchant: z.string().min(1).nullable(),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  currency: currencyCodeSchema.nullable(),
  subtotal_minor: minor.nullable(),
  tax_minor: minor.nullable(),
  discount_minor: minor.nullable(),
  total_minor: minor.nullable(),
  payment_method: z.string().nullable(),
  category: z.string().nullable(),
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        quantity: z.number().positive().default(1),
        unit_price_minor: minor.nullable(),
        total_minor: minor.nullable(),
      }),
    )
    .default([]),
  confidence: z.object({
    merchant: confidence.default(0),
    transaction_date: confidence.default(0),
    currency: confidence.default(0),
    total: confidence.default(0),
  }),
  warnings: z.array(z.string()).default([]),
});

export type ReceiptExtraction = z.infer<typeof receiptExtractionSchema>;
