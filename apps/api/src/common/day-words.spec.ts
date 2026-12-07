import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dayFromWords } from "./day-words";

const today = "2026-12-07"; // a Monday

describe("dayFromWords", () => {
  it("reads relative days and weekdays", () => {
    assert.equal(dayFromWords("yesterday", today, "past"), "2026-12-06");
    assert.equal(dayFromWords("3 days ago", today, "past"), "2026-12-04");
    assert.equal(dayFromWords("friday", today, "past"), "2026-12-04");
    assert.equal(dayFromWords("friday", today, "future"), "2026-12-11");
    assert.equal(dayFromWords("next friday", today, "past"), "2026-12-11");
  });

  it("reads dates with and without a year, day first", () => {
    assert.equal(dayFromWords("3rd Dec", today, "past"), "2026-12-03");
    assert.equal(dayFromWords("december 25", today, "past"), "2025-12-25");
    assert.equal(dayFromWords("25 december", today, "future"), "2026-12-25");
    assert.equal(dayFromWords("1 march 2028", today, "future"), "2028-03-01");
    assert.equal(dayFromWords("4/12", today, "past"), "2026-12-04");
    assert.equal(dayFromWords("2027-06-30", today, "past"), "2027-06-30");
  });

  it("refuses what is not one real day", () => {
    assert.equal(dayFromWords("31 feb", today, "past"), null);
    assert.equal(dayFromWords("last week", today, "past"), null);
    assert.equal(dayFromWords("soon", today, "past"), null);
  });
});
