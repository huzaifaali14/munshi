import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { receiptExtractionSchema, type ReceiptExtraction } from "@munshi/contracts";
import { daysBetween, evaluateReceipt, reconciliationWarnings, type PolicyContext } from "./receipt-policy";

const good: ReceiptExtraction = receiptExtractionSchema.parse({
  merchant: "Carrefour",
  transaction_date: "2026-10-29",
  currency: "PKR",
  subtotal_minor: 420000,
  tax_minor: 5000,
  discount_minor: 0,
  total_minor: 425000,
  payment_method: null,
  category: "Groceries",
  items: [{ name: "Rice", quantity: 1, unit_price_minor: 420000, total_minor: 420000 }],
  confidence: { merchant: 0.98, transaction_date: 0.96, currency: 0.99, total: 0.99 },
  warnings: [],
});

const ctx: PolicyContext = { today: "2026-10-30", exponent: 2, sameImageSeen: false, similarTransactionId: null };
const withX = (patch: Record<string, unknown>) => ({ ...good, ...patch }) as ReceiptExtraction;

describe("evaluateReceipt", () => {
  it("auto-saves a clean, reconciling receipt", () => {
    assert.deepEqual(evaluateReceipt(good, ctx), { outcome: "auto", reasons: [] });
  });

  it("fails without a usable total or with an unsupported currency", () => {
    assert.deepEqual(evaluateReceipt(withX({ total_minor: null }), ctx).reasons, ["missing_total"]);
    assert.equal(evaluateReceipt(withX({ total_minor: 0 }), ctx).outcome, "failed");
    assert.deepEqual(evaluateReceipt(withX({ currency: "XYZ" }), { ...ctx, exponent: null }).reasons, ["unsupported_currency"]);
    assert.equal(evaluateReceipt(withX({ warnings: ["unreadable"] }), ctx).outcome, "failed");
  });

  it("sends low-confidence totals to review instead of saving silently", () => {
    const d = evaluateReceipt(withX({ confidence: { ...good.confidence, total: 0.7 } }), ctx);
    assert.equal(d.outcome, "review");
    assert.deepEqual(d.reasons, ["total_low_confidence"]);
  });

  it("flags missing currency, date and merchant", () => {
    const d = evaluateReceipt(withX({ currency: null, transaction_date: null, merchant: null }), ctx);
    assert.deepEqual(d.reasons, ["currency_missing", "date_missing", "merchant_missing"]);
  });

  it("flags implausible dates", () => {
    assert.deepEqual(evaluateReceipt(withX({ transaction_date: "2026-12-01" }), ctx).reasons, ["date_out_of_range"]);
    assert.deepEqual(evaluateReceipt(withX({ transaction_date: "2020-01-01" }), ctx).reasons, ["date_out_of_range"]);
    assert.equal(evaluateReceipt(withX({ transaction_date: "2026-10-31" }), ctx).outcome, "auto"); // one day ahead is allowed
  });

  it("flags totals that do not reconcile", () => {
    const d = evaluateReceipt(withX({ total_minor: 500000 }), ctx);
    assert.equal(d.outcome, "review");
    assert.ok(d.reasons.includes("total_does_not_reconcile"));
  });

  it("flags duplicates but never merges them", () => {
    const d = evaluateReceipt(good, { ...ctx, sameImageSeen: true, similarTransactionId: "abc" });
    assert.deepEqual(d.reasons, ["duplicate_image", "possible_duplicate"]);
  });

  it("respects blocking warnings from the model", () => {
    assert.deepEqual(evaluateReceipt(withX({ warnings: ["handwritten_total"] }), ctx).reasons, ["model_handwritten_total"]);
  });
});

describe("reconciliation", () => {
  it("allows rounding within tolerance", () => {
    // items 420000 vs subtotal 420500, subtotal + tax 425500 vs total 425000: both within 1% (4250)
    assert.deepEqual(reconciliationWarnings(withX({ subtotal_minor: 420500 }), 2, 0.01), []);
    assert.deepEqual(reconciliationWarnings(withX({ subtotal_minor: 410000 }), 2, 0.01), ["items_do_not_sum_to_subtotal", "total_does_not_reconcile"]);
  });

  it("subtracts discounts", () => {
    const x = withX({ subtotal_minor: 430000, tax_minor: 5000, discount_minor: 10000, total_minor: 425000, items: [] });
    assert.deepEqual(reconciliationWarnings(x, 2, 0.01), []);
  });

  it("detects items that do not add up to the subtotal", () => {
    const x = withX({ items: [{ name: "a", quantity: 1, unit_price_minor: 1000, total_minor: 1000 }] });
    assert.deepEqual(reconciliationWarnings(x, 2, 0.01), ["items_do_not_sum_to_subtotal"]);
  });

  it("skips checks when information is missing", () => {
    assert.deepEqual(reconciliationWarnings(withX({ subtotal_minor: null, tax_minor: null, items: [] }), 2, 0.01), []);
  });
});

describe("daysBetween", () => {
  it("counts calendar days across month boundaries", () => {
    assert.equal(daysBetween("2026-10-29", "2026-11-02"), 4);
    assert.equal(daysBetween("2026-11-02", "2026-10-29"), -4);
  });
});
