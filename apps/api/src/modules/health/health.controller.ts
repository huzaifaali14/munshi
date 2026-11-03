import { Controller, Get, Inject } from "@nestjs/common";
import type { HealthResponse } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import type IORedis from "ioredis";
import { PG_POOL } from "../../common/database/database.module";
import { REDIS } from "../../common/queue/queue.module";

@Controller("health")
export class HealthController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: IORedis,
  ) {}

  @Get()
  live(): HealthResponse {
    return { status: "ok", time: new Date().toISOString() };
  }

  @Get("ready")
  async ready(): Promise<HealthResponse> {
    const postgres = await this.pool.query("SELECT 1").then(
      () => "up" as const,
      () => "down" as const,
    );
    // Redis only carries the job queue, so losing it degrades the service without losing data.
    const redis = await this.redis.ping().then(
      () => "up" as const,
      () => "down" as const,
    );
    return {
      status: postgres === "up" && redis === "up" ? "ok" : "degraded",
      time: new Date().toISOString(),
      checks: { postgres, redis },
    };
  }
}
