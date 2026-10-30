import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { localToInstant, zonedParts } from "../../common/time";
import { nextOccurrence, parseRule } from "./recurrence";

const at = (iso: string) => Date.parse(iso);
const local = (ms: number, tz: string) => {
  const p = zonedParts(ms, tz);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
};

describe("time zone helpers", () => {
  it("round-trips local wall-clock time", () => {
    const ms = localToInstant({ year: 2026, month: 10, day: 30, hour: 9, minute: 30 }, "Asia/Karachi");
    assert.equal(new Date(ms).toISOString(), "2026-10-30T04:30:00.000Z"); // UTC+5, no DST
    assert.equal(local(ms, "Asia/Karachi"), "2026-10-30 09:30");
  });

  it("handles DST offsets", () => {
    const summer = localToInstant({ year: 2026, month: 7, day: 1, hour: 9, minute: 0 }, "America/New_York");
    const winter = localToInstant({ year: 2026, month: 12, day: 1, hour: 9, minute: 0 }, "America/New_York");
    assert.equal(new Date(summer).toISOString(), "2026-07-01T13:00:00.000Z");
    assert.equal(new Date(winter).toISOString(), "2026-12-01T14:00:00.000Z");
  });
});

describe("parseRule", () => {
  it("accepts FREQ with optional INTERVAL", () => {
    assert.deepEqual(parseRule("FREQ=WEEKLY;INTERVAL=2"), { freq: "WEEKLY", interval: 2 });
    assert.deepEqual(parseRule("FREQ=DAILY"), { freq: "DAILY", interval: 1 });
  });

  it("rejects unsupported or malformed rules", () => {
    for (const bad of ["", "FREQ=HOURLY", "FREQ=DAILY;BYDAY=MO", "INTERVAL=2", "FREQ=DAILY;INTERVAL=0", "FREQ=DAILY;FREQ=DAILY", "FREQ=DAILY;INTERVAL=x"]) {
      assert.equal(parseRule(bad), null, bad);
    }
  });
});

describe("nextOccurrence", () => {
  it("keeps the local time across a DST change", () => {
    const tz = "America/New_York";
    const anchor = localToInstant({ year: 2026, month: 3, day: 7, hour: 9, minute: 0 }, tz); // EST
    const next = nextOccurrence("FREQ=DAILY", anchor, tz, anchor)!;
    assert.equal(local(next, tz), "2026-03-08 09:00"); // EDT: only 23h later in real time
    assert.equal((next - anchor) / 3_600_000, 23);
  });

  it("clamps month-end without drifting", () => {
    const tz = "Asia/Karachi";
    const anchor = at("2026-01-31T04:00:00Z"); // 09:00 local
    const feb = nextOccurrence("FREQ=MONTHLY", anchor, tz, anchor)!;
    assert.equal(local(feb, tz), "2026-02-28 09:00");
    const mar = nextOccurrence("FREQ=MONTHLY", anchor, tz, feb)!;
    assert.equal(local(mar, tz), "2026-03-31 09:00"); // back to the 31st
  });

  it("supports intervals and yearly leap-day clamping", () => {
    const tz = "UTC";
    const anchor = at("2026-10-30T09:00:00Z");
    assert.equal(local(nextOccurrence("FREQ=WEEKLY;INTERVAL=2", anchor, tz, anchor)!, tz), "2026-11-13 09:00");
    const leap = at("2028-02-29T09:00:00Z");
    assert.equal(local(nextOccurrence("FREQ=YEARLY", leap, tz, leap)!, tz), "2029-02-28 09:00");
  });

  it("skips occurrences already in the past (e.g. after downtime)", () => {
    const tz = "UTC";
    const anchor = at("2026-10-01T09:00:00Z");
    const next = nextOccurrence("FREQ=DAILY", anchor, tz, at("2026-10-20T12:00:00Z"))!;
    assert.equal(local(next, tz), "2026-10-21 09:00");
  });

  it("returns null for invalid rules", () => {
    assert.equal(nextOccurrence("FREQ=NEVER", 0, "UTC", 0), null);
  });
});

import { monthBounds } from "../../common/time";

describe("monthBounds", () => {
  it("returns the month's first and last day, including leap years and earlier months", () => {
    assert.deepEqual(monthBounds("2026-10-30"), { from: "2026-10-01", to: "2026-10-31" });
    assert.deepEqual(monthBounds("2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
    assert.deepEqual(monthBounds("2026-02-10", 2), { from: "2025-12-01", to: "2025-12-31" });
  });
});
