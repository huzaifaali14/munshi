import { addDaysIso, nearestWeekday, WEEKDAYS, type Weekday } from "./time";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (word: string): number | null => {
  const i = MONTHS.indexOf(word.slice(0, 3).toLowerCase());
  return i < 0 ? null : i + 1;
};
const pad = (n: number) => String(n).padStart(2, "0");

function valid(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/**
 * A calendar day from the user's words: "yesterday", "monday", "3 dec", "december 3 2027", "3/12" (day first), "2026-12-03".
 * Without a year, "past" picks the most recent such day and "future" the next one. Null when the words are not one day.
 */
export function dayFromWords(words: string, today: string, direction: "past" | "future"): string | null {
  // "the 5th": this month's, or the nearest month in that direction which has it.
  const nth = words.trim().match(/^(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)$/i);
  if (nth) {
    const at = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
    for (let i = 0; i < 4; i++) {
      const m = direction === "future" ? at + i : at - i;
      const day = valid(Math.floor(m / 12), (m % 12) + 1, Number(nth[1]));
      if (day && (direction === "future" ? day >= today : day <= today)) return day;
    }
    return null;
  }
  const t = words.trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/[,.]/g, " ").replace(/\s+/g, " ").replace(/^(?:on|of|the)\s+/, "");
  if (t === "today") return today;
  if (t === "yesterday") return addDaysIso(today, -1);
  if (t === "tomorrow") return addDaysIso(today, 1);
  if (t === "day before yesterday") return addDaysIso(today, -2);
  if (t === "day after tomorrow") return addDaysIso(today, 2);
  const ago = t.match(/^(\d{1,3}) days? ago$/);
  if (ago) return addDaysIso(today, -Number(ago[1]));
  const day = t.replace(/^(?:last|this|next) /, "");
  if ((WEEKDAYS as readonly string[]).includes(day)) return nearestWeekday(day as Weekday, today, t.startsWith("next") ? "future" : t.startsWith("last") ? "past" : direction);

  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  let y: number | null = null;
  let m: number | null = null;
  let d: number | null = null;
  let parts = t.match(/^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/);
  if (parts) [d, m, y] = [Number(parts[1]), monthOf(parts[2]!), parts[3] ? Number(parts[3]) : null];
  parts ??= t.match(/^([a-z]+) (\d{1,2})(?: (\d{4}))?$/);
  if (parts && d === null) [m, d, y] = [monthOf(parts[1]!), Number(parts[2]), parts[3] ? Number(parts[3]) : null];
  const slash = t.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/);
  if (slash) [d, m, y] = [Number(slash[1]), Number(slash[2]), slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : null];
  if (!m || !d) return null;
  if (y) return valid(y, m, d);
  const year = Number(today.slice(0, 4));
  const same = valid(year, m, d);
  if (!same) return null;
  if (direction === "past") return same <= today ? same : valid(year - 1, m, d);
  return same >= today ? same : valid(year + 1, m, d);
}
