import { z } from "zod";

const media = z.object({ id: z.string(), mime_type: z.string().optional(), caption: z.string().optional() }).passthrough();

const messageSchema = z
  .object({
    from: z.string(),
    id: z.string(),
    timestamp: z.string(),
    type: z.string(),
    text: z.object({ body: z.string() }).optional(),
    image: media.optional(),
    audio: media.optional(),
    document: media.extend({ filename: z.string().optional() }).optional(),
    context: z.object({ id: z.string().optional() }).passthrough().optional(),
  })
  .passthrough();

const statusSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    timestamp: z.string().optional(),
    recipient_id: z.string().optional(),
    errors: z.array(z.object({ code: z.number().optional(), title: z.string().optional() }).passthrough()).optional(),
  })
  .passthrough();

const valueSchema = z
  .object({
    metadata: z.object({ phone_number_id: z.string().optional() }).passthrough().optional(),
    messages: z.array(messageSchema).optional(),
    statuses: z.array(statusSchema).optional(),
  })
  .passthrough();

export const webhookPayloadSchema = z.object({
  object: z.string(),
  entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: valueSchema }).passthrough()) }).passthrough()),
});

export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;
export type InboundMessage = z.infer<typeof messageSchema>;
export type StatusEvent = z.infer<typeof statusSchema>;
