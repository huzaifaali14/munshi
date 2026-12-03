import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fixLinkNote, isBareLink, linksIn, parseLinkSave } from "./link-save";

const URL = "https://youtu.be/3uZhEvStOqU?si=oWQ5eByRSH0RH6VS";

describe("linksIn", () => {
  it("keeps links exactly, without sentence punctuation", () => {
    assert.deepEqual(linksIn(`see ${URL}.`), [URL]);
    assert.deepEqual(linksIn(`${URL} ${URL}`), [URL]);
    assert.deepEqual(linksIn("no link"), []);
  });
  it("tells a bare link from one with words", () => {
    assert.equal(isBareLink(` ${URL}\n`), true);
    assert.equal(isBareLink(`save ${URL}`), false);
    assert.equal(isBareLink("hello"), false);
  });
});

describe("parseLinkSave", () => {
  it("recognises requests without a name", () => {
    for (const t of ["Save it as docs", "save it", "save this link", "its a document", "save it as a note", "save this video for later", `Save this link as docs\n${URL}`, `save ${URL}`, `${URL} save it`]) {
      assert.deepEqual(parseLinkSave(t), { name: null }, t);
    }
  });
  it("keeps the user's name for it", () => {
    assert.deepEqual(parseLinkSave("save it as Upwork tips"), { name: "Upwork tips" });
    assert.deepEqual(parseLinkSave(`save this link as Upwork tips ${URL}`), { name: "Upwork tips" });
  });
  it("leaves everything else to the agent", () => {
    for (const t of [`what is ${URL}`, `remind me to watch ${URL}`, `save ${URL} and remind me tomorrow`, "save 500 for lunch", "save it as an expense", "save the photo", "nice"]) assert.equal(parseLinkSave(t), null, t);
  });
});

describe("fixLinkNote", () => {
  it("restores the link the user sent", () => {
    const note = { content: "Upwork video https://youtu.be/3uZhEvSt", title: null, tags: [] as string[] };
    fixLinkNote(note, [`keep this upwork video ${URL}`]);
    assert.deepEqual(note, { content: `Upwork video ${URL}`, title: null, tags: ["link"] });
  });
  it("does nothing when the user sent no link", () => {
    const note = { content: "see https://evil.example" };
    fixLinkNote(note, ["what does this pdf say?"]);
    assert.deepEqual(note, { content: "see https://evil.example" });
  });
});
