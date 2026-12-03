/** Calendar date (YYYY-MM-DD) in an IANA time zone. */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock components of an instant in a time zone. */
export function zonedParts(instantMs: number, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(new Date(instantMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

function offsetMs(instantMs: number, timeZone: string): number {
  const p = zonedParts(instantMs, timeZone);
  const truncated = Math.floor(instantMs / 60_000) * 60_000;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - truncated;
}

/**
 * The instant at which a time zone's wall clock shows the given local time.
 * Times skipped by a DST jump resolve to the equivalent moment after the jump.
 */
export function localToInstant(local: LocalParts, timeZone: string): number {
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  const first = asUtc - offsetMs(asUtc, timeZone);
  const second = asUtc - offsetMs(first, timeZone);
  return second;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** First and last calendar day (YYYY-MM-DD) of the month containing `dateIso`, or `back` months earlier. */
export function monthBounds(dateIso: string, back = 0): { from: string; to: string } {
  const [y, m] = dateIso.split("-").map(Number) as [number, number];
  const total = y * 12 + (m - 1) - back;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const pad = (n: number) => String(n).padStart(2, "0");
  return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(daysInMonth(year, month))}` };
}

export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export function weekdayOf(dateIso: string): Weekday {
  return WEEKDAYS[new Date(`${dateIso}T00:00:00Z`).getUTCDay()]!;
}

/** The nearest date that is this weekday, today included: looking back ("where did I spend on wednesday") or ahead ("due friday"). */
export function nearestWeekday(day: Weekday, todayIso: string, direction: "past" | "future"): string {
  const gap = WEEKDAYS.indexOf(day) - WEEKDAYS.indexOf(weekdayOf(todayIso));
  return direction === "past" ? addDaysIso(todayIso, -((7 - gap) % 7)) : addDaysIso(todayIso, (gap + 7) % 7);
}

/** `dateIso` (YYYY-MM-DD) moved by `days` calendar days. */
export function addDaysIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
