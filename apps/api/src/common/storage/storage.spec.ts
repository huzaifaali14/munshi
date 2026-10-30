import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { LocalStorageService } from "./storage.module";

describe("LocalStorageService", () => {
  it("round-trips data and rejects path traversal", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "munshi-"));
    // An absolute dir wins over the repo-root prefix in path.resolve.
    const storage = new LocalStorageService(dir);
    await storage.put("u1/a.bin", Buffer.from("hello"));
    assert.equal((await storage.get("u1/a.bin")).toString(), "hello");
    await assert.rejects(storage.get("../../etc/passwd"), /invalid storage key/);
    await assert.rejects(storage.put("../escape", Buffer.from("x")), /invalid storage key/);
    await storage.put("u1/nested/b.bin", Buffer.from("x"));
    await storage.delete("u1/a.bin");
    await assert.rejects(storage.get("u1/a.bin"));
    assert.equal((await storage.get("u1/nested/b.bin")).toString(), "x"); // siblings are untouched
    await storage.delete("u1/nested/b.bin");
    assert.equal(existsSync(path.join(dir, "u1")), false); // empty parents are pruned
    assert.equal(existsSync(dir), true); // but never the root
    await rm(dir, { recursive: true });
  });
});
