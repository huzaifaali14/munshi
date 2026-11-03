import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { convertMinor, crossRate, type RateTable } from "./fx.service";

const table: RateTable = { rates: { USD: 1, PKR: 276.692206, EUR: 0.893269, JPY: 157.896122, KWD: 0.310972 }, updatedAt: new Date("2026-11-03T00:02:31Z") };

describe("convertMinor", () => {
  it("converts through USD in minor units", () => {
    assert.equal(convertMinor(5000, "USD", "PKR", table), 1383461); // USD 50.00 -> PKR 13,834.61
    assert.equal(convertMinor(1383461, "PKR", "USD", table), 5000);
  });

  it("respects each currency's minor-unit digits", () => {
    assert.equal(convertMinor(10000, "USD", "JPY", table), 15790); // JPY has none: USD 100.00 -> JPY 15,790
    assert.equal(convertMinor(10000, "USD", "KWD", table), 31097); // KWD has three: USD 100.00 -> KWD 31.097
  });

  it("converts across two non-USD currencies", () => {
    const eurToPkr = convertMinor(10000, "EUR", "PKR", table)!;
    assert.ok(Math.abs(eurToPkr - 10000 * (276.692206 / 0.893269)) <= 1);
  });

  it("returns null when a rate is missing", () => {
    assert.equal(convertMinor(100, "USD", "XYZ", table), null);
    assert.equal(convertMinor(100, "XYZ", "USD", table), null);
  });
});

describe("crossRate", () => {
  it("formats rates with sensible precision", () => {
    assert.equal(crossRate("USD", "PKR", table), "276.69");
    assert.equal(crossRate("PKR", "USD", table), "0.003614");
    assert.equal(crossRate("USD", "EUR", table), "0.8933");
  });
});
