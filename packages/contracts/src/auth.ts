import { z } from "zod";

export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  timezone: z.string(),
  default_currency: z.string(),
});

export type AuthUser = z.infer<typeof authUserSchema>;
