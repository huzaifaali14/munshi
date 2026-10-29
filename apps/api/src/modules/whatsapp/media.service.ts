import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { StorageService } from "../../common/storage/storage.module";
import { env } from "../../config/env";
import { ImageMime, sniffImageMime } from "./media-type";

export class MediaRejectedError extends Error {
  constructor(readonly reason: "too_large" | "unsupported_type" | "download_failed") {
    super(`media rejected: ${reason}`);
  }
}

export interface StoredMedia {
  key: string;
  mime: ImageMime;
  sha256: string;
  size: number;
  bytes: Buffer;
}

interface MediaRow {
  id: string;
  media_id: string | null;
  media_storage_key: string | null;
}

@Injectable()
export class MediaService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
  ) {}

  /** Fetches an image once, validates it by content, and keeps our own copy (Meta media URLs are temporary). */
  async fetchImage(userId: string, msg: MediaRow): Promise<StoredMedia> {
    const key = msg.media_storage_key ?? `${userId}/inbound/${msg.id}`;
    let bytes: Buffer;

    if (msg.media_storage_key) {
      bytes = await this.storage.get(key);
    } else {
      bytes = await this.download(msg.media_id);
      await this.storage.put(key, bytes);
      await this.pool.query("UPDATE inbound_messages SET media_storage_key = $2 WHERE id = $1", [msg.id, key]);
    }

    if (bytes.length > env.MAX_MEDIA_BYTES) throw new MediaRejectedError("too_large");
    const mime = sniffImageMime(bytes);
    if (!mime) throw new MediaRejectedError("unsupported_type");
    return { key, mime, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, bytes };
  }

  private async download(mediaId: string | null): Promise<Buffer> {
    if (!mediaId || !env.WHATSAPP_ACCESS_TOKEN) throw new MediaRejectedError("download_failed");
    const headers = { authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` };

    const meta = await fetch(`https://graph.facebook.com/${env.GRAPH_API_VERSION}/${mediaId}`, { headers });
    if (!meta.ok) throw this.failure(meta.status);
    const info = (await meta.json()) as { url?: string; file_size?: number };
    if (!info.url) throw new MediaRejectedError("download_failed");
    if (info.file_size && info.file_size > env.MAX_MEDIA_BYTES) throw new MediaRejectedError("too_large");

    const file = await fetch(info.url, { headers });
    if (!file.ok) throw this.failure(file.status);
    const declared = Number(file.headers.get("content-length") ?? 0);
    if (declared > env.MAX_MEDIA_BYTES) throw new MediaRejectedError("too_large");
    return Buffer.from(await file.arrayBuffer());
  }

  /** Transient provider errors are retried by the queue; other statuses are permanent. */
  private failure(status: number): Error {
    return status >= 500 || status === 429 ? new Error(`media download failed (${status})`) : new MediaRejectedError("download_failed");
  }
}
