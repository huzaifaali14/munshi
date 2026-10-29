import { Controller, Get, Inject } from "@nestjs/common";
import type { HealthResponse } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";

@Controller("health")
export class HealthController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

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
    return {
      status: postgres === "up" ? "ok" : "degraded",
      time: new Date().toISOString(),
      checks: { postgres },
    };
  }
}
