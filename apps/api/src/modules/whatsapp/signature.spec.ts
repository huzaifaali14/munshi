import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { signBody, verifySignature } from "./signature";

describe("verifySignature", () => {
  const body = Buffer.from('{"object":"whatsapp_business_account"}');

  it("accepts a correct signature", () => {
    assert.equal(verifySignature(body, signBody(body, "s3cret"), "s3cret"), true);
  });

  it("rejects wrong secret, modified body, missing or malformed header", () => {
    assert.equal(verifySignature(body, signBody(body, "other"), "s3cret"), false);
    assert.equal(verifySignature(Buffer.from("{}"), signBody(body, "s3cret"), "s3cret"), false);
    assert.equal(verifySignature(body, undefined, "s3cret"), false);
    assert.equal(verifySignature(body, "sha256=zz", "s3cret"), false);
    assert.equal(verifySignature(body, signBody(body, "s3cret").slice(7), "s3cret"), false);
    assert.equal(verifySignature(undefined, signBody(body, "s3cret"), "s3cret"), false);
  });
});
