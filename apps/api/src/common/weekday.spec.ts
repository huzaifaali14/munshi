import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nearestWeekday, weekdayOf } from "./time";

describe("nearestWeekday", () => {
  it("finds the most recent and the next one, today included", () => {
    assert.equal(weekdayOf("2026-12-03"), "thursday");
    assert.equal(nearestWeekday("wednesday", "2026-12-03", "past"), "2026-12-02");
    assert.equal(nearestWeekday("thursday", "2026-12-03", "past"), "2026-12-03");
    assert.equal(nearestWeekday("friday", "2026-12-03", "past"), "2026-11-27");
    assert.equal(nearestWeekday("wednesday", "2026-12-03", "future"), "2026-12-09");
    assert.equal(nearestWeekday("thursday", "2026-12-03", "future"), "2026-12-03");
    assert.equal(nearestWeekday("sunday", "2027-01-01", "past"), "2026-12-27");
  });
});
