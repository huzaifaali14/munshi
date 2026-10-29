import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { decryptString, encryptString, hmacHex, parseKey } from "./crypto";

describe("crypto", () => {
  const key = randomBytes(32);

  it("round-trips and uses a fresh IV each time", () => {
    const a = encryptString("+923001234567", key);
    const b = encryptString("+923001234567", key);
    assert.equal(decryptString(a, key), "+923001234567");
    assert.notDeepEqual(a, b);
  });

  it("rejects tampering and wrong keys", () => {
    const blob = encryptString("secret", key);
    blob[blob.length - 1] ^= 1;
    assert.throws(() => decryptString(blob, key));
    assert.throws(() => decryptString(encryptString("secret", key), randomBytes(32)));
  });

  it("hmac is deterministic and keyed", () => {
    assert.equal(hmacHex("x", "p1"), hmacHex("x", "p1"));
    assert.notEqual(hmacHex("x", "p1"), hmacHex("x", "p2"));
  });

  it("validates key length", () => {
    assert.throws(() => parseKey(Buffer.alloc(16).toString("base64")));
    assert.equal(parseKey(key.toString("base64")).length, 32);
  });
});
