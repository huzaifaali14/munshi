import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePeriodPhrase, rangeFromWords, previousRange, resolvePeriod } from "./period";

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

describe("rangeFromWords", () => {
  const range = (w: string) => { const r = rangeFromWords(w, "2026-12-23"); return r && [r.from, r.to]; };
  it("reads periods, months and days", () => {
    assert.deepEqual(range("last week"), ["2026-12-14", "2026-12-20"]);
    assert.deepEqual(range("in november"), ["2026-11-01", "2026-11-30"]);
    assert.deepEqual(range("nov 2025"), ["2025-11-01", "2025-11-30"]);
    assert.deepEqual(range("3 dec"), ["2026-12-03", "2026-12-03"]);
    assert.deepEqual(range("from yesterday"), ["2026-12-22", "2026-12-22"]);
  });
  it("is null when the words say more than when", () => {
    for (const w of ["except today", "last week at kfc", "before last month", "maybe", "marketing"]) assert.equal(range(w), null, w);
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
