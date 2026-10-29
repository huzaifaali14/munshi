import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

// dist/config (or src/config) -> repo root
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),

  // Google sign-in is optional at boot so the API runs without credentials; auth routes return 503 until set.
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GOOGLE_REDIRECT_URI: z.string().url().default("http://localhost:4000/api/v1/auth/google/callback"),
  SESSION_COOKIE_NAME: z.string().min(1).default("munshi_session"),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
});

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);
