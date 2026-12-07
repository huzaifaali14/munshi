import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { AiUsageService } from "../ai/ai-usage.service";
import { AiNotConfiguredError, AiTranscriptionService, ExtractionInvalidError, VoiceTooLongError } from "../ai/ai.module";
import { MediaService } from "./media.service";

export type VoiceResult = { ok: true; text: string } | { ok: false; error: string; reply: string };

const MAX_TRANSCRIPT_CHARS = 6000;

interface VoiceMessage {
  id: string;
  media_id: string | null;
  media_storage_key: string | null;
}

/**
 * Turns a voice note into text. The transcript is saved on the inbound message before anything acts on it,
 * so a retried job never transcribes (or bills) twice, and it then goes through the same router as typed text.
 */
@Injectable()
export class VoiceService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly media: MediaService,
    private readonly ai: AiTranscriptionService,
    private readonly usage: AiUsageService,
  ) {}

  async transcribe(userId: string, msg: VoiceMessage): Promise<VoiceResult> {
    const audio = await this.media.fetchAudio(userId, msg); // MediaRejectedError is handled by the caller
    if (!(await this.usage.reserve(userId))) return { ok: false, error: "ai_limit", reply: "You've reached today's voice note limit. Please type it instead." };

    let result;
    try {
      result = await this.ai.transcribe({ bytes: audio.bytes, mime: audio.kind.mime, ext: audio.kind.ext });
    } catch (err) {
      if (err instanceof AiNotConfiguredError) return { ok: false, error: "ai_not_configured", reply: "Voice notes aren't set up yet. Please type it instead." };
      if (err instanceof VoiceTooLongError) return { ok: false, error: "too_long", reply: "That voice note is too long. Please keep it under 5 minutes." };
      if (err instanceof ExtractionInvalidError) return { ok: false, error: "unreadable", reply: "I couldn't make that out. Please try again or type it." };
      throw err; // transient: the job is retried
    }
    await this.usage.addCost(userId, result.costMicros);

    const text = result.text.slice(0, MAX_TRANSCRIPT_CHARS).trim();
    if (!text) return { ok: false, error: "empty_transcript", reply: "I couldn't hear anything in that voice note." };
    await this.pool.query("UPDATE inbound_messages SET text = $2 WHERE id = $1", [msg.id, text]);
    return { ok: true, text };
  }
}
