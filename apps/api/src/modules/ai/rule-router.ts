import { exactPeriod } from "../../common/period";
import { resolveDateExpression } from "../organizer/date-expression";
import { dayFromWords } from "../../common/day-words";

const DAY_WORDS = String.raw`(?:today|yesterday|day before yesterday|\d{1,2}\s+days?\s+ago|(?:last|this|on)\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:on\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day|on\s+\d{4}-\d{2}-\d{2}|on\s+\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}|on\s+[a-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?)`;

/**
 * Splits a day out of what follows the amount: "uber yesterday" -> name "uber", day = yesterday's date.
 * The day is only taken when it resolves; otherwise the words stay in the name.
 */
export function splitDay(rest: string, today: string): { rest: string; day: string | null } {
  const m = rest.match(new RegExp(String.raw`(?:^|\s)(${DAY_WORDS})(?=\s|[.,!]|$)`, "i"));
  if (!m) return { rest, day: null };
  const day = dayFromWords(m[1]!.replace(/^on\s+/i, ""), today, "past");
  if (!day) return { rest, day: null };
  return { rest: rest.replace(m[0], " ").replace(/\s+/g, " ").trim(), day };
}

/** The words in a message that say this day ("3 days ago" for 2026-12-20), or null. */
export function wordsForDay(text: string, day: string, today: string): string | null {
  for (const m of text.matchAll(new RegExp(String.raw`(?<=^|\s)${DAY_WORDS}(?=\s|[.,!?]|$)`, "gi"))) if (dayFromWords(m[0].replace(/^on\s+/i, ""), today, "past") === day) return m[0].replace(/^on\s+/i, "");
  return null;
}

/** "groceries at imtiaz" with a Groceries category -> category Groceries, merchant "imtiaz". */
export function splitCategory(rest: string, categories: string[]): { merchant: string; category: string | null } {
  const norm = (s: string) => s.toLowerCase().replace(/s$/, "");
  const find = (word: string) => categories.find((c) => norm(c) === norm(word.trim())) ?? null;
  const at = rest.match(/^(.+?)\s+(?:at|from)\s+(.+)$/i);
  if (at && find(at[1]!)) return { merchant: at[2]!.trim(), category: find(at[1]!) };
  return { merchant: rest, category: find(rest) };
}
import { CURRENCY_EXPONENTS, parseAmountText, type IntentAction, type QUERY_OPERATIONS, type RouterResult } from "@munshi/contracts";
import type { RouterInput } from "./router";

/** Moves the decimal point right without floating-point arithmetic ("1.1", 3 -> "1100"). */
export function shiftDecimal(value: string, zeros: number): string {
  const [int = "0", frac = ""] = value.split(".");
  const padded = frac.padEnd(zeros, "0");
  const whole = (int + padded.slice(0, zeros)).replace(/^0+(?=\d)/, "");
  const rest = padded.slice(zeros);
  return rest ? `${whole}.${rest}` : whole;
}

const SUFFIX_ZEROS: Record<string, number> = { k: 3, lakh: 5, lac: 5, m: 6 };
export const AMOUNT = String.raw`(\d[\d,]*(?:\.\d+)?)(?:\s?(k|lakh|lac|m)\b)?`;
const CURRENCY_WORDS: Record<string, string> = { rs: "PKR", rupees: "PKR", rupee: "PKR", dollars: "USD", dollar: "USD", euro: "EUR", euros: "EUR", pound: "GBP", pounds: "GBP", dirham: "AED", dirhams: "AED" };
export const CURRENCY = String.raw`(?:\s*(${Object.keys(CURRENCY_EXPONENTS).join("|")}|rs\.?|rupees?|dollars?)\b\.?)?`;

