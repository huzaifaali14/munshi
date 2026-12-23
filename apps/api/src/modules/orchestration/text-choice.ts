import { closestNames } from "../../common/closest-name";
import { amountsInText } from "../ai/amount-guard";
import { AMOUNT, CURRENCY, currencyOf, splitDay, toMinor } from "../ai/rule-router";
import { documentName } from "../documents/document-name";

/** Something the user sent without saying what to do with it, such as a plain list. */
export interface BareText {
  items: string[];
  /** The list's own heading ("Shopping list:"), if it has one. */
  title: string | null;
}

export type TextChoice = { kind: "note" | "document"; name: string | null } | { kind: "expense" | "tasks" | "ignore" | "unclear" };

const MARKER = /^(?:\(?\d{1,2}\s*[.):]\s+|\d{1,2}[.)](?=\p{L})|\d{1,2}\s+-\s+|[-*•–▪]\s*|\[[ x]?\]\s*)/iu;
const MAX_ITEMS = 50;
const MAX_ITEM_WORDS = 12;
/** Lines without numbers or bullets only count as a list when they are this short. */
const MAX_PLAIN_WORDS = 4;
/** A line that starts like this asks for something, so the message is a request and not a thing to keep. */
const REQUEST =
  /^(?:please\s+|can you\s+|could you\s+|kindly\s+|and\s+|then\s+)*(?:delete|remove|clear|erase|show|list|send|get|give|find|search|change|rename|update|edit|move|set|mark|confirm|add|save|keep|store|note|task|todo|remind|record|log|create|make|spent|paid|received|earned|got|convert|undo|restore|bring|cancel|report|summary|tell|what|which|how|when|where|who|why|did|do|does|is|are|am|i|can|should)\b/i;
/** "tasks for today", "my notes": asks to see saved records. With a colon it is a list's own heading. */
const SHOWS = /^(?:(?:my|all|all my|the|open|pending)\s+)?(?:tasks|to-?dos|(?:to-?do|task) lists?|notes|reminders|expenses|documents|docs)\b(?!\s*[:\-])/i;
const MONEY = /\b(?:spen[dt]|spending|paid|pay|bought|buy|cost|price|expenses?|income|salary|earned|received|purchased?|bill|rent|fee|rs|rupees?|dollars?)\b/i;
const SMALL_TALK = /^(?:yes|yep|yeah|no|nope|ok(?:ay)?|sure|thanks?(?: you)?|thx|hi|hello|hey|salam|assalam\s?o?\s?alaikum|good (?:morning|evening|night|afternoon)|great|nice|cool|perfect|done|bye|hmm+)\b[\s!.]*$/i;

/** "yes", "thanks": says nothing that could be saved. */
export const isSmallTalk = (text: string): boolean => SMALL_TALK.test(text.trim());

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Whether the message only states something, without a question, a command or small talk. */
export function statesOnly(text: string): boolean {
  const t = text.trim();
  return /\p{L}{2}/u.test(t) && !t.includes("?") && !t.split("\n").some((l) => SMALL_TALK.test(l.trim()) || SHOWS.test(l.trim()) || REQUEST.test(l.trim().replace(MARKER, "")));
}

/** Whether an expense was read into a message that has neither an amount nor any talk of money. */
export const notAboutMoney = (text: string): boolean => statesOnly(text) && !MONEY.test(text) && amountsInText(text, 2).amounts.length === 0;

const MONEY_OUT = /\b(?:sent|paid|transferred|payment)\b[^\n.]{0,40}?\b(?:to|for|at)\s+(?!your\b|you\b)|\b(?:charged|debited|deducted|withdrawn|withdrawal|spent|purchase[ds]?|bought)\b|\bfrom your\s+(?:a\/?c|ac|account|card|wallet)/i;
const MONEY_IN = /\b(?:received|credited|deposited|earned|refund(?:ed)?|cashback)\b|\b(?:sent|transferred|paid) you\b|\b(?:to|in|into) your\s+(?:a\/?c|ac|account|wallet)/i;

/**
 * Which way money moved in the user's words: "PKR 2,500 sent to M.ARMAN ... from your AC" is out, "credited to your
 * account" is in. Null when the words say neither or both, and the model's reading stands.
 */
export function moneyDirection(text: string): "out" | "in" | null {
  const out = MONEY_OUT.test(text);
  const into = MONEY_IN.test(text);
  return out === into ? null : out ? "out" : "in";
}

