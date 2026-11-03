import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RouterResult } from "@munshi/contracts";
import { amountsInText, guardAmounts } from "./amount-guard";

const expense = (amount_minor: number, currency = "PKR"): RouterResult => ({
  actions: [{ type: "expense.create", payload: { merchant: "x", transaction_date: null, amount_minor, currency, category: null, payment_method: null } }],
  needs_clarification: false,
});

describe("amountsInText", () => {
  it("finds written amounts with separators and suffixes", () => {
    assert.deepEqual(amountsInText("paid 45,256 for rent on the 5th", 2), { amounts: [4525600, 500], marked: true });
    assert.deepEqual(amountsInText("received 2.5 lakh from salary", 2), { amounts: [25000000], marked: true });
    assert.deepEqual(amountsInText("spent 5k on 3 coffees", 2), { amounts: [500000, 300], marked: true });
  });

  it("does not mark plain numbers, spoken amounts, dates or times", () => {
    assert.equal(amountsInText("spent 500 on lunch on 12 March 2026", 2).marked, false);
    assert.equal(amountsInText("three thousand rupees at the bakery", 2).amounts.length, 0);
    assert.equal(amountsInText("meet on 12.03.2026", 2).marked, false);
  });
});

describe("guardAmounts", () => {
  it("lets through an amount that matches what was written", () => {
    const r = expense(4525600);
    assert.equal(guardAmounts("paid 45,256 for rent", r), r);
  });

  it("asks instead of saving when the model misread 45,256 as 45.256", () => {
    const out = guardAmounts("paid 45,256 for rent", expense(4526));
    assert.equal(out.needs_clarification, true);
    assert.equal(out.actions[0]!.type, "clarify");
    assert.match(JSON.stringify(out.actions[0]), /45,256\.00/);
  });

  it("cannot check a spoken amount and does not block it", () => {
    const r = expense(300000);
    assert.equal(guardAmounts("Three thousand rupees at Jalal Sons Bakery.", r), r);
  });

  it("does not trip on other numbers in the message when the amount matches one of them", () => {
    const r = expense(50000);
    assert.equal(guardAmounts("spent 500 on lunch on 12 March 2026", r), r);
  });

  it("leaves non-money actions alone", () => {
    const r: RouterResult = { actions: [{ type: "note.create", payload: { content: "call 0300-1234567" } }], needs_clarification: false };
    assert.equal(guardAmounts("note call 0300-1234567", r), r);
  });
});