/** Typed amounts are read with the same separator rules as receipts, so "45,256" is always forty-five thousand. */
export function toMinor(amount: string, suffix: string | undefined, currency: string): number | null {
  const parsed = parseAmountText(amount, CURRENCY_EXPONENTS[currency] ?? 2);
  if (!parsed || parsed.ambiguous) return null;
  const minor = suffix ? parsed.minor * 10 ** SUFFIX_ZEROS[suffix.toLowerCase()]! : parsed.minor;
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export function currencyOf(word: string | undefined, fallback: string): string {
  if (!word) return fallback;
  const w = word.toLowerCase().replace(/\.$/, "");
  return CURRENCY_WORDS[w] ?? w.toUpperCase();
}

export const ASK_WHEN = 'When should I remind you? For example: "remind me tomorrow 5pm to call Sam".';
export const ASK_PERIOD = 'Which period? For example: "last month", "this year" or "last 30 days".';

/** Whether these words are a day or time, even one that needs a question ("at 5": AM or PM?). A bare number is not. */
const saysWhen = (words: string, timezone: string): boolean => !/^\d+$/.test(words.trim()) && resolveDateExpression(words, Date.now(), timezone).kind !== "invalid";

/** Splits "call Sam tomorrow 5pm" or "tomorrow 5pm to call Sam" where the rest is a day or time and nothing else. */
function splitWhen(body: string, timezone: string): { title: string; when: string } | null {
  const words = body.split(/\s+/);
  const title = body.match(/^(?:to|about|that)\s+/i);
  if (title) {
    for (let i = 2; i < words.length; i++) {
      const when = words.slice(i).join(" ").replace(/[.!?]+$/, "");
      if (saysWhen(when, timezone)) return { title: words.slice(1, i).join(" "), when };
    }
    return null;
  }
  for (let i = 1; i < words.length - 1; i++) {
    if (!/^(?:to|about|that)$/i.test(words[i]!)) continue;
    const when = words.slice(0, i).join(" ").replace(/,$/, "");
    return saysWhen(when, timezone) ? { title: words.slice(i + 1).join(" "), when } : null;
  }
  return null;
}

const RECURRENCE: [RegExp, string][] = [
  [/\bevery\s+(?=(?:mon|tues|wednes|thurs|fri|satur|sun)day\b)/i, "FREQ=WEEKLY"],
  [/\b(?:every\s+day|daily)\b/i, "FREQ=DAILY"],
  [/\b(?:every\s+week|weekly)\b/i, "FREQ=WEEKLY"],
  [/\b(?:every\s+month|monthly)\b/i, "FREQ=MONTHLY"],
  [/\b(?:every\s+year|yearly|annually)\b/i, "FREQ=YEARLY"],
];

export const HELP =
  'I didn\'t catch that. You can send: "note: ...", "task: ...", "remind me tomorrow 5pm to call Sam", "spent 500 on lunch", "received 250000 from salary", "summary", "report", "biggest expense last month", "top items", "convert 50 usd to pkr", or a receipt photo.';

const act = (...actions: IntentAction[]): RouterResult => ({ actions, needs_clarification: false });
const clarify = (question: string): RouterResult => ({ actions: [{ type: "clarify", payload: { question } }], needs_clarification: true });

/**
 * Deterministic parser for explicit commands. It is the fallback when no AI provider is configured,
 * and it never invents data: anything it does not recognise becomes a clarification.
 */
export function routeByRules(input: RouterInput): RouterResult {
  const text = input.text.trim();
  let m: RegExpMatchArray | null;

  if ((m = text.match(/^note\s*[:\-]\s*([\s\S]+)$/i) ?? text.match(/^note\s+([\s\S]+)$/i))) {
    return act({ type: "note.create", payload: { content: m[1]!.trim() } });
  }

  if ((m = text.match(/^(?:task|todo)\s*[:\-]\s*([\s\S]+)$/i) ?? text.match(/^(?:task|todo)\s+(?!(?:lists?|for|due|today|tomorrow)\b)([\s\S]+)$/i))) {
        // "task buy nails tomorrow": the day is when it is due. A time that needs a question stays part of the title.
    const split = splitWhen(`to ${m[1]!.trim()}`, input.timezone);
    if (split && resolveDateExpression(split.when, Date.now(), input.timezone).kind === "resolved") return act({ type: "task.create", payload: { title: split.title, due_expression: split.when } });
    return act({ type: "task.create", payload: { title: m[1]!.trim() } });
  }

  if (/^remind\b/i.test(text)) {
    let rule: string | null = null;
    let body = text;
    for (const [re, value] of RECURRENCE) {
      if (re.test(body)) {
        rule = value;
        body = body.replace(re, " ").replace(/\s+/g, " ").trim();
        break;
      }
    }
    const split = splitWhen(body.replace(/^remind(?:\s+me)?\s*/i, ""), input.timezone);
    return split ? act({ type: "reminder.create", payload: { title: split.title, date_expression: split.when, recurrence_rule: rule } }) : clarify(ASK_WHEN);
  }

  // "got 2 shirts for 3000", "spent 3 hours cleaning": the number after the verb counts something else than money.
  const countsThings = (rest: string) => /\b(?:for|cost|costing)\s+(?:rs\.?\s*)?\d/i.test(rest) || /^(?:hours?|hrs?|minutes?|mins?|days?|weeks?|months?|years?)\b/i.test(rest);
  const money = (re: RegExp) => {
    const found = text.match(re);
    return found && countsThings(found[4]!.trim()) ? null : found;
  };
  if ((m = money(new RegExp(String.raw`^(?:spent|paid|expense)\s+(?:rs\.?\s*)?${AMOUNT}${CURRENCY}\s*(?:on|for|at)?\s*([\s\S]*)$`, "i")))) {
    const currency = currencyOf(m[3], input.defaultCurrency);
    const amount = toMinor(m[1]!, m[2], currency);
    if (amount == null) return clarify("I couldn't read that amount. Try something like: spent 500 on lunch.");
    const dated = splitDay(m[4]!.trim(), input.today);
    const named = splitCategory(dated.rest, input.expenseCategories);
    return act({
      type: "expense.create",
      payload: { merchant: named.merchant || "Expense", transaction_date: dated.day, amount_minor: amount, currency, category: named.category, payment_method: null },
    });
  }

  if ((m = money(new RegExp(String.raw`^(?:received|earned|got|income)\s+(?:rs\.?\s*)?${AMOUNT}${CURRENCY}\s*(?:from|as|for)?\s*([\s\S]*)$`, "i")))) {
    const currency = currencyOf(m[3], input.defaultCurrency);
    const amount = toMinor(m[1]!, m[2], currency);
    if (amount == null) return clarify("I couldn't read that amount. Try something like: received 250000 from salary.");
    const dated = splitDay(m[4]!.trim(), input.today);
    return act({ type: "income.create", payload: { source: dated.rest || "Income", amount_minor: amount, currency, received_on: dated.day } });
  }

  // Currency conversion: "convert 50 usd to pkr", "50 dollars in rupees", "usd to pkr". The server reads the amount and applies the rates.
  const WORD = Object.keys(CURRENCY_WORDS).join("|");
  const CUR = String.raw`([a-z]{3}|${WORD}|rs\.?)`;
  if ((m = text.match(new RegExp(String.raw`^(?:convert\s+)?(\d[\d,]*(?:\.\d+)?)(?:\s?(k|thousand|lakh|lac|m|million|crore)\b)?\s*${CUR}\s+(?:to|in|into)\s+${CUR}\s*$`, "i")))) {
    return act({ type: "query", payload: { operation: "convert", params: { amount: m[2] ? `${m[1]} ${m[2]}` : m[1]!, from: currencyOf(m[3], ""), to: currencyOf(m[4], "") } } });
  }
  if ((m = text.match(new RegExp(String.raw`^(convert\s+)?${CUR}\s+(?:to|in|into)\s+${CUR}\s*$`, "i")))) {
    const from = currencyOf(m[2], "");
    const to = currencyOf(m[3], "");
    // Without "convert" or an amount, only recognised currencies count, so ordinary sentences are not mistaken for a conversion.
    if (m[1] || (from in CURRENCY_EXPONENTS && to in CURRENCY_EXPONENTS)) return act({ type: "query", payload: { operation: "convert", params: { amount: "1", from, to } } });
  }

  // Questions about spending. A period phrase ("last month", "this year") is optional and defaults to this month.
  const periodIn = (rest: string) => (rest.trim() ? exactPeriod(rest) : "this_month");
  const ask = (operation: (typeof QUERY_OPERATIONS)[number], rest: string, extra: Record<string, unknown> = {}) => {
    const period = periodIn(rest);
    return period ? act({ type: "query", payload: { operation, params: { period, ...extra } } }) : clarify(ASK_PERIOD);
  };
  if ((m = text.match(/^(?:report|statement)\b([\s\S]*)$/i))) return ask("report", m[1]!.replace(/^\s*(?:for|of)\b/i, ""));
  if ((m = text.match(/^(?:biggest|largest|highest|max(?:imum)?)\s+(expense|expenses|spend|spending|income)\b([\s\S]*)$/i))) {
    return ask("top_transactions", m[2]!, { type: /income/i.test(m[1]!) ? "income" : "expense", limit: 1 });
  }
  if ((m = text.match(/^top\s+(expenses|merchants|items|categories|income)\b([\s\S]*)$/i))) {
    const what = m[1]!.toLowerCase();
    if (what === "merchants") return ask("top_merchants", m[2]!);
    if (what === "items") return ask("top_items", m[2]!);
    if (what === "categories") return ask("category_totals", m[2]!);
    return ask("top_transactions", m[2]!, { type: what === "income" ? "income" : "expense" });
  }
  if ((m = text.match(/^(?:average|avg|stats|statistics)\b([\s\S]*)$/i))) {
    const income = /\bincome\b/i.test(m[1]!);
    return ask("stats", m[1]!.replace(/\b(?:expenses?|spending|spend|income)\b/gi, ""), { type: income ? "income" : "expense" });
  }

  if ((m = text.match(/^summary\b([\s\S]*)$/i)) && m[1]!.replace(/[?.!\s]/g, "")) return ask("summary", m[1]!);
  if (m) return act({ type: "query", payload: { operation: "summary", params: {} } });
  if (/^(?:categories|spending by category)$/i.test(text)) return act({ type: "query", payload: { operation: "category_totals", params: {} } });
  if ((m = text.match(/^(?:search|find)\s+(.+)$/i))) return act({ type: "query", payload: { operation: "search", params: { q: m[1]!.trim() } } });
  if (/^(?:recent|last|latest)\s+expenses$/i.test(text)) return act({ type: "query", payload: { operation: "list_transactions", params: {} } });

  return clarify(HELP);
}
