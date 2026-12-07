import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

// dist/config (or src/config) -> repo root
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const optional = z.string().min(1).optional();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  /** Number of reverse proxies in front of the API (so rate limits see the real client IP). */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),

  // Google sign-in is optional at boot so the API runs without credentials; auth routes return 503 until set.
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  GOOGLE_REDIRECT_URI: z.string().url().default("http://localhost:4000/api/v1/auth/google/callback"),
  SESSION_COOKIE_NAME: z.string().min(1).default("munshi_session"),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  /** Deleted accounts are kept this long (recoverable by support) before their data and files are purged. */
  ACCOUNT_RETENTION_DAYS: z.coerce.number().int().min(0).default(30),

  // WhatsApp Cloud API. Webhook routes return 503 until verify token and app secret are set;
  // outgoing messages are recorded but not sent until the access token and phone number id are set.
  WHATSAPP_VERIFY_TOKEN: optional,
  WHATSAPP_APP_SECRET: optional,
  WHATSAPP_ACCESS_TOKEN: optional,
  WHATSAPP_PHONE_NUMBER_ID: optional,
  WHATSAPP_DISPLAY_NUMBER: optional,
  GRAPH_API_VERSION: z.string().default("v21.0"),
  /** Overridable so tests can point at a fake Graph API. */
  GRAPH_API_BASE: z.string().url().default("https://graph.facebook.com"),

  // Receipt extraction. "mock" reads the extraction JSON from the image caption ("mock:{...}") for local
  // development and is refused in production. Real providers plug in behind AiExtractionService.
  AI_PROVIDER: z.enum(["mock", "openai"]).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENAI_MODEL: z.string().min(1).default("gpt-4o-mini"),
  OPENAI_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
  OPENAI_INPUT_USD_PER_MTOK: z.coerce.number().nonnegative().default(0),
  OPENAI_OUTPUT_USD_PER_MTOK: z.coerce.number().nonnegative().default(0),
  OPENAI_TRANSCRIBE_MODEL: z.string().min(1).default("gpt-4o-mini-transcribe"),
  /** Self-hosted reader (apps/reader). When set, files and voice notes are read there first and OpenAI is only the fallback. */
  READER_URL: z.string().url().optional(),
  READER_VOICE_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),
  /** Flat estimate per voice note in micro-USD (the API bills by audio length, which we do not parse). */
  OPENAI_TRANSCRIBE_MICROS_PER_CALL: z.coerce.number().int().nonnegative().default(0),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  /** Per user per day, in millionths of a USD (1000000 = $1). Needs the OPENAI_*_USD_PER_MTOK prices to mean anything. */
  DAILY_AI_COST_LIMIT_MICROS: z.coerce.number().int().nonnegative().default(1000000),
  DAILY_AI_CALL_LIMIT: z.coerce.number().int().positive().default(100),

  // Private object storage. Local disk for development; an S3-compatible driver replaces it in deployment.
  STORAGE_DIR: z.string().default(".data/storage"),
  MAX_MEDIA_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),

  // Phone numbers: AES-256-GCM key (32 bytes, base64) and HMAC pepper for lookups.
  /** Exchange rates, USD-based (ExchangeRate-API open endpoint; no key). Cached in memory. */
  FX_RATES_URL: z.string().url().default("https://open.er-api.com/v6/latest/USD"),
  FX_CACHE_MINUTES: z.coerce.number().int().positive().default(360),
  /** Default per-IP requests per minute. Only raise it to load-test from one machine. */
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(120),
  /** Enables GET /api/v1/metrics (Bearer). Unset means the endpoint is off. */
  METRICS_TOKEN: z.string().min(16).optional(),
  PHONE_ENCRYPTION_KEY: optional,
  PHONE_HASH_PEPPER: optional,
});

export type Env = z.infer<typeof envSchema>;

// A key left blank in an env file ("WHATSAPP_APP_SECRET=") means not set, not an empty value.
export const env: Env = envSchema.parse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));
