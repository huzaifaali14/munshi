import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answerProblem } from "./answer-check";

const result = JSON.stringify({ dates_searched: "2026-12-02 (wednesday)", items: [{ merchant: "car service", amount: "PKR 20,165.00", date: "2026-12-02 (wednesday)" }] });
const check = (answer: string, ...evidence: string[]) => answerProblem(answer, evidence, "2026-12-03");

describe("answerProblem", () => {
  it("accepts amounts and dates that were returned", () => {
    assert.equal(check("On Wednesday, December 2, 2026, you spent PKR 20,165.00 at car service.", result), null);
    assert.equal(check("You spent Rs 20,165 on 2 December 2026.", result), null);
    assert.equal(check("No expense near 20k or PKR 20,000 was found.", "where did i spend near 20k"), null);
    assert.equal(check("You have 2 tasks due in 2026.", "{}"), null);
    assert.equal(check("Your reminder is on Dec 12 at 09:00.", "{}"), null);
  });

  it("rejects amounts nobody returned", () => {
    assert.ok(check("On Tuesday, December 1, 2026, you spent PKR 19,800.00 at a grocery store.", result));
    assert.ok(check("You spent 19,800 there.", "where did I spend around 20k on tuesday"));
    assert.ok(check("That was $45.", result));
  });

  it("rejects a weekday that does not match its date", () => {
    for (const a of ["No expenses last Sunday, November 28, 2026.", "Wednesday, November 30, 2026", "Monday 2 December 2026", "December 1 (Wednesday)", "Friday, 2026-12-03"]) assert.ok(check(a, result), a);
    assert.equal(check("No expenses last Sunday, November 29, 2026.", "{}"), null);
  });
});
