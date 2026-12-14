import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { closestNames } from "./closest-name";

const SHOPS = ["AHMED CASH & CARRY (PVT) LTD.", "Metro Cash and Carry", "Al-Fatah", "Cafe Flo", "Imtiaz Super Market", "KFC"];
const find = (w: string) => closestNames(w, SHOPS);

describe("closestNames", () => {
  it("ignores case, punctuation, spacing and & versus and", () => {
    assert.deepEqual(find("ahmed cash and carry"), { names: ["AHMED CASH & CARRY (PVT) LTD."], sure: true });
    assert.deepEqual(find("ahmed cash n carry"), { names: ["AHMED CASH & CARRY (PVT) LTD."], sure: true });
    assert.deepEqual(find("alfatah"), { names: ["Al-Fatah"], sure: true });
    assert.deepEqual(find("cash and carry").names.length, 2);
  });
  it("offers a near spelling, but not as sure", () => {
    assert.deepEqual(find("ahmad cash and cary"), { names: ["AHMED CASH & CARRY (PVT) LTD."], sure: false });
    assert.deepEqual(find("imtiyaz"), { names: ["Imtiaz Super Market"], sure: false });
    assert.deepEqual(find("ahmed cash and carry store"), { names: ["AHMED CASH & CARRY (PVT) LTD."], sure: false });
  });
  it("finds nothing when nothing is close", () => {
    for (const w of ["uber", "kfb", "the", "", "shell petrol"]) assert.deepEqual(find(w).names, [], w);
  });
});
