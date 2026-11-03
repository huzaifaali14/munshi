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

import { parseAmountText } from "./money";

describe("parseAmountText", () => {
  const minor = (text: string, exp = 2) => parseAmountText(text, exp)?.minor ?? null;

  it("reads 45,256 as forty-five thousand two hundred fifty-six, not 45.256", () => {
    assert.equal(minor("45,256"), 4525600);
    assert.equal(minor("PKR: 45,256"), 4525600);
    assert.equal(minor("Rs. 45,256"), 4525600);
    assert.deepEqual(parseAmountText("45,256", 2), { minor: 4525600, ambiguous: false });
  });

  it("handles grouping with decimals in both conventions", () => {
    assert.equal(minor("1,234.56"), 123456);
    assert.equal(minor("1.234,56"), 123456);
    assert.equal(minor("12,345,678.90"), 1234567890);
    assert.equal(minor("1.234.567,50"), 123456750);
    assert.equal(minor("45,256.00"), 4525600);
  });

  it("handles South Asian lakh grouping", () => {
    assert.equal(minor("1,23,456"), 12345600);
    assert.equal(minor("12,34,567.50"), 123456750);
    assert.equal(minor("2,50,000"), 25000000);
  });

  it("treats a comma followed by one or two digits as a decimal mark", () => {
    assert.equal(minor("45,25"), 4525);
    assert.equal(minor("45,2"), 4520);
    assert.equal(minor("0,50"), 50);
    assert.equal(minor("12,34"), 1234);
  });

  it("reads plain numbers and dots", () => {
    assert.equal(minor("45256"), 4525600);
    assert.equal(minor("450.50"), 45050);
    assert.equal(minor("450.5"), 45050);
    assert.equal(minor(".50"), 50);
    assert.equal(minor("1 234,50"), 123450);
    assert.equal(minor("1’234.50"), 123450);
  });

  it("flags readings that could go either way instead of guessing silently", () => {
    assert.deepEqual(parseAmountText("1.234", 2), { minor: 123400, ambiguous: true });
    assert.deepEqual(parseAmountText("1,234", 3), { minor: 123400 * 10, ambiguous: true });
    assert.equal(parseAmountText("1.234", 3)?.minor, 1234); // a real 3-decimal amount
    assert.equal(parseAmountText("1.234", 3)?.ambiguous, false);
  });

  it("respects currencies without minor units", () => {
    assert.equal(minor("12,500", 0), 12500);
    assert.equal(minor("12.5", 0), null);
    assert.equal(minor("45,25", 0), null);
  });

  it("rejects what it cannot read rather than guessing", () => {
    for (const bad of ["", "abc", "-45,256", "1,2,3", "1.2.3", "45,2567", "1,2345,678", "12.345,67.8", "4 5 6a7"]) {
      assert.equal(parseAmountText(bad, 2), null, bad);
    }
  });
});

import { normalizeCurrencyText } from "./money";

describe("normalizeCurrencyText", () => {
  it("accepts ISO codes in any case and common local symbols", () => {
    assert.equal(normalizeCurrencyText("PKR"), "PKR");
    assert.equal(normalizeCurrencyText("pkr"), "PKR");
    assert.equal(normalizeCurrencyText("Rs."), "PKR");
    assert.equal(normalizeCurrencyText("€"), "EUR");
    assert.equal(normalizeCurrencyText(" £ "), "GBP");
  });

  it("returns null for ambiguous or missing values so the user is asked", () => {
    assert.equal(normalizeCurrencyText("$"), null);
    assert.equal(normalizeCurrencyText("¥"), null);
    assert.equal(normalizeCurrencyText(""), null);
    assert.equal(normalizeCurrencyText(null), null);
    assert.equal(normalizeCurrencyText("rupiah??"), null);
  });
});
