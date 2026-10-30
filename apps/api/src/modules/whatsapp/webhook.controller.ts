import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  Query,
  RawBodyRequest,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import { StorageService } from "../../common/storage/storage.module";
import { env } from "../../config/env";
import { safeEqual } from "../auth/auth.util";
import { IngestionService } from "./ingestion.service";
import { verifySignature } from "./signature";
import { webhookPayloadSchema } from "./whatsapp.schemas";

const simulateSchema = z
  .object({
    from: z.string().regex(/^\d{8,15}$/),
    text: z.string().min(1).optional(),
    /** Base64 image; `text` becomes its caption. */
    image_base64: z.string().min(1).optional(),
    id: z.string().min(1).optional(),
    /** Provider id of the message being replied to (WhatsApp "reply" context). */
    reply_to: z.string().min(1).optional(),
  })
  .refine((v) => v.text || v.image_base64, "text or image_base64 required");

// Meta retries and bursts are legitimate; the signature check is the gate here.
@SkipThrottle()
@Controller("webhooks/whatsapp")
export class WebhookController {
  private readonly log = new Logger(WebhookController.name);

  constructor(
    private readonly ingestion: IngestionService,
    private readonly storage: StorageService,
  ) {}

  @Get()
  verify(
    @Query("hub.mode") mode: string | undefined,
    @Query("hub.verify_token") token: string | undefined,
    @Query("hub.challenge") challenge: string | undefined,
    @Res() res: Response,
  ) {
    if (!env.WHATSAPP_VERIFY_TOKEN) throw new ServiceUnavailableException();
    if (mode === "subscribe" && token && challenge && safeEqual(token, env.WHATSAPP_VERIFY_TOKEN)) {
      return res.status(200).type("text/plain").send(challenge);
    }
    throw new ForbiddenException();
  }

  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers("x-hub-signature-256") signature: string | undefined,
    @Body() body: unknown,
  ) {
    if (!env.WHATSAPP_APP_SECRET) throw new ServiceUnavailableException();
    if (!verifySignature(req.rawBody, signature, env.WHATSAPP_APP_SECRET)) throw new UnauthorizedException();

    const parsed = webhookPayloadSchema.safeParse(body);
    if (!parsed.success) {
      // Signed but unparsable: a retry cannot fix it, so acknowledge and keep the evidence in the logs.
      this.log.warn("unparsable webhook payload ignored");
      return { received: true };
    }
    await this.ingestion.ingest(parsed.data);
    return { received: true };
  }

  /** Development-only: injects a text message through the same ingestion path, without a signature. */
  @Post("test")
  @HttpCode(200)
  async simulate(@Body() body: unknown) {
    if (env.NODE_ENV === "production") throw new NotFoundException();
    const input = simulateSchema.parse(body);
    const id = input.id ?? `sim.${Date.now()}.${Math.random().toString(36).slice(2)}`;
    let mediaStorageKey: string | undefined;
    if (input.image_base64) {
      mediaStorageKey = `sim/${id}`;
      await this.storage.put(mediaStorageKey, Buffer.from(input.image_base64, "base64"));
    }
    const base = {
      from: input.from,
      id,
      timestamp: String(Math.floor(Date.now() / 1000)),
      ...(input.reply_to ? { context: { id: input.reply_to } } : {}),
    };
    const message = input.image_base64
      ? { ...base, type: "image", image: { id, caption: input.text } }
      : { ...base, type: "text", text: { body: input.text! } };
    await this.ingestion.ingest(
      { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { messages: [message] } }] }] },
      { mediaStorageKey },
    );
    return { received: true, id };
  }
}
