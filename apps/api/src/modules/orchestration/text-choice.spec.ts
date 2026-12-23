import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { amountsInText } from "../ai/amount-guard";
import { asBareText, amountQuestion, copiesQuestion, isServerQuestion, notAboutMoney, parseBareList, parseItemAmounts, parseTextChoice, pricedList, statesOnly, textQuestion, moneyDirection } from "./text-choice";

const LIST = "1. Bathroom tiles\n2. Cleaner\n3. soap\n4. medicine\n5. toothpaste";
const items = ["Bathroom tiles", "Cleaner", "soap", "medicine", "toothpaste"];

describe("asking to see records", () => {
  it("is not something to keep, nor an answer to what to do with a list", () => {
    for (const t of ["tasks for today", "my tasks", "todo list", "expenses this week"]) assert.equal(statesOnly(t), false, t);
    assert.equal(parseTextChoice("my tasks"), null);
    assert.deepEqual(parseTextChoice("add to my tasks"), { kind: "tasks" });
    assert.deepEqual(parseBareList("Tasks:\n1. milk\n2. eggs")?.title, "Tasks");
  });
});

describe("parseBareList", () => {
  it("reads a list sent on its own", () => {
    assert.deepEqual(parseBareList(LIST), { items, title: null });
    assert.deepEqual(parseBareList("- milk\n- eggs"), { items: ["milk", "eggs"], title: null });
    assert.deepEqual(parseBareList("milk\neggs\nbrown bread"), { items: ["milk", "eggs", "brown bread"], title: null });
    assert.deepEqual(parseBareList("Shopping list:\n1) milk\n2) eggs"), { items: ["milk", "eggs"], title: "Shopping list" });
    assert.deepEqual(parseBareList("Groceries:\nmilk\neggs"), { items: ["milk", "eggs"], title: "Groceries" });
  });
  it("leaves requests, questions, amounts and prose alone", () => {
    for (const t of ["save as note:\n1. milk\n2. eggs", "1. delete the uber expense\n2. show my notes", "1. milk 200\n2. eggs 300", "1. milk\n2. eggs?", "milk", "milk\neggs",
      "Hi\nthanks\nbye", "I went to the market with Ali today\nit was closed so we came back\nwill try again", "bought these:\n1. milk\n2. eggs"]) assert.equal(parseBareList(t), null, t);
  });
});

describe("content without a request", () => {
  it("tells it apart from requests and small talk", () => {
    for (const t of ["bathroom tiles", LIST, "wifi password is tiger"]) assert.ok(notAboutMoney(t), t);
    for (const t of ["yes", "thanks", "show my notes", "what is this", "bathroom tiles?", "i need help"]) assert.ok(!statesOnly(t), t);
    for (const t of ["tiles 500", "bought tiles", "spent money on lunch"]) assert.ok(!notAboutMoney(t), t);
  });
  it("does not read list numbers as amounts", () => {
    assert.deepEqual(amountsInText(LIST, 2).amounts, []);
    assert.deepEqual(amountsInText("1. tiles 3000\n2) soap 200", 2).amounts, [300000, 20000]);
    assert.deepEqual(amountsInText("12.50 lunch", 2).amounts, [1250]);
    assert.deepEqual(amountsInText("500 lunch", 2).amounts, [50000]);
  });
});

describe("parseTextChoice", () => {
  const kinds: [string, unknown][] = [
    ["1", { kind: "note", name: null }], ["note", { kind: "note", name: null }], ["save it as a note", { kind: "note", name: null }], ["add to my notes", { kind: "note", name: null }],
    ["1 Shopping list", { kind: "note", name: "Shopping list" }], ["save as note called Home stuff", { kind: "note", name: "Home stuff" }],
    ["2", { kind: "document", name: null }], ["as a document", { kind: "document", name: null }], ["3", { kind: "expense" }], ["expense", { kind: "expense" }], ["it's an expense", { kind: "expense" }],
    ["4", { kind: "tasks" }], ["add them as tasks", { kind: "tasks" }], ["5", { kind: "ignore" }], ["cancel", { kind: "ignore" }], ["yes", { kind: "unclear" }], ["save it", { kind: "unclear" }],
    ["note buy milk", null], ["note: buy milk", null], ["1 coffee 500", null], ["show my notes", null], ["spent 500 on lunch", null], ["delete the gym note", null], ["what are my notes?", null],
  ];
  for (const [text, want] of kinds) it(text, () => assert.deepEqual(parseTextChoice(text), want));
  it("every numbered option is understood", () => {
    const lines = textQuestion({ items, title: null }).split("\n").filter((l) => /^\d/.test(l));
    assert.equal(lines.length, 5);
    for (const l of lines) assert.ok(parseTextChoice(l[0]!));
  });
});

