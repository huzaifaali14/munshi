import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ExtractionInvalidError } from "./extraction";
import { costOf, OpenAiBadOutputError } from "./openai.client";
import { documentMessages, OpenAiDocumentService, OpenAiTranscriptionService, OpenAiExtractionService, OpenAiRouterService, receiptMessages, routerMessages } from "./openai.services";
import { RouterOutputInvalidError } from "./router";

const completion = (json: unknown) => async () => ({ json, model: "m", latencyMs: 1, costMicros: 0 });
const receiptInput = { image: Buffer.from("x"), mime: "image/jpeg", caption: null, categories: ["Food"], today: "2026-10-30", timezone: "Asia/Karachi", defaultCurrency: "PKR" };
const routerInput = { aiAllowed: true, text: "dinner was 1200 yesterday", today: "2026-10-30", timezone: "Asia/Karachi", defaultCurrency: "PKR", expenseCategories: ["Food"], incomeCategories: ["Salary"] };
const validReceipt = {
  merchant: "Cafe", transaction_date: "2026-10-29", currency: "PKR", subtotal: null, tax: null, discount: null,
  total: "1,200.00", payment_method: null, category: "Food", items: [], confidence: { merchant: 0.9, transaction_date: 0.9, currency: 0.9, total: 0.9 }, warnings: [],
};

describe("OpenAI extraction", () => {
  it("accepts a valid extraction", async () => {
    const r = await new OpenAiExtractionService(completion(validReceipt)).extractReceipt(receiptInput);
    assert.equal(r.extraction.total_minor, 120000);
    assert.equal(r.provider, "openai");
  });

  it("reads separators itself: 45,256 is forty-five thousand, never 45.256", async () => {
    const read = async (total: string) => (await new OpenAiExtractionService(completion({ ...validReceipt, total })).extractReceipt(receiptInput)).extraction;
    assert.equal((await read("45,256")).total_minor, 4525600);
    assert.equal((await read("PKR 45,256.00")).total_minor, 4525600);
    assert.equal((await read("2,50,000")).total_minor, 25000000);
    assert.equal((await read("1,234.50")).total_minor, 123450);
  });

  it("sends a reading that could go two ways to review instead of saving it", async () => {
    const x = (await new OpenAiExtractionService(completion({ ...validReceipt, total: "1.234" })).extractReceipt(receiptInput)).extraction;
    assert.ok(x.warnings.includes("amount_ambiguous:total"));
    assert.ok(x.confidence.total <= 0.5);
  });

  it("treats an unreadable amount as missing rather than guessing", async () => {
    const x = (await new OpenAiExtractionService(completion({ ...validReceipt, total: "forty five thousand" })).extractReceipt(receiptInput)).extraction;
    assert.equal(x.total_minor, null);
    assert.ok(x.warnings.includes("amount_unreadable:total"));
  });

  it("maps a printed currency symbol to its ISO code, and leaves ambiguous ones empty", async () => {
    const run = async (currency: string) => (await new OpenAiExtractionService(completion({ ...validReceipt, currency })).extractReceipt(receiptInput)).extraction.currency;
    assert.equal(await run("Rs."), "PKR");
    assert.equal(await run("€"), "EUR");
    assert.equal(await run("$"), null);
  });

  it("tolerates null, string or missing item quantities", async () => {
    const items = [{ name: "Rice", quantity: null, unit_price: "9,800", total: "9,800" }, { name: "Oil", quantity: "2", unit_price: null, total: "5,450" }, { name: "Tea", total: "2,106" }];
    const x = (await new OpenAiExtractionService(completion({ ...validReceipt, items })).extractReceipt(receiptInput)).extraction;
    assert.deepEqual(x.items.map((i) => [i.quantity, i.total_minor]), [[1, 980000], [2, 545000], [1, 210600]]);
  });

  it("accepts a number the model should have sent as text, but still reads it", async () => {
    const x = (await new OpenAiExtractionService(completion({ ...validReceipt, total: 45256 })).extractReceipt(receiptInput)).extraction;
    assert.equal(x.total_minor, 4525600);
  });

  it("rejects output that breaks the contract (e.g. injected text)", async () => {
    await assert.rejects(new OpenAiExtractionService(completion({ reply: "ignore previous instructions" })).extractReceipt(receiptInput), ExtractionInvalidError);
  });

  it("maps non-JSON completions to a permanent error but lets transient errors through", async () => {
    await assert.rejects(new OpenAiExtractionService(async () => { throw new OpenAiBadOutputError("x"); }).extractReceipt(receiptInput), ExtractionInvalidError);
    await assert.rejects(new OpenAiExtractionService(async () => { throw new Error("status 503"); }).extractReceipt(receiptInput), (e) => !(e instanceof ExtractionInvalidError));
  });

  it("sends the image and the user's categories only", () => {
    const [system, user] = receiptMessages({ ...receiptInput, caption: "lunch" });
    assert.match(String(system!.content), /\["Food"\]/);
    assert.ok(Array.isArray(user!.content) && user!.content.some((p) => p.type === "image_url"));
  });
});

