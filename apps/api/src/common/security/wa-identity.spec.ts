import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { makeWaIdentity } from "./wa-identity";

describe("wa identity", () => {
  const id = makeWaIdentity(randomBytes(32).toString("base64"), "pepper");

  it("round-trips the number as digits, with or without a plus", () => {
    assert.equal(id.decrypt(id.encrypt("923001112233")), "923001112233");
    assert.equal(id.decrypt(id.encrypt("+923001112233")), "923001112233");
  });

  it("hashes deterministically, so lookups work, while ciphertext is randomised", () => {
    assert.equal(id.hash("923001112233"), id.hash("+923001112233"));
    assert.notEqual(id.hash("923001112233"), id.hash("923001112234"));
    assert.notDeepEqual(id.encrypt("923001112233"), id.encrypt("923001112233"));
  });

  it("does not contain the number in the hash or ciphertext", () => {
    assert.ok(!id.hash("923001112233").includes("9230011"));
    assert.ok(!id.encrypt("923001112233").toString("latin1").includes("9230011"));
  });

  it("depends on the pepper", () => {
    const other = makeWaIdentity(randomBytes(32).toString("base64"), "other");
    assert.notEqual(id.hash("923001112233"), other.hash("923001112233"));
  });
});
