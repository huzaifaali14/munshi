import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { routerResultSchema, type IntentAction } from "@munshi/contracts";
import { routeByRules, shiftDecimal, splitCategory, splitDay } from "./rule-router";
import type { RouterInput } from "./router";

const route = (text: string) => {
  const input: RouterInput = { text, today: "2026-10-30", timezone: "Asia/Karachi", defaultCurrency: "PKR", expenseCategories: [], incomeCategories: [] };
  const result = routeByRules(input);
  assert.ok(routerResultSchema.safeParse(result).success, `invalid contract output for "${text}"`);
  return result;
};
const only = (text: string): IntentAction => {
  const r = route(text);
  assert.equal(r.actions.length, 1, text);
  return r.actions[0]!;
};

describe("shiftDecimal", () => {
  it("shifts without floating point", () => {
    assert.equal(shiftDecimal("1.1", 3), "1100");
    assert.equal(shiftDecimal("2.5", 5), "250000");
    assert.equal(shiftDecimal("0.07", 2), "7");
    assert.equal(shiftDecimal("1.2345", 2), "123.45");
  });
});

describe("routeByRules", () => {
  it("notes and tasks", () => {
    assert.deepEqual(only("note: my next review is in December"), { type: "note.create", payload: { content: "my next review is in December" } });
    assert.deepEqual(only("Note buy milk"), { type: "note.create", payload: { content: "buy milk" } });
    assert.deepEqual(only("todo: submit the report"), { type: "task.create", payload: { title: "submit the report" } });
  });

  it("reminders in both word orders, with recurrence", () => {
    assert.deepEqual(only("remind me tomorrow 5pm to call Sam"), {
      type: "reminder.create",
      payload: { title: "call Sam", date_expression: "tomorrow 5pm", recurrence_rule: null },
    });
    assert.deepEqual(only("remind me to submit the report on monday"), {
      type: "reminder.create",
      payload: { title: "submit the report", date_expression: "on monday", recurrence_rule: null },
    });
    const weekly = only("remind me every week on monday 9am to review budget");
    assert.equal((weekly as { payload: { recurrence_rule: string } }).payload.recurrence_rule, "FREQ=WEEKLY");
    assert.equal(only("remind me in 2 hours to stretch").type, "reminder.create");
  });

  it("leaves lists of tasks to the agent", () => {
    for (const t of ["tasks", "todos", "todo list", "tasks for today", "task list", "summary of my notes"]) assert.equal(route(t).needs_clarification, true, t);
    assert.equal(only("task buy milk").type, "task.create");
    assert.deepEqual(only("task: buy nails tomorrow"), { type: "task.create", payload: { title: "buy nails", due_expression: "tomorrow" } });
    assert.deepEqual(only("task read chapter 5"), { type: "task.create", payload: { title: "read chapter 5" } });
  });

  it("finds the time in a reminder wherever it is", () => {
    const r = (t: string) => (only(t) as { payload: { title?: string; date_expression?: string; recurrence_rule?: string } }).payload;
    assert.deepEqual(r("remind me on 28 december at 5pm to call the dentist"), { title: "call the dentist", date_expression: "on 28 december at 5pm", recurrence_rule: null });
    assert.deepEqual(r("remind me to buy milk at imtiaz tomorrow 6pm"), { title: "buy milk at imtiaz", date_expression: "tomorrow 6pm", recurrence_rule: null });
    assert.deepEqual(r("remind me to buy 2 eggs tomorrow"), { title: "buy 2 eggs", date_expression: "tomorrow", recurrence_rule: null });
    assert.deepEqual(r("remind me every monday 9am to send invoices"), { title: "send invoices", date_expression: "monday 9am", recurrence_rule: "FREQ=WEEKLY" });
  });

  it("does not take a count for an amount of money", () => {
    for (const t of ["got 2 new shirts for 3000", "spent 3 hours cleaning", "paid 2 bills for 3000"]) assert.equal(route(t).needs_clarification, true, t);
  });

  it("answers only for the period asked", () => {
    assert.deepEqual(only("summary last month"), { type: "query", payload: { operation: "summary", params: { period: "last_month" } } });
    for (const t of ["biggest expense last month on food", "biggest expense in november"]) assert.equal(route(t).needs_clarification, true, t);
  });

  it("asks when a reminder has no time", () => {
    const r = route("remind me to call mom");
    assert.equal(r.needs_clarification, true);
    assert.equal(r.actions[0]!.type, "clarify");
  });

  it("expenses with currencies, suffixes and defaults", () => {
    assert.deepEqual(only("spent 500 on lunch"), {
      type: "expense.create",
      payload: { merchant: "lunch", transaction_date: null, amount_minor: 50000, currency: "PKR", category: null, payment_method: null },
    });
    const usd = only("paid 12.50 usd for coffee") as { payload: { amount_minor: number; currency: string } };
    assert.deepEqual([usd.payload.amount_minor, usd.payload.currency], [1250, "USD"]);
    const k = only("spent 2.5k on fuel") as { payload: { amount_minor: number } };
    assert.equal(k.payload.amount_minor, 250000);
    const rs = only("spent rs 1,200 at Imtiaz") as { payload: { amount_minor: number; merchant: string } };
    assert.deepEqual([rs.payload.amount_minor, rs.payload.merchant], [120000, "Imtiaz"]);
    const jpy = only("spent 1500 JPY on ramen") as { payload: { amount_minor: number; currency: string } };
    assert.deepEqual([jpy.payload.amount_minor, jpy.payload.currency], [1500, "JPY"]);
  });

  it("income with lakh suffix", () => {
    const r = only("received 2.5 lakh from freelance") as { type: string; payload: { amount_minor: number; source: string } };
    assert.equal(r.type, "income.create");
    assert.deepEqual([r.payload.amount_minor, r.payload.source], [25000000, "freelance"]);
  });

  it("rejects amounts with too much precision instead of rounding", () => {
    assert.equal(route("spent 10.999 on tea").needs_clarification, true);
  });

  it("read-only queries", () => {
    assert.deepEqual(only("summary"), { type: "query", payload: { operation: "summary", params: {} } });
    assert.deepEqual(only("search budget review"), { type: "query", payload: { operation: "search", params: { q: "budget review" } } });
    assert.equal(only("recent expenses").type, "query");
  });

  it("spending questions with periods", () => {
    assert.deepEqual(only("biggest expense last month"), { type: "query", payload: { operation: "top_transactions", params: { period: "last_month", type: "expense", limit: 1 } } });
    assert.deepEqual(only("Maximum spending till now"), { type: "query", payload: { operation: "top_transactions", params: { period: "all_time", type: "expense", limit: 1 } } });
    assert.deepEqual(only("largest income this year"), { type: "query", payload: { operation: "top_transactions", params: { period: "this_year", type: "income", limit: 1 } } });
    assert.deepEqual(only("top merchants"), { type: "query", payload: { operation: "top_merchants", params: { period: "this_month" } } });
    assert.deepEqual(only("top items last 30 days"), { type: "query", payload: { operation: "top_items", params: { period: "last_30_days" } } });
    assert.deepEqual(only("report for last month"), { type: "query", payload: { operation: "report", params: { period: "last_month" } } });
    assert.deepEqual(only("report"), { type: "query", payload: { operation: "report", params: { period: "this_month" } } });
    assert.deepEqual(only("average expenses this week"), { type: "query", payload: { operation: "stats", params: { period: "this_week", type: "expense" } } });
  });

  it("reads separators the same way as receipts", () => {
    const amountOf = (text: string) => {
      const a = only(text);
      return a.type === "expense.create" ? a.payload.amount_minor : null;
    };
    assert.equal(amountOf("spent 45,256 on rent"), 4525600);
    assert.equal(amountOf("spent 45,256.50 on rent"), 4525650);
    assert.equal(amountOf("spent 45,25 on tea"), 4525); // a comma before two digits is a decimal mark
    assert.equal(amountOf("spent 1,23,456 on furniture"), 12345600);
    assert.equal(amountOf("spent 2.5k on fuel"), 250000);
  });

  it("currency conversions", () => {
    const q = (text: string) => (only(text) as { type: "query"; payload: { operation: string; params: Record<string, string> } }).payload;
    assert.deepEqual(q("convert 50 usd to pkr"), { operation: "convert", params: { amount: "50", from: "USD", to: "PKR" } });
    assert.deepEqual(q("45,256 PKR in usd"), { operation: "convert", params: { amount: "45,256", from: "PKR", to: "USD" } });
    assert.deepEqual(q("convert 100 dollars to rupees"), { operation: "convert", params: { amount: "100", from: "USD", to: "PKR" } });
    assert.deepEqual(q("2.5 lakh rs in aed"), { operation: "convert", params: { amount: "2.5 lakh", from: "PKR", to: "AED" } });
    assert.deepEqual(q("usd to pkr"), { operation: "convert", params: { amount: "1", from: "USD", to: "PKR" } });
    assert.deepEqual(q("convert eur to bdt"), { operation: "convert", params: { amount: "1", from: "EUR", to: "BDT" } });
  });

  it("does not mistake ordinary sentences for a conversion", () => {
    assert.equal(route("cat to dog").needs_clarification, true);
    assert.equal(route("note to self").actions[0]!.type, "note.create");
  });

  it("asks for the period when the one given is not understood", () => {
    const r = route("report for the monsoon");
    assert.equal(r.needs_clarification, true);
  });

  it("never invents an action for unknown text", () => {
    const r = route("what is the weather like");
    assert.equal(r.needs_clarification, true);
    assert.equal(r.actions[0]!.type, "clarify");
  });
});

describe("expense words after the amount", () => {
  it("takes the day out of the name", () => {
    assert.deepEqual(splitDay("uber yesterday", "2026-12-08"), { rest: "uber", day: "2026-12-07" });
    assert.deepEqual(splitDay("lunch on monday", "2026-12-08"), { rest: "lunch", day: "2026-12-07" });
    assert.deepEqual(splitDay("fuel 2 days ago", "2026-12-08"), { rest: "fuel", day: "2026-12-06" });
    assert.deepEqual(splitDay("sunday market", "2026-12-08"), { rest: "market", day: "2026-12-06" });
    assert.deepEqual(splitDay("groceries", "2026-12-08"), { rest: "groceries", day: null });
  });
  it("reads a category the user named", () => {
    assert.deepEqual(splitCategory("groceries at imtiaz", ["Food", "Groceries"]), { merchant: "imtiaz", category: "Groceries" });
    assert.deepEqual(splitCategory("food", ["Food"]), { merchant: "food", category: "Food" });
    assert.deepEqual(splitCategory("lunch at cafe flo", ["Food"]), { merchant: "lunch at cafe flo", category: null });
  });
});