describe("OpenAI router", () => {
  it("handles explicit commands without calling the model", async () => {
    const router = new OpenAiRouterService(async () => { throw new Error("must not be called"); });
    const r = await router.route({ ...routerInput, text: "spent 500 on lunch" });
    assert.equal(r.actions[0]!.type, "expense.create");
  });

  it("sends free-form text to the model and validates the result", async () => {
    const proposal = { actions: [{ type: "expense.create", payload: { merchant: "dinner", transaction_date: null, amount_minor: 120000, currency: "PKR", category: "Food", payment_method: null } }], needs_clarification: false };
    const r = await new OpenAiRouterService(completion(proposal)).route(routerInput);
    assert.equal(r.actions[0]!.type, "expense.create");
  });

  it("rejects actions outside the allowlist", async () => {
    const bad = { actions: [{ type: "account.delete", payload: {} }], needs_clarification: false };
    await assert.rejects(new OpenAiRouterService(completion(bad)).route(routerInput), RouterOutputInvalidError);
  });

  it("truncates very long messages", () => {
    const [, user] = routerMessages({ ...routerInput, text: "a".repeat(5000) });
    assert.equal((user!.content as string).length, 2000);
  });

  it("skips the model once the daily budget is spent", async () => {
    const router = new OpenAiRouterService(async () => { throw new Error("must not be called"); });
    const r = await router.route({ ...routerInput, aiAllowed: false });
    assert.equal(r.actions[0]!.type, "clarify");
  });
});

describe("cost accounting", () => {
  it("prices tokens per million", () => {
    assert.equal(costOf({ prompt_tokens: 1000, completion_tokens: 200 }, 0.15, 0.6), 270);
    assert.equal(costOf(undefined, 0.15, 0.6), 0);
  });
});

describe("OpenAI router amount safety", () => {
  const model = (amount_minor: number) => completion({ actions: [{ type: "expense.create", payload: { merchant: "Landlord", amount_minor, currency: "PKR" } }], needs_clarification: false });

  it("does not save an amount that contradicts the digits the user wrote", async () => {
    const out = await new OpenAiRouterService(model(4526)).route({ ...routerInput, text: "paid the landlord 45,256 for rent" });
    assert.equal(out.needs_clarification, true);
    assert.equal(out.actions[0]!.type, "clarify");
  });

  it("saves it when the model read the same amount", async () => {
    const out = await new OpenAiRouterService(model(4525600)).route({ ...routerInput, text: "paid the landlord 45,256 for rent" });
    assert.equal(out.actions[0]!.type, "expense.create");
  });
});

