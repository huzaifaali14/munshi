import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanFilename, sniffDocumentMime } from "./documents.service";

describe("documents", () => {
  it("detects type from content, not from declared metadata", () => {
    assert.equal(sniffDocumentMime(Buffer.from("%PDF-1.7\n...")), "application/pdf");
    assert.equal(sniffDocumentMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
    assert.equal(sniffDocumentMime(Buffer.from("<html><script>alert(1)</script>")), null);
    assert.equal(sniffDocumentMime(Buffer.from("MZ\x90\x00")), null);
  });

  it("cleans filenames", () => {
    assert.equal(cleanFilename("..%2F..%2Fpasspor%74.pdf"), "....passport.pdf");
    assert.equal(cleanFilename("a\u0000b\nc.pdf"), "abc.pdf");
    assert.equal(cleanFilename("x".repeat(500))!.length, 200);
    assert.equal(cleanFilename(""), null);
    assert.equal(cleanFilename(undefined), null);
  });
});