describe("parseItemAmounts", () => {
  const read = (t: string) => parseItemAmounts(t, { items, title: null }, "PKR", "2026-12-14")?.map((e) => [e.name, e.amount_minor, e.day]) ?? null;
  it("takes one total, one per item in order, or named ones", () => {
    assert.deepEqual(read("4,500"), [[items.join(", "), 450000, null]]);
    assert.deepEqual(read("total was rs 4500 yesterday"), [[items.join(", "), 450000, "2026-12-13"]]);
    assert.deepEqual(read("3000, 200, 150, 900, 250")?.map((e) => e[1]), [300000, 20000, 15000, 90000, 25000]);
    assert.deepEqual(read("tiles 3000, soap 200"), [["Bathroom tiles", 300000, null], ["soap", 20000, null]]);
    assert.deepEqual(read("tiles 3,000 and tooth paste 2.5k"), [["Bathroom tiles", 300000, null], ["toothpaste", 250000, null]]);
  });
  it("never guesses", () => {
    for (const t of ["3000, 200", "spent 500 on lunch", "lunch 500", "show my notes", "ok"]) assert.equal(read(t), null, t);
  });
});

describe("other shapes of content", () => {
  it("splits a list written on one line", () => {
    assert.deepEqual(asBareText("things to pack: charger, socks and passport"), { items: ["charger", "socks", "passport"], title: "things to pack" });
    assert.deepEqual(asBareText("milk, eggs, bread"), { items: ["milk", "eggs", "bread"], title: null });
    assert.deepEqual(asBareText("the wifi password is tiger lily"), { items: ["the wifi password is tiger lily"], title: null });
  });
  it("uses the prices a list already has", () => {
    assert.deepEqual(pricedList(asBareText("1. tiles 3000\n2. soap 200"), "PKR")?.map((e) => [e.name, e.amount_minor]), [["tiles", 300000], ["soap", 20000]]);
    assert.equal(pricedList(asBareText(LIST), "PKR"), null);
  });
  it("hides the question from the model and spots a copied one", () => {
    const q = textQuestion({ items, title: null });
    assert.ok(copiesQuestion(q));
    assert.ok(isServerQuestion(q) && isServerQuestion(amountQuestion({ items, title: null })) && isServerQuestion(amountQuestion({ items: ["soap"], title: null })));
    assert.ok(!isServerQuestion("Saved expense: rent"));
  });
});

describe("moneyDirection", () => {
  it("reads which way money moved from the alert's words", () => {
    const out = [
      "PKR 2,500.00 sent to M.ARMAN PK14TMFBxx093 as RAAST payment from your AC# xxx2606 of KH E JINNAH BR LHR on 21-Dec-2026 at 22:56 TID:468398.",
      "PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606",
      "Rs 3000 debited from your account for bill payment",
      "paid 450 for uber",
      "transferred 5000 to Ali",
    ];
    for (const t of out) assert.equal(moneyDirection(t), "out", t);
    const into = ["PKR 50,000 received from ACME LTD in your A/C xxx2606", "Your A/C xxx2606 has been credited with PKR 12,000", "Ali sent you Rs 2000", "PKR 5,000 transferred to your account by Ali"];
    for (const t of into) assert.equal(moneyDirection(t), "in", t);
    for (const t of ["lunch 800 at cafe flo", "salary 250000", "received 5000 from Ali and paid 2000 to Sara"]) assert.equal(moneyDirection(t), null, t);
  });
});
