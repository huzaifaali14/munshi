import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { csvCell, toCsv } from "./csv";

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    assert.equal(csvCell('Smith, "Bob"'), '"Smith, ""Bob"""');
    assert.equal(csvCell("line1\nline2"), '"line1\nline2"');
    assert.equal(csvCell("plain"), "plain");
    assert.equal(csvCell(null), "");
    assert.equal(csvCell(42), "42");
  });

  it("neutralises spreadsheet formulas in text", () => {
    assert.equal(csvCell("=HYPERLINK(\"http://evil\",\"x\")"), `"'=HYPERLINK(""http://evil"",""x"")"`);
    assert.equal(csvCell("+1+1"), "'+1+1");
    assert.equal(csvCell("-2+3"), "'-2+3");
    assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  });

  it("does not alter genuine negative numbers", () => {
    assert.equal(csvCell(-250), "-250");
  });

  it("builds rows with CRLF line endings", () => {
    assert.equal(toCsv(["a", "b"], [["1", "x,y"]]), 'a,b\r\n1,"x,y"\r\n');
  });
});
