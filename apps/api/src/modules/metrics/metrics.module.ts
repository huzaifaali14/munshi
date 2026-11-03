import { timingSafeEqual } from "node:crypto";
import { CallHandler, Controller, ExecutionContext, Get, Header, Inject, Injectable, Module, NestInterceptor, NotFoundException, Req, UnauthorizedException } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import type { Queue } from "bullmq";
import type { Request } from "express";
import type { Pool } from "@munshi/db";
import { Observable, tap } from "rxjs";
import { PG_POOL } from "../../common/database/database.module";
import { INBOUND_QUEUE, InboundJob } from "../../common/queue/queue.module";
import { env } from "../../config/env";
import { HttpStats, renderMetrics, type Sample } from "./prometheus";

export const httpStats = new HttpStats();

@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const http = context.switchToHttp();
    const started = Date.now();
    const done = (status: number) => httpStats.record(http.getRequest<Request>().method, status, Date.now() - started);
    return next.handle().pipe(
      tap({
        next: () => done(http.getResponse<{ statusCode: number }>().statusCode),
        error: (err: { getStatus?: () => number }) => done(err.getStatus?.() ?? 500),
      }),
    );
  }
}

const gauge = (name: string, help: string, value: number): Sample => ({ name, help, type: "gauge", values: [{ value }] });
const byLabel = (name: string, help: string, label: string, rows: Array<{ k: string; n: string }>): Sample => ({
  name,
  help,
  type: "gauge",
  values: rows.map((r) => ({ labels: { [label]: r.k }, value: Number(r.n) })),
});

/**
 * Operational gauges read straight from Postgres, so every instance reports the same truth and a stuck
 * queue shows up even if the process holding the job is gone. "Stuck" thresholds sit above the normal retry windows.
 */
@Injectable()
export class MetricsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(INBOUND_QUEUE) private readonly queue: Queue<InboundJob>,
  ) {}

  private async scalar(sql: string): Promise<number> {
    return Number((await this.pool.query<{ n: string }>(sql)).rows[0]?.n ?? 0);
  }

  async collect(): Promise<Sample[]> {
    const q = <T extends Record<string, string>>(sql: string) => this.pool.query<T>(sql).then((r) => r.rows);
    const [inbound, outbound, docs, stuckInbound, overdueReminders, overdueRecurring, stuckDocs, aiToday, queueCounts] = await Promise.all([
      q<{ k: string; n: string }>("SELECT status AS k, count(*) AS n FROM inbound_messages WHERE received_at > now() - interval '24 hours' GROUP BY status"),
      q<{ k: string; n: string }>("SELECT status AS k, count(*) AS n FROM outbound_messages WHERE created_at > now() - interval '24 hours' GROUP BY status"),
      q<{ k: string; n: string }>("SELECT analysis_status AS k, count(*) AS n FROM documents WHERE deleted_at IS NULL GROUP BY analysis_status"),
      this.scalar("SELECT count(*) AS n FROM inbound_messages WHERE (status = 'received' AND received_at < now() - interval '5 minutes') OR (status = 'processing' AND received_at < now() - interval '10 minutes')"),
      this.scalar("SELECT count(*) AS n FROM reminders WHERE status = 'active' AND next_fire_at < now() - interval '3 minutes'"),
      this.scalar("SELECT count(*) AS n FROM recurring_transactions WHERE active AND deleted_at IS NULL AND next_run_on < current_date - 1"),
      this.scalar("SELECT count(*) AS n FROM documents WHERE analysis_status = 'pending' AND deleted_at IS NULL AND created_at < now() - interval '15 minutes'"),
      q<{ calls: string; cost: string; users: string }>("SELECT coalesce(sum(calls),0) AS calls, coalesce(sum(cost_micros),0) AS cost, count(*) AS users FROM ai_usage WHERE day = current_date"),
      this.queue.getJobCounts("waiting", "active", "delayed", "failed").catch(() => ({}) as Record<string, number>),
    ]);

    return [
      byLabel("munshi_inbound_messages_24h", "Inbound WhatsApp messages received in the last 24 hours, by status", "status", inbound),
      byLabel("munshi_outbound_messages_24h", "Outbound WhatsApp messages created in the last 24 hours, by status", "status", outbound),
      byLabel("munshi_documents", "Vault documents by analysis status", "analysis", docs),
      gauge("munshi_inbound_stuck", "Inbound messages stuck in received or processing beyond the normal retry window", stuckInbound),
      gauge("munshi_reminders_overdue", "Active reminders more than 3 minutes past their fire time", overdueReminders),
      gauge("munshi_recurring_overdue", "Active recurring rules more than a day overdue", overdueRecurring),
      gauge("munshi_documents_analysis_stuck", "Documents waiting for analysis for more than 15 minutes", stuckDocs),
      gauge("munshi_ai_calls_today", "Model calls made today across all users", Number(aiToday[0]?.calls ?? 0)),
      gauge("munshi_ai_cost_micros_today", "Model spend today across all users, in millionths of a USD", Number(aiToday[0]?.cost ?? 0)),
      gauge("munshi_ai_users_today", "Users who used the model today", Number(aiToday[0]?.users ?? 0)),
      { name: "munshi_queue_jobs", help: "Inbound queue depth by state", type: "gauge", values: Object.entries(queueCounts).map(([state, value]) => ({ labels: { state }, value: Number(value) })) },
      ...httpStats.samples(),
    ];
  }
}

@Controller("metrics")
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  @Header("content-type", "text/plain; version=0.0.4; charset=utf-8")
  @Header("cache-control", "no-store")
  async scrape(@Req() req: Request): Promise<string> {
    // Off unless a token is configured; the route then does not exist as far as callers can tell.
    if (!env.METRICS_TOKEN) throw new NotFoundException();
    const given = Buffer.from((req.header("authorization") ?? "").replace(/^Bearer /i, ""));
    const want = Buffer.from(env.METRICS_TOKEN);
    if (given.length !== want.length || !timingSafeEqual(given, want)) throw new UnauthorizedException();
    return renderMetrics(await this.metrics.collect());
  }
}

@Module({
  controllers: [MetricsController],
  providers: [MetricsService, { provide: APP_INTERCEPTOR, useClass: HttpMetricsInterceptor }],
})
export class MetricsModule {}
