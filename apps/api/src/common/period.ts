import { monthBounds } from "./time";

export const PERIODS = ["today", "yesterday", "this_week", "last_week", "last_7_days", "last_30_days", "this_month", "last_month", "this_year", "last_year", "all_time"] as const;
export type Period = (typeof PERIODS)[number];

export interface DateRange {
  from: string;
  to: string;
  label: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
};
const addDays = (date: string, n: number) => iso(new Date(utc(date).getTime() + n * 86_400_000));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pretty = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
};
const span = (from: string, to: string) => (from === to ? pretty(from) : `${pretty(from)} to ${pretty(to)}`);

/** Calendar ranges for a period, relative to the user's local `today` (YYYY-MM-DD). Weeks start on Monday. */
export function resolvePeriod(period: Period, today: string): DateRange {
  const make = (from: string, to: string, name: string): DateRange => ({ from, to, label: `${name} (${span(from, to)})` });
  switch (period) {
    case "today":
      return { from: today, to: today, label: `today (${pretty(today)})` };
    case "yesterday": {
      const y = addDays(today, -1);
      return { from: y, to: y, label: `yesterday (${pretty(y)})` };
    }
    case "this_week": {
      const weekday = (utc(today).getUTCDay() + 6) % 7; // Monday = 0
      return make(addDays(today, -weekday), today, "this week");
    }
    case "last_week": {
      const weekday = (utc(today).getUTCDay() + 6) % 7;
      const start = addDays(today, -weekday - 7);
      return make(start, addDays(start, 6), "last week");
    }
    case "last_7_days":
      return make(addDays(today, -6), today, "the last 7 days");
    case "last_30_days":
      return make(addDays(today, -29), today, "the last 30 days");
    case "this_month": {
      const b = monthBounds(today);
      return make(b.from, today < b.to ? today : b.to, "this month");
    }
    case "last_month": {
      const b = monthBounds(today, 1);
      return make(b.from, b.to, "last month");
    }
    case "this_year":
      return make(`${today.slice(0, 4)}-01-01`, today, "this year");
    case "last_year": {
      const y = Number(today.slice(0, 4)) - 1;
      return make(`${y}-01-01`, `${y}-12-31`, "last year");
    }
    case "all_time":
      return { from: "1900-01-01", to: "2999-12-31", label: "all time" };
  }
}

/** The period of the same length immediately before `range`, for "vs previous" comparisons. Not defined for all time. */
export function previousRange(range: DateRange): DateRange | null {
  if (range.from === "1900-01-01") return null;
  const days = Math.round((utc(range.to).getTime() - utc(range.from).getTime()) / 86_400_000) + 1;
  const to = addDays(range.from, -1);
  const from = addDays(range.from, -days);
  return { from, to, label: span(from, to) };
}

const PHRASES: Array<[RegExp, Period]> = [
  [/\b(?:all[\s-]?time|ever|overall|till now|until now|so far|to date)\b/i, "all_time"],
  [/\b(?:last|past)\s+7\s+days\b|\b(?:last|past)\s+week\b(?!\s*s)/i, "last_7_days"],
  [/\blast\s+week\b/i, "last_week"],
  [/\b(?:last|past)\s+30\s+days\b/i, "last_30_days"],
  [/\bthis\s+week\b/i, "this_week"],
  [/\blast\s+month\b|\bprevious\s+month\b/i, "last_month"],
  [/\bthis\s+month\b|\bcurrent\s+month\b/i, "this_month"],
  [/\blast\s+year\b/i, "last_year"],
  [/\bthis\s+year\b|\bcurrent\s+year\b/i, "this_year"],
  [/\byesterday\b/i, "yesterday"],
  [/\btoday\b/i, "today"],
];

/** Finds a period phrase such as "last month" in free text. "last week" means the previous calendar week. */
export function parsePeriodPhrase(text: string): Period | null {
  if (/\blast\s+week\b/i.test(text)) return "last_week";
  for (const [re, period] of PHRASES) if (re.test(text)) return period;
  return null;
}
