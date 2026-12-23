import { dayFromWords } from "../../common/day-words";
import { localToInstant, zonedParts } from "../../common/time";

export type DateResolution =
  | { kind: "resolved"; instant: number }
  | { kind: "ambiguous"; reason: string }
  | { kind: "invalid" };

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};

const DEFAULT_HOUR = 9;
const TONIGHT_HOUR = 20;
const PART_HOUR: Record<string, number> = { morning: DEFAULT_HOUR, afternoon: 14, evening: 18, night: TONIGHT_HOUR };
const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
/** "28 december", "jan 5th 2027", "28/12", "2026-12-28". A number followed by ":" or am/pm is a time, not a day or year. */
const NOT_TIME = String.raw`(?!\d|:|\s*(?:am|pm|a\.m|p\.m))`;
const CALENDAR_DAY = new RegExp(
  String.raw`\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}(?:/\d{4})?|\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}\b(?:,? 20\d\d${NOT_TIME})?|${MONTH} \d{1,2}(?:st|nd|rd|th)?${NOT_TIME}(?:,? 20\d\d${NOT_TIME})?|\d{1,2}(?:st|nd|rd|th)\b)`,
);

interface Clock {
  hour: number;
  minute: number;
}

/** null = no time given, "ambiguous" = needs AM/PM, "invalid" = nonsense. */
function parseTime(text: string): Clock | null | "ambiguous" | "invalid" {
  if (/\bnoon\b/.test(text)) return { hour: 12, minute: 0 };
  const m = text.match(/(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?=\s|$)/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3]?.[0];
  if (minute > 59) return "invalid";
  if (meridiem) {
    if (hour < 1 || hour > 12) return "invalid";
    if (meridiem === "p" && hour < 12) hour += 12;
    if (meridiem === "a" && hour === 12) hour = 0;
  } else if (hour > 23) {
    return "invalid";
  } else if (hour >= 1 && hour <= 12) {
    return "ambiguous"; // "5" or "9:30" could be morning or evening
  }
  return { hour, minute };
}

const addDays = (y: number, m: number, d: number, n: number) => {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
};

/**
 * Resolves a natural date/time phrase to an instant in the user's time zone. Deterministic by design:
 * anything that could mean two things (a bare weekday that is today, "next Friday", "5" with no AM/PM,
 * a time that has already passed) is reported as ambiguous so the user is asked, never guessed for.
 */
