import { Injectable, Logger } from "@nestjs/common";
import { CURRENCY_EXPONENTS } from "@munshi/contracts";
import { z } from "zod";
import { env } from "../../config/env";

const ratesResponse = z.object({
  result: z.literal("success"),
  base_code: z.literal("USD"),
  time_last_update_unix: z.number().positive(),
  rates: z.record(z.number().positive()),
});

export interface RateTable {
  /** Units of each currency per 1 USD. */
  rates: Record<string, number>;
  /** When the provider last updated the rates. */
  updatedAt: Date;
}

/** Converts minor units between currencies through USD. Returns null if either currency has no rate. */
export function convertMinor(amountMinor: number, from: string, to: string, table: RateTable): number | null {
  const a = table.rates[from];
  const b = table.rates[to];
  if (!a || !b) return null;
  const fromExp = CURRENCY_EXPONENTS[from] ?? 2;
  const toExp = CURRENCY_EXPONENTS[to] ?? 2;
  const target = (amountMinor / 10 ** fromExp / a) * b * 10 ** toExp;
  const minor = Math.round(target);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Cross rate with sensible precision: 1 USD = 276.69 PKR, 1 PKR = 0.003614 USD. */
export function crossRate(from: string, to: string, table: RateTable): string | null {
  const a = table.rates[from];
  const b = table.rates[to];
  if (!a || !b) return null;
  const r = b / a;
  return r >= 100 ? r.toFixed(2) : r >= 1 ? r.toFixed(4).replace(/0+$/, "").replace(/\.$/, "") : r.toPrecision(4);
}

const STALE_LIMIT_MS = 7 * 24 * 3_600_000;

/**
 * Daily reference rates from a public source, cached in memory. Conversions are indicative (mid-market, not what a
 * bank or card would charge) and every answer says when the rates were last updated. A failed refresh falls back to
 * the last good table for up to a week; with nothing cached, callers get null and say so rather than guessing.
 */
@Injectable()
export class FxService {
  private readonly log = new Logger(FxService.name);
  private cache?: { table: RateTable; fetchedAt: number };
  private inflight?: Promise<RateTable | null>;

  async table(): Promise<RateTable | null> {
    const fresh = this.cache && Date.now() - this.cache.fetchedAt < env.FX_CACHE_MINUTES * 60_000;
    if (fresh) return this.cache!.table;
    this.inflight ??= this.refresh().finally(() => (this.inflight = undefined));
    return this.inflight;
  }

  private async refresh(): Promise<RateTable | null> {
    try {
      const res = await fetch(env.FX_RATES_URL, { signal: AbortSignal.timeout(6000), headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const parsed = ratesResponse.parse(await res.json());
      const table = { rates: parsed.rates, updatedAt: new Date(parsed.time_last_update_unix * 1000) };
      this.cache = { table, fetchedAt: Date.now() };
      return table;
    } catch (err) {
      this.log.warn(`exchange rate refresh failed: ${(err as Error).message}`);
      if (this.cache && Date.now() - this.cache.fetchedAt < STALE_LIMIT_MS) return this.cache.table;
      return null;
    }
  }
}
