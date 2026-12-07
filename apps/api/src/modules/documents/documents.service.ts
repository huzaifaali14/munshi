import { createHash, randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException, PayloadTooLargeException, UnprocessableEntityException, UnsupportedMediaTypeException } from "@nestjs/common";
import type { DocumentRecord } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { documentName } from "./document-name";
import { DocumentExpiryService } from "./document-expiry.service";
import { StorageService } from "../../common/storage/storage.module";
import { env } from "../../config/env";
import { sniffImageMime } from "../whatsapp/media-type";

export type DocType = DocumentRecord["document_type"];

interface Row {
  id: string;
  title: string | null;
  filename: string | null;
  mime_type: string;
  size_bytes: number;
  document_type: DocType;
  expiry_date: string | null;
  expiry_source: "user" | "ai" | null;
  analysis_status: DocumentRecord["analysis_status"];
  created_at: Date;
}

const COLUMNS = "id, title, filename, mime_type, size_bytes, document_type, to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date, metadata->>'expiry_source' AS expiry_source, analysis_status, created_at";

const toDto = (r: Row): DocumentRecord => ({
  id: r.id,
  title: r.title ?? r.filename ?? "Untitled",
  filename: r.filename,
  mime_type: r.mime_type,
  size_bytes: r.size_bytes,
  document_type: r.document_type,
  expiry_date: r.expiry_date,
  expiry_source: r.expiry_date ? r.expiry_source : null,
  analysis_status: r.analysis_status,
  created_at: r.created_at.toISOString(),
});

const OFFICE = "application/vnd.openxmlformats-officedocument.";
const OFFICE_PARTS: [part: string, mime: string][] = [
  ["word/document.xml", `${OFFICE}wordprocessingml.document`],
  ["xl/workbook.xml", `${OFFICE}spreadsheetml.sheet`],
  ["ppt/presentation.xml", `${OFFICE}presentationml.presentation`],
];
const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "text/plain": "txt",
  [OFFICE_PARTS[0]![1]]: "docx",
  [OFFICE_PARTS[1]![1]]: "xlsx",
  [OFFICE_PARTS[2]![1]]: "pptx",
};
export const extensionOf = (mime: string): string => EXTENSIONS[mime] ?? "bin";
export const SUPPORTED_FILES = "PDF, Word, Excel, PowerPoint and text files, and JPEG, PNG or WebP photos";

/** The real type comes from the bytes: PDFs, photos, Office files without macros, and plain text. Nothing else is kept. */
export function sniffDocumentMime(bytes: Buffer): string | null {
  if (bytes.length >= 5 && bytes.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x504b0304) return sniffOffice(bytes);
  return sniffImageMime(bytes) ?? (isPlainText(bytes) ? "text/plain" : null);
}

/** File names inside a zip are stored uncompressed. */
function sniffOffice(bytes: Buffer): string | null {
  if (!bytes.includes("[Content_Types].xml") || bytes.includes("vbaProject.bin")) return null;
  return OFFICE_PARTS.find(([part]) => bytes.includes(part))?.[1] ?? null;
}

const MARKUP = /<\s*(?:!doctype|html|head|body|script|svg|iframe|\?xml|\?php)\b/i;

function isPlainText(bytes: Buffer): boolean {
  if (bytes.length === 0) return false;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // eslint-disable-next-line no-control-regex
    return text.trim() !== "" && !/[\u0000-\u0008\u000e-\u001f\u007f]/.test(text) && !MARKUP.test(text);
  } catch {
    return false;
  }
}

