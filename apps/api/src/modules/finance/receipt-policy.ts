import type { ReceiptExtraction } from "@munshi/contracts";

/**
 * Auto-save thresholds. Placeholders until calibrated against a labeled receipt set
 * (per-field precision, not model self-reported confidence alone).
 */
export interface PolicyConfig {
  totalMinConfidence: number;
  currencyMinConfidence: number;
  dateMinConfidence: number;
  merchantMinConfidence: number;
  /** Relative tolerance for reconciliation; at least one major currency unit is always allowed. */
  tolerancePct: number;
  maxPastDays: number;
  maxFutureDays: number;
}

export const DEFAULT_POLICY: PolicyConfig = {
  totalMinConfidence: 0.95,
  currencyMinConfidence: 0.9,
  dateMinConfidence: 0.85,
  merchantMinConfidence: 0.8,
  tolerancePct: 0.01,
  maxPastDays: 730,
  maxFutureDays: 1,
};

export interface PolicyContext {
  /** Calendar date in the user's time zone, YYYY-MM-DD. */
  today: string;
  /** null when the extracted currency is not in the currencies table. */
  exponent: number | null;
  sameImageSeen: boolean;
  similarTransactionId: string | null;
}

export type ReceiptOutcome = "auto" | "review" | "failed";

export interface ReceiptDecision {
  outcome: ReceiptOutcome;
  reasons: string[];
}

const BLOCKING_MODEL_WARNINGS = new Set(["unreadable", "multiple_receipts", "handwritten_total", "partial_receipt"]);

export function daysBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = toIso.split("-").map(Number) as [number, number, number];
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

export function reconciliationWarnings(x: ReceiptExtraction, exponent: number, tolerancePct: number): string[] {
  const warnings: string[] = [];
  if (x.total_minor == null) return warnings;
  const tolerance = Math.max(Math.round(x.total_minor * tolerancePct), 10 ** exponent);

  const itemTotals = x.items.map((i) => i.total_minor);
  const itemsSum = itemTotals.length > 0 && itemTotals.every((t): t is number => t != null) ? itemTotals.reduce((a, b) => a + b, 0) : null;

  if (x.subtotal_minor != null && itemsSum != null && Math.abs(itemsSum - x.subtotal_minor) > tolerance) {
    warnings.push("items_do_not_sum_to_subtotal");
  }
  if (x.subtotal_minor != null && x.tax_minor != null) {
    const expected = x.subtotal_minor + x.tax_minor - (x.discount_minor ?? 0);
    if (Math.abs(expected - x.total_minor) > tolerance) warnings.push("total_does_not_reconcile");
  }
  return warnings;
}

export function evaluateReceipt(x: ReceiptExtraction, ctx: PolicyContext, cfg: PolicyConfig = DEFAULT_POLICY): ReceiptDecision {
  const failed = (...reasons: string[]): ReceiptDecision => ({ outcome: "failed", reasons });

  // Cannot create a financial record at all.
  if (x.warnings.includes("unreadable")) return failed("unreadable");
  if (x.total_minor == null || x.total_minor <= 0) return failed("missing_total");
  if (x.currency != null && ctx.exponent == null) return failed("unsupported_currency");

  const reasons: string[] = [];
  const c = x.confidence;

  if (x.currency == null) reasons.push("currency_missing");
  else if (c.currency < cfg.currencyMinConfidence) reasons.push("currency_low_confidence");
  if (c.total < cfg.totalMinConfidence) reasons.push("total_low_confidence");

  if (x.transaction_date == null) reasons.push("date_missing");
  else {
    if (c.transaction_date < cfg.dateMinConfidence) reasons.push("date_low_confidence");
    const age = daysBetween(x.transaction_date, ctx.today);
    if (age < -cfg.maxFutureDays || age > cfg.maxPastDays) reasons.push("date_out_of_range");
  }

  if (x.merchant == null) reasons.push("merchant_missing");
  else if (c.merchant < cfg.merchantMinConfidence) reasons.push("merchant_low_confidence");

  if (ctx.exponent != null) reasons.push(...reconciliationWarnings(x, ctx.exponent, cfg.tolerancePct));
  for (const w of x.warnings) if (BLOCKING_MODEL_WARNINGS.has(w)) reasons.push(`model_${w}`);

  if (ctx.sameImageSeen) reasons.push("duplicate_image");
  if (ctx.similarTransactionId) reasons.push("possible_duplicate");

  return { outcome: reasons.length === 0 ? "auto" : "review", reasons };
}
