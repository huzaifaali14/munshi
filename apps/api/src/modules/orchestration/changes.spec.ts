import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nameWords } from "./changes.service";
import { AgentToolsService } from "./agent-tools";
import { choiceAnswer } from "./orchestrator.service";

describe("nameWords", () => {
  it("keeps the words that name a record and drops the rest", () => {
    assert.deepEqual(nameWords("my fridge warranty document"), ["fridge", "warranty"]);
    assert.deepEqual(nameWords("the expense at Cafe Flo"), ["cafe", "flo"]);
    assert.deepEqual(nameWords("all my notes"), []);
    assert.ok(nameWords("50%_off").every((w) => !/[%_]/.test(w)));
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
});
