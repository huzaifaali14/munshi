import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alertsIn, hasMore, isAlert, splitRepeats } from "./repeat-alert";

const CLIVE = "PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 on 18-Dec-2026 at 16:08 TID:351545";
const ATM = "Dear Customer, Rs. 3,000 has been withdrawn from ATM HBL GULBERG on 17-Dec-2026";

describe("isAlert", () => {
  it("knows bank messages from typed ones", () => {
    for (const t of [CLIVE, ATM, "PKR 2,500 sent to M.ARMAN from your AC 123 via Raast", "Your account has been credited with PKR 90,000 salary on 01-Dec-2026"]) assert.equal(isAlert(t), true, t);
    for (const t of ["spent 500 on lunch", "paid ali 2000", "spent 500 on lunch at cafe flo with ali", "what did i pay by card on 18 dec 2026", "note: call the bank about my card"]) assert.equal(isAlert(t), false, t);
  });
});

describe("splitRepeats", () => {
  it("finds the same alert whatever the case, spacing and words around it", () => {
    for (const t of [CLIVE, CLIVE.toLowerCase(), CLIVE.replace(/ /g, "\n"), `save this: ${CLIVE}`, `Fwd: ${CLIVE}.`, `[18/12/2026, 4:08 PM] Ali: ${CLIVE}`]) {
      const s = splitRepeats(t, [CLIVE]);
      assert.deepEqual(s?.repeated, [CLIVE], t);
      assert.equal(hasMore(s!.rest), false, t);
    }
    assert.deepEqual(splitRepeats(CLIVE, [`save this: ${CLIVE}`])?.repeated, [`save this: ${CLIVE}`]);
  });
  it("lets through alerts that differ in any number", () => {
    for (const t of [CLIVE.replace("351545", "351546"), CLIVE.replace("16:08", "16:09"), CLIVE.replace("1,078.40", "1,078.41"), ATM]) assert.equal(splitRepeats(t, [CLIVE]), null, t);
  });
  it("keeps the new alert of a mixed message", () => {
    for (const sep of ["\n", "\n\n"]) {
      const s = splitRepeats(`${CLIVE}${sep}${ATM}`, [CLIVE]);
      assert.deepEqual([s?.repeated, s?.rest], [[CLIVE], ATM]);
    }
    assert.equal(splitRepeats(`${CLIVE}\nspent 500 on lunch`, [CLIVE])?.rest, "spent 500 on lunch");
  });
  it("keeps one copy of an alert pasted twice in one message", () => {
    const s = splitRepeats(`${CLIVE}\n${CLIVE}`, []);
    assert.deepEqual([s?.repeated, s?.rest, s?.doubled], [[], CLIVE, true]);
  });
  it("leaves requests about the alert alone", () => {
    for (const t of [`delete this: ${CLIVE}`, `add this again: ${CLIVE}`, `did i save this? ${CLIVE}`, `${CLIVE}\nput it under Food`]) assert.equal(splitRepeats(t, [CLIVE]), null, t);
  });
});

describe("alertsIn", () => {
  it("keeps an alert written over several lines whole", () => {
    assert.equal(alertsIn("HBL Alert\nPKR 500 debited from A/C 123\nat KFC DHA\non 18-Dec-2026").length, 1);
    assert.deepEqual(alertsIn(`${CLIVE}\n${ATM}`), [CLIVE, ATM]);
  });
});
