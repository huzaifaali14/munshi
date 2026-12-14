import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseNoteCaption, parseSaveCaption, sniffAudio, sniffImageMime } from "./media-type";

describe("sniffImageMime", () => {
  it("detects images by magic bytes", () => {
    assert.equal(sniffImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])), "image/jpeg");
    assert.equal(sniffImageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), "image/png");
    assert.equal(sniffImageMime(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")])), "image/webp");
  });

  it("rejects everything else, whatever it claims to be", () => {
    assert.equal(sniffImageMime(Buffer.from("<html><script>alert(1)</script>")), null);
    assert.equal(sniffImageMime(Buffer.from("%PDF-1.7")), null);
    assert.equal(sniffImageMime(Buffer.alloc(0)), null);
  });
});

describe("sniffAudio", () => {
  it("detects voice note formats by content", () => {
    assert.equal(sniffAudio(Buffer.from("OggS\x00\x02"))?.ext, "ogg");
    assert.equal(sniffAudio(Buffer.from("ID3\x04\x00"))?.ext, "mp3");
    assert.equal(sniffAudio(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypM4A "), Buffer.alloc(4)]))?.ext, "m4a");
    assert.equal(sniffAudio(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt ")]))?.ext, "wav");
  });

  it("rejects anything else", () => {
    assert.equal(sniffAudio(Buffer.from("<html>")), null);
    assert.equal(sniffAudio(Buffer.from("%PDF-1.4")), null);
    assert.equal(sniffAudio(Buffer.alloc(0)), null);
  });
});

describe("parseSaveCaption", () => {
  it("recognises save captions and returns the rest as the name", () => {
    assert.deepEqual(parseSaveCaption("save: Fridge warranty"), { name: "Fridge warranty" });
    assert.deepEqual(parseSaveCaption("Save"), { name: null });
    assert.deepEqual(parseSaveCaption("document - passport"), { name: "passport" });
  });

  it("recognises captions that name a document", () => {
    assert.deepEqual(parseSaveCaption("id front document"), { name: "id front" });
    assert.deepEqual(parseSaveCaption("id front"), { name: "id front" });
    assert.deepEqual(parseSaveCaption("my passport"), { name: "passport" });
    assert.deepEqual(parseSaveCaption("this is a document"), { name: null });
    assert.deepEqual(parseSaveCaption("save it under documents"), { name: null });
  });

  it("keeps captions about money with the receipt reader", () => {
    for (const c of ["passport fee 3000", "license renewal", "warranty bill", "paid for id card", "visa payment"]) assert.equal(parseSaveCaption(c), null, c);
  });

  it("leaves ordinary captions to the receipt reader", () => {
    assert.equal(parseSaveCaption("lunch"), null);
    assert.equal(parseSaveCaption("saved 200 on fuel"), null);
    assert.equal(parseSaveCaption(null), null);
  });
});

describe("parseNoteCaption", () => {
  it("reads a request to keep a photo as a note, with its title", () => {
    assert.deepEqual(parseNoteCaption("Save as notes for dieting"), { title: "dieting" });
    assert.deepEqual(parseNoteCaption("save this as a note"), { title: null });
    assert.deepEqual(parseNoteCaption("note: gym plan"), { title: "gym plan" });
    assert.deepEqual(parseNoteCaption("add to my notes about protein intake"), { title: "protein intake" });
    assert.deepEqual(parseNoteCaption("keep it in notes"), { title: null });
  });
  it("leaves other captions alone", () => {
    assert.equal(parseNoteCaption("save passport"), null);
    assert.equal(parseNoteCaption("lunch 500"), null);
    assert.equal(parseNoteCaption("noted, this is my id"), null);
    assert.equal(parseNoteCaption(null), null);
  });
});
