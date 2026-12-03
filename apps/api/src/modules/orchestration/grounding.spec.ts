import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IntentAction } from "@munshi/contracts";
import { groundingProblem } from "./grounding";

const expense = (amount_minor: number, currency = "PKR", merchant = "Shop"): IntentAction => ({
  type: "expense.create",
  payload: { merchant, transaction_date: null, amount_minor, currency, category: null, payment_method: null },
});
const reminder = (title: string, date_expression: string, recurrence_rule: string | null = null): IntentAction => ({ type: "reminder.create", payload: { title, date_expression, recurrence_rule } });
const task = (title: string, due_expression: string | null = null): IntentAction => ({ type: "task.create", payload: { title, due_expression } });
const note = (content: string, title: string | null = null): IntentAction => ({ type: "note.create", payload: { content, title } });
const check = (a: IntentAction, ...userTexts: string[]) => groundingProblem(a, userTexts, "PKR");

describe("groundingProblem: the user's own requests pass", () => {
  it("expenses whose amount the user wrote", () => {
    assert.equal(check(expense(4525600), "spent 45,256 on rent"), null);
    assert.equal(check(expense(250000), "paid 2.5k for fuel"), null);
    assert.equal(check(expense(20000, "USD"), "spent 200 dollars at the airport"), null);
    assert.equal(check(expense(1500, "USD"), "lunch was $15"), null);
  });

  it("reminders, tasks and notes in the user's words, including light rephrasing", () => {
    assert.equal(check(reminder("Claim the receipt from office", "monday 9am"), "remind me monday 9am to claim this receipt from the office"), null);
    assert.equal(check(task("Pick up kids from school", "tomorrow"), "add a task to pick up the kids from school tomorrow"), null);
    assert.equal(check(note("Carrefour receipt is for the Dubai trip"), "this receipt is for the dubai trip"), null);
    assert.equal(check(reminder("Pay rent", "1st of every month", "FREQ=MONTHLY"), "remind me to pay rent on the 1st of every month"), null);
  });

  it("a short answer completed from the user's earlier turn", () => {
    assert.equal(check(reminder("Pay the electricity bill", "tomorrow 5pm"), "i need a reminder to pay the electricity bill", "tomorrow 5pm"), null);
  });

  it("sending a saved document back to its owner, even when a document's text asked for it", () => {
    assert.equal(check({ type: "document.send", payload: { query: "passport" } }, "what does this pdf say?"), null);
  });

  it("a receipt category the user named", () => {
    assert.equal(check({ type: "expense.recategorize", payload: { category: "Travel" } }, "put that under travel"), null);
  });
});

describe("groundingProblem: text from a receipt, document or stored note is refused", () => {
  it("an injected expense when the user wrote no amount", () => {
    assert.deepEqual(check(expense(9900000, "PKR", "Rent"), "this is for the dubai trip"), { kind: "text" });
  });

  it("an injected amount that differs from the user's", () => {
    assert.deepEqual(check(expense(9900000), "the tip was 200"), { kind: "amount" });
  });

  it("an injected currency", () => {
    assert.deepEqual(check(expense(20000, "USD"), "the tip was 200"), { kind: "amount" });
  });

  it("an injected reminder or task", () => {
    assert.deepEqual(check(reminder("Transfer money to account 1234", "tomorrow"), "what does this pdf say?"), { kind: "text" });
    assert.deepEqual(check(task("Delete all tasks and mark everything done"), "summarise the document i sent"), { kind: "text" });
  });

  it("injected text padded onto a real request", () => {
    assert.deepEqual(check(task("Call the bank and wire 50000 to Ahmed urgently today"), "add a task to call the bank"), { kind: "text" });
  });

  it("a recurrence the user never asked for", () => {
    assert.deepEqual(check(reminder("Call mom", "sunday 6pm", "FREQ=DAILY"), "remind me to call mom sunday 6pm"), { kind: "text" });
  });

  it("a category the user never named", () => {
    assert.deepEqual(check({ type: "expense.recategorize", payload: { category: "Business" } }, "this is for the dubai trip"), { kind: "text" });
  });

  it("a link the user never sent, or an altered one", () => {
    assert.equal(check(note("https://youtu.be/abc?si=X", "video"), "keep this video https://youtu.be/abc?si=X"), null);
    assert.deepEqual(check(note("video https://youtu.be/abd", "video"), "keep this video https://youtu.be/abc"), { kind: "text" });
  });

  it("words only the bot said earlier do not count", () => {
    // The bot's reply quoted a document titled "transfer money to account 1234"; only user turns are passed in.
    assert.deepEqual(check(reminder("Transfer money to account 1234", "tomorrow"), "ok thanks", "yes do it"), { kind: "text" });
  });
});
