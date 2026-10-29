import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashToken, identityFromClaims, pkceChallenge, randomToken, safeEqual } from "./auth.util";

const base = {
  iss: "https://accounts.google.com",
  aud: "client-1",
  exp: 2000,
  sub: "123",
  email: "A@Example.com",
  email_verified: true,
  name: "Ada",
};
const opts = { clientId: "client-1", nowSeconds: 1000 };

describe("identityFromClaims", () => {
  it("accepts valid claims and lowercases email", () => {
    assert.deepEqual(identityFromClaims(base, opts), { sub: "123", email: "a@example.com", name: "Ada" });
  });

  it("rejects wrong issuer, audience, expiry and unverified email", () => {
    assert.throws(() => identityFromClaims({ ...base, iss: "https://evil.test" }, opts), /issuer/);
    assert.throws(() => identityFromClaims({ ...base, aud: "other" }, opts), /audience/);
    assert.throws(() => identityFromClaims({ ...base, exp: 999 }, opts), /expired/);
    assert.throws(() => identityFromClaims({ ...base, email_verified: false }, opts), /verified/);
    assert.throws(() => identityFromClaims({ ...base, email: undefined }, opts), /email/);
  });
});

describe("token helpers", () => {
  it("hashes deterministically and never returns the token", () => {
    const t = randomToken();
    assert.equal(hashToken(t), hashToken(t));
    assert.notEqual(hashToken(t), t);
    assert.notEqual(randomToken(), randomToken());
  });

  it("computes the RFC 7636 S256 challenge", () => {
    // Example from RFC 7636 appendix B
    assert.equal(
      pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("compares strings in constant time without throwing on length mismatch", () => {
    assert.equal(safeEqual("abc", "abc"), true);
    assert.equal(safeEqual("abc", "abcd"), false);
  });
});
