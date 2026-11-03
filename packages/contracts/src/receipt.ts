import { z } from "zod";
import { CURRENCY_EXPONENTS, currencyCodeSchema, normalizeCurrencyText, parseAmountText } from "./money";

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

/** Quantity as models send it: a number, a numeric string, or null. Anything unusable means one. */
const looseQuantity = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => {
    const n = typeof v === "string" ? Number(v.replace(",", ".")) : v;
    return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 1;
  });

/** An amount exactly as printed ("45,256"). Numbers are accepted and stringified, but the prompt asks for strings. */
const printedAmount = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => (v == null || (typeof v === "string" && v.trim() === "") ? null : String(v)));

/**
 * What a vision model returns: every amount as printed text. Models misread separators when asked for numbers
 * ("45,256" became 45.256), so the server converts text to minor units itself with {@link parseAmountText}.
 */
export const receiptModelOutputSchema = z.object({
  merchant: z.string().min(1).nullish().transform((v) => v ?? null),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v ?? null),
  currency: z.string().nullish().transform((v) => normalizeCurrencyText(v)),
  subtotal: printedAmount,
  tax: printedAmount,
  discount: printedAmount,
  total: printedAmount,
  payment_method: z.string().nullish().transform((v) => v ?? null),
  category: z.string().nullish().transform((v) => v ?? null),
  items: z
    .array(z.object({ name: z.string().min(1), quantity: looseQuantity, unit_price: printedAmount, total: printedAmount }))
    .default([]),
  confidence: receiptExtractionSchema.shape.confidence.default({}),
  warnings: z.array(z.string()).default([]),
});

export type ReceiptModelOutput = z.infer<typeof receiptModelOutputSchema>;

/**
 * Converts the model's printed amounts to minor units. An amount that cannot be read becomes null (a missing total
 * fails the receipt); one that could be read two ways keeps its most likely value but caps the total's confidence,
 * so the record goes to review instead of being saved silently.
 */
export function toReceiptExtraction(raw: ReceiptModelOutput, fallbackCurrency: string): ReceiptExtraction {
  const exponent = CURRENCY_EXPONENTS[raw.currency ?? fallbackCurrency] ?? 2;
  const warnings = [...raw.warnings];
  let ambiguousTotal = false;

  const read = (text: string | null, field: string): number | null => {
    if (text == null) return null;
    const parsed = parseAmountText(text, exponent);
    if (!parsed) {
      warnings.push(`amount_unreadable:${field}`);
      return null;
    }
    if (parsed.ambiguous) {
      warnings.push(`amount_ambiguous:${field}`);
      if (field === "total" || field === "subtotal") ambiguousTotal = true;
    }
    return parsed.minor;
  };

  const out = {
    merchant: raw.merchant,
    transaction_date: raw.transaction_date,
    currency: raw.currency,
    subtotal_minor: read(raw.subtotal, "subtotal"),
    tax_minor: read(raw.tax, "tax"),
    discount_minor: read(raw.discount, "discount"),
    total_minor: read(raw.total, "total"),
    payment_method: raw.payment_method,
    category: raw.category,
    items: raw.items.map((i) => ({ name: i.name, quantity: i.quantity, unit_price_minor: read(i.unit_price, "item"), total_minor: read(i.total, "item") })),
    confidence: { ...raw.confidence },
    warnings,
  };
  if (ambiguousTotal) out.confidence.total = Math.min(out.confidence.total, 0.5);
  return receiptExtractionSchema.parse(out);
}