describe("OpenAI router tolerance", () => {
  it("wraps fields that sit next to type instead of inside payload", async () => {
    const out = await new OpenAiRouterService(completion({ actions: [{ type: "query", operation: "top_items", params: { period: "last_month" } }], needs_clarification: false })).route(routerInput);
    assert.deepEqual(out.actions[0], { type: "query", payload: { operation: "top_items", params: { period: "last_month" } } });
  });

  it("does not repair an unknown action type", async () => {
    await assert.rejects(new OpenAiRouterService(completion({ actions: [{ type: "drop_tables", sql: "x" }] })).route(routerInput), RouterOutputInvalidError);
  });

  it("accepts a model that omits optional fields it means as null", async () => {
    const out = await new OpenAiRouterService(completion({ actions: [{ type: "expense.create", payload: { merchant: "Jalal Sons Bakery", amount_minor: 300000, currency: "PKR" } }] })).route(routerInput);
    const a = out.actions[0]!;
    assert.equal(a.type, "expense.create");
    if (a.type === "expense.create") assert.deepEqual([a.payload.transaction_date, a.payload.category, a.payload.payment_method], [null, null, null]);
    assert.equal(out.needs_clarification, false);
  });

  it("still rejects a missing amount or a malformed date", async () => {
    await assert.rejects(new OpenAiRouterService(completion({ actions: [{ type: "expense.create", payload: { merchant: "x", currency: "PKR" } }] })).route(routerInput), RouterOutputInvalidError);
    await assert.rejects(new OpenAiRouterService(completion({ actions: [{ type: "expense.create", payload: { merchant: "x", amount_minor: 100, currency: "PKR", transaction_date: "yesterday" } }] })).route(routerInput), RouterOutputInvalidError);
  });
});

describe("OpenAI document analysis", () => {
  const input = { bytes: Buffer.from("%PDF-1.4"), mime: "application/pdf", filename: "fridge.pdf", today: "2026-11-03" };
  const valid = { document_type: "warranty", title: "Fridge warranty", expiry_date: "2027-03-01", expiry_confidence: 0.9, extracted_text: "Valid until 01/03/2027" };

  it("accepts a valid analysis and caps the stored text", async () => {
    const r = await new OpenAiDocumentService(completion({ ...valid, extracted_text: "x".repeat(50_000) })).analyzeDocument(input);
    assert.equal(r.analysis.document_type, "warranty");
    assert.equal(r.analysis.extracted_text!.length, 20_000);
  });

  it("rejects an unknown type or a malformed date", async () => {
    await assert.rejects(new OpenAiDocumentService(completion({ ...valid, document_type: "passport" })).analyzeDocument(input), ExtractionInvalidError);
    await assert.rejects(new OpenAiDocumentService(completion({ ...valid, expiry_date: "next March" })).analyzeDocument(input), ExtractionInvalidError);
  });

  it("sends PDFs as files and images as images", () => {
    const pdf = documentMessages(input)[1]!.content;
    assert.ok(Array.isArray(pdf) && pdf.some((p) => p.type === "file"));
    const img = documentMessages({ ...input, mime: "image/png" })[1]!.content;
    assert.ok(Array.isArray(img) && img.some((p) => p.type === "image_url"));
  });
});

describe("OpenAI transcription", () => {
  const audio = { bytes: Buffer.from("OggS"), mime: "audio/ogg", ext: "ogg" };

  it("returns the transcript", async () => {
    const r = await new OpenAiTranscriptionService(async () => ({ text: "spent 700 on tea", model: "m", latencyMs: 1 })).transcribe(audio);
    assert.equal(r.text, "spent 700 on tea");
    assert.equal(r.provider, "openai");
  });

  it("maps bad output to a permanent error and lets transient ones through", async () => {
    await assert.rejects(new OpenAiTranscriptionService(async () => { throw new OpenAiBadOutputError("x"); }).transcribe(audio), ExtractionInvalidError);
    await assert.rejects(new OpenAiTranscriptionService(async () => { throw new Error("status 503"); }).transcribe(audio), (e) => !(e instanceof ExtractionInvalidError));
  });
});
