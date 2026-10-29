import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatMinor } from "./money";

describe("formatMinor", () => {
  it("formats by currency exponent", () => {
    assert.equal(formatMinor(425000, "PKR", 2), "PKR 4,250.00");
    assert.equal(formatMinor(5, "PKR", 2), "PKR 0.05");
    assert.equal(formatMinor(1500, "JPY", 0), "JPY 1,500");
    assert.equal(formatMinor(1234567, "KWD", 3), "KWD 1,234.567");
    assert.equal(formatMinor(-250, "USD", 2), "-USD 2.50");
  });
});

import { formatMoney, parseMajor } from "./money";

describe("parseMajor", () => {
  it("converts to minor units without floating point", () => {
    assert.equal(parseMajor("4,250.50", 2), 425050);
    assert.equal(parseMajor("4250", 2), 425000);
    assert.equal(parseMajor("0.07", 2), 7);
    assert.equal(parseMajor("19.99", 2), 1999);
    assert.equal(parseMajor("1500", 0), 1500);
    assert.equal(parseMajor("1.234", 3), 1234);
  });

  it("rejects bad input and excess precision", () => {
    for (const bad of ["", "abc", "-5", "1.234", "0", "0.00", "1e5", "12.3.4"]) assert.equal(parseMajor(bad, 2), null, bad);
    assert.equal(parseMajor("1.5", 0), null);
  });

  it("formats with known and unknown currency exponents", () => {
    assert.equal(formatMoney(425000, "PKR"), "PKR 4,250.00");
    assert.equal(formatMoney(1500, "JPY"), "JPY 1,500");
    assert.equal(formatMoney(1234, "XXX"), "XXX 12.34");
  });
});
