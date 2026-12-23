import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fillerName, nameWords, splitListLine } from "./changes.service";
import { AgentToolsService } from "./agent-tools";
import { choiceAnswer, parseBulkDelete, parseDelete } from "./orchestrator.service";

describe("splitListLine", () => {
  it("drops what our own lists add after a name", () => {
    assert.deepEqual(splitListLine("Bashir Sons Pharmacy Receipt (Invoice) - Added on 2026-12-04"), { name: "Bashir Sons Pharmacy Receipt", type: "invoice", day: "2026-12-04" });
    assert.deepEqual(splitListLine("5. ID Front (ID) - Expires on 2031-02-06, added on 2026-12-03"), { name: "ID Front", type: "id", day: "2026-12-03" });
    assert.deepEqual(splitListLine("fridge warranty"), { name: "fridge warranty", type: null, day: null });
  });
  it("matches plurals to singulars", () => {
    assert.deepEqual(nameWords("pharmacy receipts"), ["pharmacy", "receipt"]);
    assert.deepEqual(nameWords("glass"), ["glass"]);
  });
});


describe("nameWords", () => {
  it("keeps the words that name a record and drops the rest", () => {
    assert.deepEqual(nameWords("my fridge warranty document"), ["fridge", "warranty"]);
    assert.deepEqual(nameWords("the expense at Cafe Flo"), ["cafe", "flo"]);
    assert.deepEqual(nameWords("all my notes"), []);
    assert.ok(nameWords("50%_off").every((w) => !/[%_]/.test(w)));
  });
});

describe("fillerName", () => {
  it("keeps a name that is only a common word", () => {
    assert.deepEqual(nameWords(splitListLine("Photo (ID)").name), []);
    assert.equal(fillerName(splitListLine("Photo (ID)").name), "photo");
    assert.equal(fillerName("the Photo"), "photo");
    assert.equal(fillerName("called Note"), "note");
    assert.equal(fillerName("my"), null);
    assert.equal(fillerName(""), null);
  });
});

describe("choiceAnswer", () => {
  it("reads a pick from the list", () => {
    assert.equal(choiceAnswer("pick", 3, "2"), 2);
    assert.equal(choiceAnswer("pick", 3, "the 2nd one"), 2);
    assert.equal(choiceAnswer("pick", 3, "#3"), 3);
    assert.equal(choiceAnswer("pick", 3, "4"), null);
    assert.equal(choiceAnswer("pick", 3, "all"), "all");
    assert.equal(choiceAnswer("pick", 3, "spent 2 on tea"), null);
  });

  it("needs a clear yes before changing several records", () => {
    assert.equal(choiceAnswer("confirm", 5, "yes"), "all");
    assert.equal(choiceAnswer("confirm", 5, "Yes, delete them"), "all");
    assert.equal(choiceAnswer("confirm", 5, "2"), null);
    assert.equal(choiceAnswer("confirm", 5, "no"), "cancel");
    assert.equal(choiceAnswer("confirm", 5, "what are they"), null);
  });
});

describe("change tools", () => {
  const tools = new AgentToolsService(null as never, null as never, null as never);
  const ctx = { userId: "u", timezone: "Asia/Karachi", today: "2026-12-07", defaultCurrency: "PKR" };

  it("turn the user's words into a match the server resolves, and ignore any id the model adds", () => {
    const out = tools.toAction(ctx, "delete_item", { kind: "document", name: "fridge warranty", ids: ["7f2c1b4e-0000-4000-8000-000000000000"] });
    assert.ok("action" in out);
    assert.equal(out.action.type, "item.delete");
    assert.deepEqual(out.action.payload, { kind: "document", query: "fridge warranty", amount: null, period: null, all: false });
  });

  it("carry only the changes the user asked for", () => {
    const out = tools.toAction(ctx, "update_item", { kind: "task", name: "call bank", changes: { status: "done" } });
    assert.ok("action" in out && out.action.type === "item.update" && out.action.payload.changes.status === "done" && out.action.payload.changes.name === undefined);
  });

  it("refuse an unknown kind", () => {
    assert.ok("error" in tools.toAction(ctx, "delete_item", { kind: "user", name: "me" }));
  });

  it("read a name put in amount, and ignore a placeholder name", () => {
    const out = tools.toAction(ctx, "delete_item", { kind: "note", name: "(no title)", amount: "buy protein powder and oats" });
    assert.ok("action" in out);
    assert.deepEqual(out.action.payload, { kind: "note", query: "buy protein powder and oats", amount: null, period: null, all: false });
  });
});

describe("delete commands read in code", () => {
  it("reads a name and, when said, the kind", () => {
    assert.deepEqual(parseDelete("delete the uber expense"), { kind: "expense", query: "uber" });
    assert.deepEqual(parseDelete("Delete Bashir Sons Pharmacy Receipt (Invoice) - Added on 2026-12-04"), { kind: null, query: "Bashir Sons Pharmacy Receipt (Invoice) - Added on 2026-12-04" });
    assert.deepEqual(parseDelete("remove tile bill from documents"), { kind: "document", query: "tile bill" });
  });
  it("reads a name after its kind", () => {
    assert.deepEqual(parseDelete("delete note called Note"), { kind: "note", query: "Note" });
  });
  it("gives the model its wrong arguments back instead of failing the message", async () => {
    const tools = new AgentToolsService(null as never, null as never, null as never);
    const out = await tools.executeRead({ userId: "u", timezone: "Asia/Karachi", today: "2026-12-07", defaultCurrency: "PKR" }, "list_tasks", { period: "tomorrow" });
    assert.match(out.content, /invalid arguments/);
  });
  it("leaves anything that needs the conversation to the agent", () => {
    for (const t of ["delete it", "delete the last expense", "delete tea and remind me to buy more", "delete drink water from my dieting note", "delete eggs in my dieting note", "how do i delete a note", "delete the note"]) assert.equal(parseDelete(t), null, t);
  });
  it("reads delete all with an optional date", () => {
    assert.deepEqual(parseBulkDelete("delete all expenses from today", "2026-12-14"), { kind: "expense", query: "", period: "today", all: true });
    assert.deepEqual(parseBulkDelete("delete all my notes", "2026-12-14"), { kind: "note", query: "", period: null, all: true });
    assert.equal(parseBulkDelete("delete all expenses at kfc", "2026-12-14"), null);
    assert.equal(parseBulkDelete("delete all expenses except today", "2026-12-14"), null);
    assert.equal(parseBulkDelete("delete all expenses from last week at kfc", "2026-12-14"), null);
    assert.equal(parseBulkDelete("delete all expenses from november", "2026-12-14")?.period, "november");
  });
});
