import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CODE_ALPHABET, extractLinkCode, generateLinkCode } from "./link-code";

describe("link codes", () => {
  it("generates 8 chars from the unambiguous alphabet", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateLinkCode();
      assert.match(code, new RegExp(`^[${CODE_ALPHABET}]{8}$`));
    }
  });

  it("skips biased bytes (rejection sampling)", () => {
    const bytes = [255, 254, 0, 1, 2, 3, 4, 5, 6, 7];
    let i = 0;
    assert.equal(generateLinkCode(() => bytes[i++]!), "ABCDEFGH");
  });

  it("extracts a code from free text, case-insensitively", () => {
    assert.equal(extractLinkCode("link abcd2345 please"), "ABCD2345");
    assert.equal(extractLinkCode("LINK ABCD2345"), "ABCD2345");
  });

  it("ignores ordinary messages", () => {
    assert.equal(extractLinkCode("spent 500 on lunch"), null);
    assert.equal(extractLinkCode("ABCD234"), null);
    assert.equal(extractLinkCode("ABCD23456"), null);
  });
});