export function resolveDateExpression(expression: string, nowMs: number, timeZone: string): DateResolution {
  const text = expression.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return { kind: "invalid" };
  if (/^next (?:week|month|year)$/.test(text)) return { kind: "ambiguous", reason: `"${text}" could be any day of it.` };

  // Explicit ISO date/time.
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?(z|[+-]\d{2}:?\d{2})?$/);
  if (iso) {
    const [, y, mo, d, h, mi, zone] = iso;
    if (zone) {
      const ms = Date.parse(expression.trim().replace(" ", "T"));
      return Number.isNaN(ms) ? { kind: "invalid" } : { kind: "resolved", instant: ms };
    }
    const local = { year: Number(y), month: Number(mo), day: Number(d), hour: h ? Number(h) : DEFAULT_HOUR, minute: mi ? Number(mi) : 0 };
    const check = new Date(Date.UTC(local.year, local.month - 1, local.day));
    if (check.getUTCMonth() + 1 !== local.month || local.hour > 23 || local.minute > 59) return { kind: "invalid" };
    return { kind: "resolved", instant: localToInstant(local, timeZone) };
  }

  // Relative offsets.
  if (/^(?:in|after) half an hour$/.test(text)) return { kind: "resolved", instant: nowMs + 30 * 60_000 };
  const rel = text.replace(/^(in|after) an? /, "$1 1 ").match(/^(?:in|after) (\d{1,4}) ?(minutes?|mins?|hours?|hrs?|days?|weeks?)$/);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2]!;
    if (n < 1) return { kind: "invalid" };
    if (unit.startsWith("m")) return { kind: "resolved", instant: nowMs + n * 60_000 };
    if (unit.startsWith("h")) return { kind: "resolved", instant: nowMs + n * 3_600_000 };
    const now = zonedParts(nowMs, timeZone);
    const day = addDays(now.year, now.month, now.day, unit.startsWith("w") ? n * 7 : n);
    return { kind: "resolved", instant: localToInstant({ ...day, hour: now.hour, minute: now.minute }, timeZone) };
  }

  // Day word (today / tomorrow / weekday) plus optional time.
  const now = zonedParts(nowMs, timeZone);
  const todayDow = new Date(Date.UTC(now.year, now.month - 1, now.day)).getUTCDay();
  const words = text.split(" ");
  let dayOffset: number | null = null;
  let remainder = text;
  let defaultHour = DEFAULT_HOUR;

  const take = (w: string) => {
    remainder = remainder.replace(new RegExp(`\\b${w}\\b`), " ").trim();
  };

  const written = text.match(CALENDAR_DAY)?.[0];
  if (written) {
    const today = `${now.year}-${String(now.month).padStart(2, "0")}-${String(now.day).padStart(2, "0")}`;
    const day = dayFromWords(written.replace(" of ", " "), today, "future");
    if (!day) return { kind: "invalid" };
    dayOffset = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
    remainder = remainder.replace(written, " ").trim();
    const said = words.find((w) => w in WEEKDAYS);
    if (said) {
      if (WEEKDAYS[said] !== new Date(`${day}T00:00:00Z`).getUTCDay()) return { kind: "ambiguous", reason: `${written} is not a ${said}.` };
      take(said);
    }
  } else if (/\bday after tomorrow\b/.test(text)) {
    dayOffset = 2;
    remainder = remainder.replace(/\b(?:the )?day after tomorrow\b/, " ").trim();
  } else if (words.includes("tomorrow")) {
    dayOffset = 1;
    take("tomorrow");
  } else if (words.includes("tonight")) {
    dayOffset = 0;
    defaultHour = TONIGHT_HOUR;
    take("tonight");
  } else if (words.includes("today")) {
    dayOffset = 0;
    take("today");
  } else {
    const idx = words.findIndex((w) => w in WEEKDAYS);
    if (idx >= 0) {
      if (words[idx - 1] === "next") return { kind: "ambiguous", reason: `"next ${words[idx]}" can mean two different days` };
      const target = WEEKDAYS[words[idx]!]!;
      if (target === todayDow) return { kind: "ambiguous", reason: `that is today; did you mean today or next ${words[idx]}?` };
      dayOffset = (target - todayDow + 7) % 7;
      take(words[idx]!);
      remainder = remainder.replace(/\b(this|on)\b/g, " ").trim();
    }
  }

  remainder = remainder.replace(/,/g, " ").replace(/\b(?:on|at|this|the|in|by|o'?clock)\b/g, " ").replace(/\s+/g, " ").trim();
  // "tomorrow morning" has a usual hour; "5 in the evening" says which half of the day.
  const part = remainder.match(/\b(morning|afternoon|evening|night)\b/)?.[1];
  if (part) {
    if (dayOffset === null) dayOffset = 0;
    defaultHour = PART_HOUR[part]!;
    remainder = remainder.replace(new RegExp(`\\b${part}\\b`), " ").replace(/\s+/g, " ").trim();
    const hour = remainder.match(/^(\d{1,2})(:\d{2})?$/);
    if (hour && Number(hour[1]) >= 1 && Number(hour[1]) <= 11) remainder += part === "morning" ? " am" : " pm";
  }

  const clock = parseTime(remainder);
  // Words we did not understand mean we cannot be sure what was meant: "spent 20 on tea" is not a time.
  const leftover = (clock ? remainder.replace(/(?:^|\s)\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?(?=\s|$)|\bnoon\b/, "") : remainder).trim();
  if (leftover) return { kind: "invalid" };
  if (clock === "invalid") return { kind: "invalid" };
  if (clock === "ambiguous") return { kind: "ambiguous", reason: "is that AM or PM?" };

  if (dayOffset === null) {
    // Time only: fine if still ahead today, otherwise we would be guessing between today and tomorrow.
    if (!clock) return { kind: "invalid" };
    const instant = localToInstant({ year: now.year, month: now.month, day: now.day, ...clock }, timeZone);
    return instant > nowMs ? { kind: "resolved", instant } : { kind: "ambiguous", reason: "that time has already passed today; did you mean tomorrow?" };
  }

  const date = addDays(now.year, now.month, now.day, dayOffset);
  const when = clock ?? { hour: defaultHour, minute: 0 };
  const instant = localToInstant({ ...date, ...when }, timeZone);
  if (instant <= nowMs) return { kind: "ambiguous", reason: "that time has already passed; did you mean a later time?" };
  return { kind: "resolved", instant };
}
