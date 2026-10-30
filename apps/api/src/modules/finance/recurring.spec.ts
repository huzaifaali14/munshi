import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nextRunOn } from "./recurring.service";

describe("nextRunOn", () => {
  it("steps monthly from the anchor without drifting after a short month", () => {
    assert.equal(nextRunOn("FREQ=MONTHLY", "2026-01-31", "Asia/Karachi", "2026-01-31"), "2026-02-28");
    assert.equal(nextRunOn("FREQ=MONTHLY", "2026-01-31", "Asia/Karachi", "2026-02-28"), "2026-03-31");
  });

  it("supports intervals and weekly steps", () => {
    assert.equal(nextRunOn("FREQ=WEEKLY;INTERVAL=2", "2026-10-01", "UTC", "2026-10-01"), "2026-10-15");
  });

  it("is stable across a DST change", () => {
    assert.equal(nextRunOn("FREQ=DAILY", "2026-03-07", "America/New_York", "2026-03-08"), "2026-03-09");
  });

  it("rejects unsupported rules", () => {
    assert.equal(nextRunOn("FREQ=MONTHLY;BYDAY=MO", "2026-01-01", "UTC", "2026-01-01"), null);
  });
});
