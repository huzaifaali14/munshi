import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { choiceQuestion, parseChoice } from "./attachment-choice";

describe("parseChoice", () => {
  it("reads numbers", () => {
    assert.deepEqual(parseChoice("1"), { choice: { kind: "document", name: null }, numbered: true });
    assert.deepEqual(parseChoice(" 2. "), { choice: { kind: "expense" }, numbered: true });
    assert.deepEqual(parseChoice("three"), { choice: { kind: "both" }, numbered: true });
    assert.deepEqual(parseChoice("option 4"), { choice: { kind: "ignore" }, numbered: true });
    assert.deepEqual(parseChoice("1 ID card"), { choice: { kind: "document", name: "ID card" }, numbered: true });
  });
  it("reads the same answers in words", () => {
    for (const t of ["document", "save it", "save it as docs", "its a document"]) assert.deepEqual(parseChoice(t)?.choice, { kind: "document", name: null }, t);
    assert.deepEqual(parseChoice("save as passport")?.choice, { kind: "document", name: "passport" });
    for (const t of ["expense", "it's a receipt", "log it as an expense", "save it as an expense"]) assert.deepEqual(parseChoice(t)?.choice, { kind: "expense" }, t);
    assert.deepEqual(parseChoice("both")?.choice, { kind: "both" });
    assert.deepEqual(parseChoice("don't save it")?.choice, { kind: "ignore" });
  });
  it("leaves other messages alone", () => {
    for (const t of ["5", "12", "1 coffee 500", "2 coffees", "spent 500 on lunch", "what documents do I have?", "note: 1"]) assert.equal(parseChoice(t), null, t);
  });
});

describe("choiceQuestion", () => {
  it("lists four numbered options", () => {
    for (const n of [1, 3]) assert.equal(choiceQuestion(n, "photo").match(/^[1-4]\. /gm)?.length, 4);
    assert.match(choiceQuestion(3, "photo"), /these 3 files/);
  });
});