/** "1. Bathroom tiles / 2. Cleaner / 3. soap": a list and nothing else. Null when it has amounts or asks for something. */
export function parseBareList(text: string): BareText | null {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > MAX_ITEMS + 1 || !notAboutMoney(text)) return null;
  const marked = lines.map((l) => MARKER.test(l));
  const heading = !marked[0] && marked.slice(1).every(Boolean) && lines.length > 2;
  const colon = !marked.some(Boolean) && /:$/.test(lines[0]!) && lines.length > 2;
  const body = heading || colon ? lines.slice(1) : lines;
  if (!marked.slice(heading ? 1 : 0).every(Boolean) && (marked.some(Boolean) || body.length < (colon ? 2 : 3) || body.some((l) => wordCount(l) > MAX_PLAIN_WORDS))) return null;
  const items = body.map((l) => l.replace(MARKER, "").trim());
  if (items.some((i) => !i || wordCount(i) > MAX_ITEM_WORDS)) return null;
  return { items, title: heading || colon ? lines[0]!.replace(/[:\-\s]+$/, "").slice(0, 100) || null : null };
}

/** The same shape for anything else the user sent: a list's lines, or the whole text as one item. */
export function asBareText(text: string): BareText {
  const list = parseBareList(text);
  if (list) return list;
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1 && lines.length <= MAX_ITEMS && lines.every((l) => MARKER.test(l))) return { items: lines.map((l) => l.replace(MARKER, "").trim()), title: null };
  const flat = text.replace(/\s+/g, " ").trim();
  // "things to pack: charger, socks and passport"
  const [, title = null, rest = flat] = flat.match(/^([^:,]{2,60}):\s+(.+)$/) ?? [];
  const parts = rest.split(/,(?!\d)\s*/).filter(Boolean);
  const items = [...parts.slice(0, -1), ...(parts.at(-1) ?? "").split(/\s+and\s+/i)].map((p) => p.replace(/^and\s+/i, "").replace(/[.\s]+$/, "")).filter(Boolean);
  if (parts.length > 1 && items.length > 2 && items.length <= MAX_ITEMS && items.every((i) => wordCount(i) <= MAX_PLAIN_WORDS)) return { items, title };
  return { items: [flat], title: null };
}

const MENU = /\b1\.\s*save (?:it|this|them) as (?:a )?notes?\b/i;
/** The model wrote the question above by itself, copying an earlier one. Only the server's own question can be answered. */
export const copiesQuestion = (reply: string): boolean => MENU.test(reply);

/** Our own two questions. The model is not shown them: it repeats them instead of letting the server ask. */
export const isServerQuestion = (reply: string): boolean => copiesQuestion(reply) || /^How much was it\? Send the /.test(reply);

export function textQuestion(t: BareText): string {
  const many = t.items.length > 1;
  return [
    many ? `I got a list of ${t.items.length} things. What should I do with it?` : "What should I do with this?",
    "1. Save it as a note",
    "2. Save it as a document",
    "3. Log it as an expense",
    many ? "4. Add each one as a task" : "4. Add it as a task",
    "5. Don't save it",
    'Reply with a number. To name a note or document, add it: "1 Shopping list".',
  ].join("\n");
}

export const amountQuestion = (t: BareText): string =>
  t.items.length > 1
    ? `How much was it? Send the total ("4500"), or the amount for each ("${t.items[0]} 3000, ${t.items[1]} 200"). Reply "cancel" to drop it.`
    : 'How much was it? Send the amount, for example "4500". Reply "cancel" to drop it.';

