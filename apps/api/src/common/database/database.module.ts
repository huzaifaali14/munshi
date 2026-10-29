import { Global, Inject, Module, OnApplicationShutdown } from "@nestjs/common";
import { createPool, Pool } from "@munshi/db";
import { env } from "../../config/env";

export const PG_POOL = Symbol("PG_POOL");

@Global()
@Module({
  providers: [{ provide: PG_POOL, useFactory: () => createPool(env.DATABASE_URL) }],
  exports: [PG_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown() {
    await this.pool.end();
  }
}
