import { z } from "zod";

export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  timezone: z.string(),
  default_currency: z.string(),
});

export type AuthUser = z.infer<typeof authUserSchema>;

export const whatsappStatusSchema = z.object({
  linked: z.boolean(),
  last_inbound_at: z.string().nullable(),
  reminder_templates: z.boolean(),
});

export const linkCodeSchema = z.object({
  code: z.string(),
  expires_in_seconds: z.number().int().positive(),
  business_number: z.string().nullable(),
});

export type WhatsappStatus = z.infer<typeof whatsappStatusSchema>;
export type LinkCode = z.infer<typeof linkCodeSchema>;

export const whatsappConsentSchema = z.object({ reminder_templates: z.boolean() });

export const accountDeleteSchema = z.object({ confirm: z.literal("DELETE") });

export const exportSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["queued", "ready", "failed"]),
  created_at: z.string(),
  expires_at: z.string().nullable(),
});
export type ExportJob = z.infer<typeof exportSchema>;
