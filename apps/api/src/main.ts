import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { raw } from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { env } from "./config/env";

async function bootstrap() {
  // rawBody is required to verify X-Hub-Signature-256 on WhatsApp webhooks.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  if (env.TRUST_PROXY > 0) app.set("trust proxy", env.TRUST_PROXY);
  app.setGlobalPrefix("api/v1");
  // "same-site": the dashboard (another port or subdomain of the same site) must be able to show receipt images.
  app.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
  // Vault uploads are the raw file body; every other route keeps the default JSON parser.
  app.use("/api/v1/documents", raw({ type: ["application/pdf", "image/jpeg", "image/png", "image/webp", "application/octet-stream"], limit: env.MAX_MEDIA_BYTES }));
  app.use(cookieParser());
  app.enableCors({ origin: env.WEB_ORIGIN, credentials: true });
  app.enableShutdownHooks();
  await app.listen(env.PORT);
}

bootstrap();
