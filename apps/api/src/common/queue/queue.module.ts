import { Global, Inject, Module, OnApplicationShutdown } from "@nestjs/common";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "../../config/env";

export const REDIS = Symbol("REDIS");
export const INBOUND_QUEUE = Symbol("INBOUND_QUEUE");
export const INBOUND_QUEUE_NAME = "inbound-messages";

export interface InboundJob {
  inboundMessageId: string;
}

@Global()
@Module({
  providers: [
    // BullMQ requires maxRetriesPerRequest: null on its connections.
    { provide: REDIS, useFactory: () => new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null }) },
    {
      provide: INBOUND_QUEUE,
      inject: [REDIS],
      useFactory: (redis: IORedis) => new Queue<InboundJob>(INBOUND_QUEUE_NAME, { connection: redis }),
    },
  ],
  exports: [REDIS, INBOUND_QUEUE],
})
export class QueueModule implements OnApplicationShutdown {
  constructor(
    @Inject(INBOUND_QUEUE) private readonly queue: Queue,
    @Inject(REDIS) private readonly redis: IORedis,
  ) {}

  async onApplicationShutdown() {
    await this.queue.close();
    await this.redis.quit();
  }
}
