import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zonedParts } from "../../common/time";
import { resolveDateExpression } from "./date-expression";

const TZ = "Asia/Karachi";
// Friday 30 Oct 2026, 12:00 in Karachi (UTC+5)
const NOW = Date.parse("2026-10-30T07:00:00Z");

const local = (ms: number) => {
  const p = zonedParts(ms, TZ);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
};
const at = (expr: string) => resolveDateExpression(expr, NOW, TZ);
const resolved = (expr: string) => {
  const r = at(expr);
  assert.equal(r.kind, "resolved", `${expr} -> ${JSON.stringify(r)}`);
  return local((r as { instant: number }).instant);
};

describe("resolveDateExpression", () => {
  it("resolves days relative to the user's local date", () => {
    assert.equal(resolved("tomorrow"), "2026-10-31 09:00");
    assert.equal(resolved("tomorrow 5pm"), "2026-10-31 17:00");
    assert.equal(resolved("Tomorrow at 17:30"), "2026-10-31 17:30");
    assert.equal(resolved("today at 6pm"), "2026-10-30 18:00");
    assert.equal(resolved("tonight"), "2026-10-30 20:00");
  });

  it("resolves an upcoming weekday", () => {
    assert.equal(resolved("monday"), "2026-11-02 09:00");
    assert.equal(resolved("on Monday at 10am"), "2026-11-02 10:00");
    assert.equal(resolved("this wednesday 3:15 pm"), "2026-11-04 15:15");
  });

  it("resolves relative offsets", () => {
    assert.equal(at("in 2 hours").kind, "resolved");
    assert.equal(local((at("in 90 minutes") as { instant: number }).instant), "2026-10-30 13:30");
    assert.equal(resolved("in 3 days"), "2026-11-02 12:00");
    assert.equal(resolved("in 1 week"), "2026-11-06 12:00");
  });

  it("resolves ISO values, with and without an explicit offset", () => {
    assert.equal(resolved("2026-11-05 14:00"), "2026-11-05 14:00");
    assert.equal(resolved("2026-11-05"), "2026-11-05 09:00");
    assert.equal(resolved("2026-11-05T14:00:00Z"), "2026-11-05 19:00"); // 14:00 UTC is 19:00 in Karachi
    // The orchestrator stores a resolved answer as toISOString(), which includes milliseconds.
    assert.equal(resolved(new Date("2026-11-05T14:00:00Z").toISOString()), "2026-11-05 19:00");
  });

  it("asks instead of guessing when the meaning is unclear", () => {
    assert.equal(at("friday").kind, "ambiguous"); // today is Friday
    assert.equal(at("next friday").kind, "ambiguous");
    assert.equal(at("tomorrow at 5").kind, "ambiguous"); // AM or PM?
    assert.equal(at("today 9am").kind, "ambiguous"); // already passed
    assert.equal(at("at 8am").kind, "ambiguous"); // passed today: today or tomorrow?
  });

  it("rejects nonsense", () => {
    for (const bad of ["", "soonish", "tomorrow banana", "2026-02-31", "tomorrow 25:00", "tomorrow 13pm", "in 0 days"]) {
      assert.equal(at(bad).kind, "invalid", bad);
    }
  });

  it("uses the user's zone, not the server's", () => {
    const ny = resolveDateExpression("tomorrow 9am", Date.parse("2026-10-30T07:00:00Z"), "America/New_York");
    assert.equal(ny.kind, "resolved");
    assert.equal(new Date((ny as { instant: number }).instant).toISOString(), "2026-10-31T13:00:00.000Z"); // EDT, UTC-4
  });
});
