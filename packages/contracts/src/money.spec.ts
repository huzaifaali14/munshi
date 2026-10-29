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
