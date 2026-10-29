import { daysInMonth, localToInstant, zonedParts } from "../../common/time";

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export interface Rule {
  freq: Freq;
  interval: number;
}

/** Supports the subset of RRULE the product needs: FREQ and INTERVAL. Anything else is rejected. */
export function parseRule(rule: string): Rule | null {
  const map = new Map<string, string>();
  for (const part of rule.split(";")) {
    const [k, v] = part.split("=");
    if (!k || !v || map.has(k)) return null;
    map.set(k, v);
  }
  const freq = map.get("FREQ");
  const interval = map.has("INTERVAL") ? Number(map.get("INTERVAL")) : 1;
  const allowed = new Set(["FREQ", "INTERVAL"]);
  if ([...map.keys()].some((k) => !allowed.has(k))) return null;
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null;
  if (!Number.isInteger(interval) || interval < 1 || interval > 366) return null;
  return { freq, interval };
}

/** The k-th occurrence after the anchor, keeping the same local wall-clock time (and day-of-month, clamped). */
function occurrence(anchorMs: number, rule: Rule, k: number, timeZone: string): number {
  const a = zonedParts(anchorMs, timeZone);
  const n = k * rule.interval;
  let { year, month, day } = a;

  if (rule.freq === "DAILY" || rule.freq === "WEEKLY") {
    const shifted = new Date(Date.UTC(year, month - 1, day + n * (rule.freq === "WEEKLY" ? 7 : 1)));
    year = shifted.getUTCFullYear();
    month = shifted.getUTCMonth() + 1;
    day = shifted.getUTCDate();
  } else {
    const months = rule.freq === "YEARLY" ? n * 12 : n;
    const total = year * 12 + (month - 1) + months;
    year = Math.floor(total / 12);
    month = (total % 12) + 1;
    day = Math.min(a.day, daysInMonth(year, month)); // Jan 31 + 1 month -> Feb 28/29
  }
  return localToInstant({ year, month, day, hour: a.hour, minute: a.minute }, timeZone);
}

/**
 * First occurrence strictly after `afterMs`. Anchoring on the original schedule (not the previous fire)
 * keeps "the 31st" from drifting to the 28th forever after a short month.
 */
export function nextOccurrence(ruleText: string, anchorMs: number, timeZone: string, afterMs: number): number | null {
  const rule = parseRule(ruleText);
  if (!rule) return null;
  for (let k = 1; k <= 20_000; k++) {
    const t = occurrence(anchorMs, rule, k, timeZone);
    if (t > afterMs) return t;
  }
  return null;
}
