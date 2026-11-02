import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { localToInstant } from "../../common/time";
import { planExpiryReminders } from "./document-expiry.service";

const id = "d1";
const at = (y: number, m: number, d: number, tz: string) => localToInstant({ year: y, month: m, day: d, hour: 9, minute: 0 }, tz);

describe("planExpiryReminders", () => {
  const now = Date.UTC(2026, 10, 3, 6, 0); // 2026-11-03 06:00 UTC

  it("plans 30 and 7 days before at 09:00 local", () => {
    const plan = planExpiryReminders(id, "2027-03-01", "Asia/Karachi", now);
    assert.deepEqual(plan, [
      { key: "doc-expiry:d1:2027-03-01:30", at: at(2027, 1, 30, "Asia/Karachi") },
      { key: "doc-expiry:d1:2027-03-01:7", at: at(2027, 2, 22, "Asia/Karachi") },
    ]);
  });

  it("drops lead days already in the past", () => {
    const plan = planExpiryReminders(id, "2026-11-20", "UTC", now);
    assert.deepEqual(plan.map((p) => p.key), ["doc-expiry:d1:2026-11-20:7"]);
  });

  it("sends one near-immediate reminder when inside the last window", () => {
    const plan = planExpiryReminders(id, "2026-11-05", "UTC", now);
    assert.equal(plan.length, 1);
    assert.equal(plan[0]!.key, "doc-expiry:d1:2026-11-05:soon");
    assert.ok(plan[0]!.at > now && plan[0]!.at - now < 5 * 60_000);
  });

  it("plans nothing for a document that has already expired", () => {
    assert.deepEqual(planExpiryReminders(id, "2026-10-01", "UTC", now), []);
  });

  it("still reminds on the expiry day itself", () => {
    assert.equal(planExpiryReminders(id, "2026-11-03", "UTC", now).length, 1);
  });
});