/** Filenames are display text only (the storage key is generated), but keep them short and free of control characters. */
export function cleanFilename(raw: string | undefined): string | null {
  if (!raw) return null;
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    // keep the raw value
  }
  name = name.replace(/[\u0000-\u001f\u007f/\\]/g, "").trim().slice(0, 200);
  return name || null;
}

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
    private readonly expiry: DocumentExpiryService,
  ) {}

  async upload(userId: string, bytes: Buffer, filename: string | null): Promise<DocumentRecord> {
    return (await this.store(userId, bytes, filename)).document;
  }

  /** `created` is false when the same file was already in the vault. */
  async store(userId: string, bytes: Buffer, filename: string | null): Promise<{ document: DocumentRecord; created: boolean }> {
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new BadRequestException("Empty upload");
    if (bytes.length > env.MAX_MEDIA_BYTES) throw new PayloadTooLargeException("File is too large");
    const mime = sniffDocumentMime(bytes);
    if (!mime) throw new UnsupportedMediaTypeException(`Only ${SUPPORTED_FILES} are supported`);

    const sha = createHash("sha256").update(bytes).digest("hex");
    const existing = await withUserScope(this.pool, userId, async (c) =>
      (await c.query<Row>(`SELECT ${COLUMNS} FROM documents WHERE user_id = $1 AND sha256 = $2 AND deleted_at IS NULL`, [userId, sha])).rows[0],
    );
    if (existing) return { document: toDto(existing), created: false };

    const key = `${userId}/documents/${randomUUID()}`;
    await this.storage.put(key, bytes);
    try {
      return await withUserScope(this.pool, userId, async (c) => ({
        created: true,
        document: toDto(
          (
            await c.query<Row>(
              `INSERT INTO documents (user_id, storage_key, filename, title, mime_type, size_bytes, sha256, status, analysis_status)
               VALUES ($1, $2, $3, $3, $4, $5, $6, 'ready', $7) RETURNING ${COLUMNS}`,
              [userId, key, filename, mime, bytes.length, sha, env.AI_PROVIDER ? "pending" : "skipped"],
            )
          ).rows[0]!,
        ),
      }));
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      // A concurrent identical upload won the unique index: return that record.
      if ((err as { code?: string }).code === "23505") return this.store(userId, bytes, filename);
      throw err;
    }
  }

  /**
   * Keeps a photo the user already sent on WhatsApp: the one they replied to, else their latest from the last 30 minutes.
   * Without a name, the photo's own caption is used. `loggedExpense` means the receipt reader had saved it as an expense.
   */
  async storeRecentPhoto(
    userId: string,
    inboundMessageId: string,
    name: string | null,
    replyToProviderId: string | null,
  ): Promise<{ document: DocumentRecord; created: boolean; loggedExpense: boolean } | null> {
    const photo = (
      await this.pool.query<{ text: string | null; media_storage_key: string; logged: boolean }>(
        `SELECT m.text, m.media_storage_key,
                EXISTS (SELECT 1 FROM transactions t WHERE t.source_message_id = m.id AND t.user_id = $1 AND t.deleted_at IS NULL) AS logged
           FROM inbound_messages m
          WHERE m.user_id = $1 AND m.message_type = 'image' AND m.media_storage_key IS NOT NULL
            AND m.seq < (SELECT seq FROM inbound_messages WHERE id = $2)
            AND (m.received_at > now() - interval '30 minutes' OR m.provider_message_id = $3)
          ORDER BY (m.provider_message_id IS NOT DISTINCT FROM $3) DESC, m.seq DESC LIMIT 1`,
        [userId, inboundMessageId, replyToProviderId],
      )
    ).rows[0];
    if (!photo) return null;
    const title = cleanFilename(name ?? (photo.text ? documentName(photo.text) : null) ?? "Photo");
    const stored = await this.store(userId, await this.storage.get(photo.media_storage_key), title);
    return { ...stored, loggedExpense: photo.logged };
  }

  async list(userId: string, q?: string, type?: string, limit = 50): Promise<DocumentRecord[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<Row>(
          `SELECT ${COLUMNS} FROM documents
            WHERE user_id = $1 AND deleted_at IS NULL AND status = 'ready'
              AND ($2::text IS NULL OR search @@ websearch_to_tsquery('english', $2))
              AND ($3::text IS NULL OR document_type = $3)
            ORDER BY (expiry_date IS NULL), expiry_date, created_at DESC LIMIT $4`,
          [userId, q ?? null, type ?? null, limit],
        )
      ).rows.map(toDto),
    );
  }

  async update(userId: string, id: string, patch: { title?: string; document_type?: DocType; expiry_date?: string | null }): Promise<DocumentRecord> {
    const sets: string[] = [];
    const values: unknown[] = [id, userId];
    for (const [col, val] of Object.entries(patch)) {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    }
    // A date the user typed (or cleared) is theirs from now on.
    if (patch.expiry_date !== undefined) sets.push(patch.expiry_date ? `metadata = metadata || '{"expiry_source":"user"}'` : `metadata = metadata - 'expiry_source'`);
    return withUserScope(this.pool, userId, async (c) => {
      const row = (await c.query<Row>(`UPDATE documents SET ${sets.join(", ")} WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING ${COLUMNS}`, values)).rows[0];
      if (!row) throw new NotFoundException();
      return toDto(row);
    }).then(async (dto) => {
      if (patch.expiry_date !== undefined || patch.title !== undefined) await this.expiry.sync(userId, id, dto.title, dto.expiry_date);
      return dto;
    });
  }

  /** Queues another read of the file. Only blanks are filled, so edits the user made stay. */
  async rescan(userId: string, id: string): Promise<DocumentRecord> {
    if (!env.AI_PROVIDER) throw new UnprocessableEntityException("Document reading isn't set up");
    return withUserScope(this.pool, userId, async (c) => {
      const row = (
        await c.query<Row>(
          `UPDATE documents SET analysis_status = 'pending', analysis_attempts = 0, analysis_after = now(), metadata = metadata - 'analysis_error'
            WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL AND analysis_status <> 'pending' RETURNING ${COLUMNS}`,
          [id, userId],
        )
      ).rows[0];
      if (!row) throw new NotFoundException();
      return toDto(row);
    });
  }

  async file(userId: string, id: string): Promise<{ bytes: Buffer; mime: string; filename: string | null }> {
    const row = await withUserScope(this.pool, userId, async (c) =>
      (await c.query<{ storage_key: string; mime_type: string; filename: string | null }>("SELECT storage_key, mime_type, filename FROM documents WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [id, userId])).rows[0],
    );
    if (!row) throw new NotFoundException();
    return { bytes: await this.storage.get(row.storage_key), mime: row.mime_type, filename: row.filename };
  }

  /** Soft delete; the file itself is removed by the retention purge. */
  async remove(userId: string, id: string): Promise<void> {
    const n = await withUserScope(this.pool, userId, async (c) =>
      (await c.query("UPDATE documents SET deleted_at = now() WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [id, userId])).rowCount,
    );
    if (!n) throw new NotFoundException();
    await this.expiry.sync(userId, id, "", null);
  }
}