const IGNORE = /^(?:5|five|cancel|ignore|skip|discard|nothing|none|no|nope|stop|forget it|never ?mind|don'?t(?:\s+save(?:\s+(?:it|this|that))?)?)[.!)]?$/i;
const UNCLEAR = /^(?:yes|y|yep|yeah|ok(?:ay)?|sure|save(?:\s+(?:it|this|that))?|please|do it)[.!]?$/i;
const LEAD = String.raw`(?:please\s+)?(?:(?:it'?s|it\s+is|this\s+is|these\s+are|save|add|log|record|keep|make|as|it|this|that|them|these|to|in|my|the|an?)\s+)*`;
/** "1 Shopping list" or "note called Shopping list"; a plain "note buy milk" is a new note. */
const answer = (number: string, word: string) =>
  new RegExp(String.raw`^(?:(?:${number})[.)]?(?:\s+(?:(?:as|called|named|for)\s+)?(.+?))?|${LEAD}${word}(?:\s+(?:as|called|named|for)\s+(.+?))?)[.!]?$`, "i");
const NOTE = answer("1|one", "notes?");
const DOCUMENT = answer("2|two", "(?:docs?|documents?)");
const EXPENSE = new RegExp(`^(?:3|three|${LEAD}(?:expenses?|spending))[.!)]?$`, "i");
const TASKS = new RegExp(`^(?:4|four|${LEAD}(?:tasks?|to-?dos?|to-?do list))[.!)]?$`, "i");

/** The answer to textQuestion, or null when the user wrote about something else. */
export function parseTextChoice(text: string): TextChoice | null {
  const t = text.trim().replace(/^(?:option|number)\s+/i, "");
  if (t.includes("\n") || t.includes("?")) return null;
  if (/^(?:my|all|all my)\s+(?:tasks|to-?dos|notes|expenses|documents|docs)[.!]?$/i.test(t)) return null; // asks to see them
  if (IGNORE.test(t)) return { kind: "ignore" };
  if (UNCLEAR.test(t)) return { kind: "unclear" };
  if (EXPENSE.test(t)) return { kind: "expense" };
  if (TASKS.test(t)) return { kind: "tasks" };
  for (const [kind, re] of [["note", NOTE], ["document", DOCUMENT]] as const) {
    const m = t.match(re);
    // "1 coffee 500" is a new message, not a name for the list.
    const name = m?.[1] ?? m?.[2];
    if (m && (!name || (!/\d/.test(name) && wordCount(name) <= 6))) return { kind, name: name ? documentName(name) : null };
  }
  return null;
}

/** A list that already says what each thing cost ("tiles 3000 / soap 200"). Null unless every line does. */
export function pricedList(list: BareText, defaultCurrency: string): PricedItem[] | null {
  const out: PricedItem[] = [];
  for (const line of list.items) {
    const r = readAmount(line, defaultCurrency);
    if (!r?.words) return null;
    out.push({ name: r.words.slice(0, 100), amount_minor: r.amount_minor, currency: r.currency, day: null });
  }
  return out;
}

export interface PricedItem {
  name: string;
  amount_minor: number;
  currency: string;
  day: string | null;
}

const FILLER = /\b(?:the|total|totals?|all|of|it|was|is|for|in|rs|pkr|each|and|cost|around|about)\b|[:=.\-–·]/gi;

/** The one amount in a piece of text and the words around it. */
function readAmount(part: string, defaultCurrency: string): { amount_minor: number; currency: string; words: string } | null {
  const found = [...part.matchAll(new RegExp(String.raw`(?:\brs\.?\s*)?${AMOUNT}${CURRENCY}`, "gi"))];
  if (found.length !== 1) return null;
  const m = found[0]!;
  const currency = currencyOf(m[3], defaultCurrency);
  const amount_minor = toMinor(m[1]!, m[2], currency);
  return amount_minor == null ? null : { amount_minor, currency, words: part.replace(m[0], " ").replace(FILLER, " ").replace(/\s+/g, " ").trim() };
}

/**
 * Reads "4500", "total 4,500 yesterday", "3000, 200, 150" (one per item, in order) or "tiles 3000, soap 200".
 * Null when the reply doesn't fit the list, so nothing is ever saved under a guessed name or amount.
 */
export function parseItemAmounts(reply: string, list: BareText, defaultCurrency: string, today: string): PricedItem[] | null {
  const { rest, day } = splitDay(reply.trim(), today);
  const parts = rest.split(/\n|;|,(?!\d)|\s+and\s+/i).map((s) => s.trim().replace(MARKER, "")).filter(Boolean);
  const read: NonNullable<ReturnType<typeof readAmount>>[] = [];
  for (const part of parts) {
    const r = readAmount(part, defaultCurrency);
    if (!r) return null;
    read.push(r);
  }
  if (read.length === 0) return null;
  const item = (name: string, r: (typeof read)[number]): PricedItem => ({ name: name.slice(0, 100), amount_minor: r.amount_minor, currency: r.currency, day });
  if (read.every((r) => !r.words)) {
    if (read.length === 1) return [item(list.title ?? list.items.join(", "), read[0]!)];
    return read.length === list.items.length ? read.map((r, i) => item(list.items[i]!, r)) : null;
  }
  const out: PricedItem[] = [];
  for (const r of read) {
    const { names } = r.words ? closestNames(r.words, list.items) : { names: [] as string[] };
    if (names.length !== 1) return null;
    out.push(item(names[0]!, r));
  }
  return out;
}
