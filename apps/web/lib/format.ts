export function formatDate(iso: string): string {
  // Dates are calendar dates, not instants: format in UTC so they never shift a day.
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
}

export const REVIEW_REASONS: Record<string, string> = {
  currency_missing: "Currency not found",
  currency_low_confidence: "Unsure about the currency",
  total_low_confidence: "Unsure about the total",
  date_missing: "Date not found",
  date_low_confidence: "Unsure about the date",
  date_out_of_range: "Date looks unusual",
  merchant_missing: "Merchant not found",
  merchant_low_confidence: "Unsure about the merchant",
  items_do_not_sum_to_subtotal: "Items don't add up to the subtotal",
  total_does_not_reconcile: "Total doesn't match subtotal and tax",
  duplicate_image: "This exact photo was already sent",
  possible_duplicate: "Looks like an existing expense",
  model_unreadable: "Receipt was hard to read",
  model_multiple_receipts: "Photo may contain several receipts",
  model_handwritten_total: "Total looks handwritten",
  model_partial_receipt: "Receipt looks cut off",
};

export const STATUS_LABEL = { posted: "Posted", pending_review: "Needs review", void: "Void" } as const;
