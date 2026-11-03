import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePeriodPhrase, previousRange, resolvePeriod } from "./period";

describe("resolvePeriod", () => {
  const today = "2026-11-04"; // a Wednesday

  it("covers calendar months and the year to date", () => {
    assert.deepEqual(resolvePeriod("this_month", today), { from: "2026-11-01", to: "2026-11-04", label: "this month (1 Nov 2026 to 4 Nov 2026)" });
    assert.equal(resolvePeriod("last_month", today).from, "2026-10-01");
    assert.equal(resolvePeriod("last_month", today).to, "2026-10-31");
    assert.equal(resolvePeriod("this_year", today).from, "2026-01-01");
    assert.deepEqual([resolvePeriod("last_year", today).from, resolvePeriod("last_year", today).to], ["2025-01-01", "2025-12-31"]);
  });

  it("starts weeks on Monday", () => {
    assert.deepEqual([resolvePeriod("this_week", today).from, resolvePeriod("this_week", today).to], ["2026-11-02", "2026-11-04"]);
    assert.deepEqual([resolvePeriod("last_week", today).from, resolvePeriod("last_week", today).to], ["2026-10-26", "2026-11-01"]);
    assert.equal(resolvePeriod("this_week", "2026-11-08").from, "2026-11-02"); // Sunday belongs to the week that began Monday
  });

  it("handles rolling windows and month-end rollovers", () => {
    assert.equal(resolvePeriod("last_7_days", today).from, "2026-10-29");
    assert.equal(resolvePeriod("last_30_days", "2026-03-01").from, "2026-01-31");
    assert.equal(resolvePeriod("yesterday", "2026-03-01").from, "2026-02-28");
  });
});

describe("previousRange", () => {
  it("is the same length immediately before", () => {
    const prev = previousRange(resolvePeriod("this_month", "2026-11-04"))!;
    assert.deepEqual([prev.from, prev.to], ["2026-10-28", "2026-10-31"]);
  });

  it("is undefined for all time", () => {
    assert.equal(previousRange(resolvePeriod("all_time", "2026-11-04")), null);
  });
});

describe("parsePeriodPhrase", () => {
  it("recognises common phrases", () => {
    assert.equal(parsePeriodPhrase("biggest expense last month"), "last_month");
    assert.equal(parsePeriodPhrase("top items this year"), "this_year");
    assert.equal(parsePeriodPhrase("report last week"), "last_week");
    assert.equal(parsePeriodPhrase("max spent till now"), "all_time");
    assert.equal(parsePeriodPhrase("spent yesterday"), "yesterday");
    assert.equal(parsePeriodPhrase("last 30 days"), "last_30_days");
  });

  it("returns null when there is no period", () => {
    assert.equal(parsePeriodPhrase("biggest expense"), null);
  });
});
