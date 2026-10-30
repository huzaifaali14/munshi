import { mkdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Global, Module } from "@nestjs/common";
import { env } from "../../config/env";

/** Private object storage. Files are never served from a public URL; access goes through authorized API routes. */
export abstract class StorageService {
  abstract put(key: string, data: Buffer): Promise<void>;
  abstract get(key: string): Promise<Buffer>;
  abstract delete(key: string): Promise<void>;
}

export class LocalStorageService extends StorageService {
  private readonly root: string;

  constructor(dir: string) {
    super();
    // repo root: dist/common/storage (or src/common/storage) -> ../../../../..
    this.root = path.resolve(__dirname, "../../../../..", dir);
  }

  private resolve(key: string): string {
    const full = path.resolve(this.root, key);
    if (full !== this.root && !full.startsWith(this.root + path.sep)) throw new Error("invalid storage key");
    return full;
  }

  async put(key: string, data: Buffer) {
    const file = this.resolve(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
  }

  async get(key: string) {
    return readFile(this.resolve(key));
  }

  async delete(key: string) {
    const file = this.resolve(key);
    await rm(file, { force: true });
    // Remove directories left empty (e.g. a per-user folder) so deletion leaves no trace of the owner.
    for (let dir = path.dirname(file); dir.startsWith(this.root + path.sep); dir = path.dirname(dir)) {
      try {
        await rmdir(dir);
      } catch {
        break; // not empty, or already gone
      }
    }
  }
}

@Global()
@Module({
  providers: [{ provide: StorageService, useFactory: () => new LocalStorageService(env.STORAGE_DIR) }],
  exports: [StorageService],
})
export class StorageModule {}
