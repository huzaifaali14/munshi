import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { documentName, parseSaveFollowUp } from "./document-name";

describe("parseSaveFollowUp", () => {
  it("recognises requests to keep the last photo", () => {
    for (const t of ["its a document", "it's a document", "this is a document", "save it under documents", "save under document", "save as document"]) {
      assert.deepEqual(parseSaveFollowUp(t), { name: null }, t);
    }
    assert.deepEqual(parseSaveFollowUp("save as ID card"), { name: "ID card" });
    assert.deepEqual(parseSaveFollowUp("save it as my passport"), { name: "passport" });
  });

  it("leaves other messages alone", () => {
    for (const t of ["save as note", "save this as an expense", "document: x", "send my documents", "its a nice day", "show documents"]) assert.equal(parseSaveFollowUp(t), null, t);
  });
});

describe("documentName", () => {
  it("drops filler only", () => {
    assert.equal(documentName("Fridge warranty"), "Fridge warranty");
    assert.equal(documentName("under documents"), null);
    assert.equal(documentName("Isaac degree"), "Isaac degree");
  });
});
