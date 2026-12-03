import { WEEKDAYS, weekdayOf } from "../../common/time";

/**
 * A model can state an amount no tool returned, or put the wrong weekday next to a date. Both read as facts about the
 * user's money, so answers are checked in code: every money-like number must appear in what the model was given, and
 * a weekday written next to a date must be that date's weekday. Returns what is wrong, or null.
 */
export function answerProblem(answer: string, evidence: string[], today: string): string | null {
  const known = new Set(evidence.flatMap(numbersIn));
  const invented = moneyIn(answer).filter((n) => !known.has(n));
  if (invented.length > 0) return `these numbers are not in any tool result or user message: ${invented.join(", ")}`;

  for (const { weekday, iso } of datedWeekdays(answer, today)) {
    if (weekdayOf(iso) !== weekday) return `${iso} is a ${weekdayOf(iso)}, not a ${weekday}`;
  }
  return null;
}

const toNumber = (raw: string) => Number(raw.replace(/,/g, ""));
const SUFFIX: Record<string, number> = { k: 1e3, thousand: 1e3, lakh: 1e5, lac: 1e5, m: 1e6, million: 1e6, crore: 1e7 };

function numbersIn(text: string): number[] {
  return [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)(?:\s?(k|thousand|lakh|lac|m|million|crore)\b)?/gi)].flatMap((m) => {
    const n = toNumber(m[1]!);
    return m[2] ? [n, n * SUFFIX[m[2].toLowerCase()]!] : [n];
  });
}

/** Numbers written as money: next to a currency, or with decimals or thousands separators. Plain counts and dates are not checked. */
function moneyIn(text: string): number[] {
  return [...text.matchAll(/(?:\b([A-Z]{3})\s?|(?:\brs\.?|[$€£₨₹])\s?)?(\d[\d,]*(?:\.\d+)?)(?:\s(PKR|USD|EUR|GBP|AED|SAR|INR|rupees|dollars)\b)?/gi)]
    .filter((m) => m[0].length > m[2]!.length || /\d,\d{3}|\.\d{2}$/.test(m[2]!))
    .filter((m) => !m[1] || (m[1] === m[1].toUpperCase() && !MONTH_NAMES.has(m[1].toLowerCase())))
    .map((m) => toNumber(m[2]!.replace(/,$/, "")));
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_NAMES = new Set(MONTHS.map((m) => m.slice(0, 3)));
const MONTH = `(${MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`).join("|")})`;
const DAY = `(${WEEKDAYS.join("|")})`;

function datedWeekdays(text: string, today: string): Array<{ weekday: string; iso: string }> {
  const found: Array<{ weekday: string; iso: string }> = [];
  const add = (weekday: string, year: string | undefined, month: string, day: string) => {
    const m = MONTHS.findIndex((name) => name.startsWith(month.toLowerCase().slice(0, 3))) + 1;
    // Without a year the date could be either side of new year, so it is only checked when one is written or it is recent.
    const iso = `${year ?? today.slice(0, 4)}-${String(m).padStart(2, "0")}-${day.padStart(2, "0")}`;
    if (!Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) && (year || m === Number(today.slice(5, 7)))) found.push({ weekday: weekday.toLowerCase(), iso });
  };
  for (const m of text.matchAll(new RegExp(`\\b${DAY},?\\s+(?:the\\s+)?${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, "gi"))) add(m[1]!, m[4], m[2]!, m[3]!);
  for (const m of text.matchAll(new RegExp(`\\b${DAY},?\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(\\d{4}))?`, "gi"))) add(m[1]!, m[4], m[3]!, m[2]!);
  for (const m of text.matchAll(new RegExp(`${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\s*\\(${DAY}\\)`, "gi"))) add(m[4]!, m[3], m[1]!, m[2]!);
  for (const m of text.matchAll(new RegExp(`\\b${DAY},?\\s+\\(?(\\d{4}-\\d{2}-\\d{2})|(\\d{4}-\\d{2}-\\d{2})\\s*\\(${DAY}\\)`, "gi"))) found.push({ weekday: (m[1] ?? m[4])!.toLowerCase(), iso: (m[2] ?? m[3])! });
  return found;
}
