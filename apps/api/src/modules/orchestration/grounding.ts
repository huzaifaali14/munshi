import { CURRENCY_EXPONENTS, parseAmountWithSuffix, type IntentAction } from "@munshi/contracts";
import { amountsInText } from "../ai/amount-guard";
import { currencyOf } from "../ai/rule-router";
import { linksIn } from "./link-save";

/**
 * A change the agent proposes must come from the user's own words. Tool results (stored notes, receipt fields,
 * document text) and the bot's earlier replies can carry text written by someone else, and a model can be talked
 * into acting on it. This check runs in code after the model, so even a fooled model cannot save what the user
 * never asked for: amounts and currencies must appear in the user's messages, and most of the words in a note,
 * task or reminder must too.
 */
export type GroundingProblem = { kind: "amount" } | { kind: "text" };

const MIN_GROUNDED_SHARE = 0.5;
const STOP = new Set(
  "the and for with that this from into onto about your you are was were will shall can could would should have has had not but all any its it's our out off per via than then them they their there here what when where which who whom why how also just only very more most some such each other been being does did doing done let lets make made need get got put add new please kindly".split(" "),
);
const SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP" };
const EVERY = /\b(?:all|every|everything|each|both)\b/i;
const DONE = /\b(?:done|did|finished|finish|complete[ds]?|completed|tick(?:ed)?|check(?:ed)?|mark)\b/i;
const DELETE = /\b(?:delete[ds]?|deleting|remove[ds]?|removing|trash|bin|erase|discard|scrap|wipe|drop|cancel|get rid|clear|del)\b/i;
const REOPEN = /\b(?:re-?open|undone|not done|open|undo|again)\b/i;
const RECURRING = /\b(?:every|daily|weekly|monthly|yearly|annually|each|repeat\w*)\b/i;

function words(text: string): string[] {
  return (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));
}

/** Same word, or one is a longer form of the other ("pick" / "picking"). */
const sameWord = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** Whether most words of a proposed text come from the user. */
export const saidByUser = (proposed: string, userTexts: string[]): boolean => textGrounded(proposed, words(userTexts.join("\n")));

/** A short add-on to the message before it: "from documents", "the invoice one", "yes the second". */
const ADD_ON = /^(?:(?:yes|no|from|in|on|it'?s|i mean)\b(?:\s+\S+){0,5}|(?:the|my|that|this)(?:\s+\S+){0,2})$/i;

/** The message being answered, with the one before it when this one only completes it. */
export function currentRequest(userTexts: string[]): string {
  const last = (userTexts[userTexts.length - 1] ?? "").trim();
  return (ADD_ON.test(last) && !last.includes("?") ? userTexts.slice(-2) : [last]).join("\n");
}

/** "delete all my expenses": the user means many records, however the model splits it up. */
export const asksForAll = (text: string): boolean => EVERY.test(text);

/**
 * How a change to a saved record describes its target, cut down to what the user actually said. The model often adds the
 * record's full name, date or "all" from a list it read; those parts are dropped instead of refusing the whole change, so
 * the server searches only by the user's words and asks them to pick when several records match. Values to write are
 * left alone: they are still checked by groundingProblem.
 */
export function narrowToUser(action: IntentAction, userTexts: string[]): IntentAction {
  const asked = currentRequest(userTexts);
  if (action.type !== "item.delete" && action.type !== "item.update" && action.type !== "item.restore" && action.type !== "expense.confirm") return action;
  const userText = userTexts.join("\n");
  const userWords = words(userText);
  const p = { ...action.payload };
  if (p.query && !words(p.query).every((w) => userWords.some((u) => sameWord(w, u)))) {
    p.query = p.query
      .split(/\s+/)
      .filter((token) => {
        const ws = words(token);
        return ws.length === 0 ? /^[^\p{L}\p{N}]*$/u.test(token) : ws.every((w) => userWords.some((u) => sameWord(w, u)));
      })
      .join(" ")
      .trim();
  }
  // Dates, amounts and "all" belong to one request. An earlier "this week" or "all" must not carry over to this one.
  if (p.period && !textGrounded(p.period, words(asked))) p.period = null;
  if (p.amount) {
    const parsed = parseAmountWithSuffix(p.amount, 2);
    const newAmount = "changes" in p ? p.changes?.amount : null;
    // "the uber was actually 550": 550 is the new amount, not how to find the record.
    const isNewAmount = !!newAmount && parseAmountWithSuffix(newAmount, 2)?.minor === parsed?.minor;
    if (!parsed || isNewAmount || !amountsInText(asked, 2).amounts.includes(parsed.minor)) p.amount = null;
  }
  if (p.all && !EVERY.test(asked)) p.all = false;
  return { ...action, payload: p } as IntentAction;
}

function textGrounded(proposed: string, userWords: string[]): boolean {
  const ws = words(proposed);
  if (ws.length === 0) return true;
  const grounded = ws.filter((w) => userWords.some((u) => sameWord(w, u))).length;
  return grounded / ws.length >= MIN_GROUNDED_SHARE;
}

function currencyGrounded(currency: string, defaultCurrency: string, userText: string): boolean {
  if (currency === defaultCurrency) return true;
  if ([...userText].some((ch) => SYMBOLS[ch] === currency)) return true;
  return (userText.match(/[\p{L}]+\.?/gu) ?? []).some((w) => currencyOf(w, "") === currency);
}

/** `userTexts` are only the user's own messages (the current one and their earlier turns), never tool output or bot replies. */
export function groundingProblem(action: IntentAction, userTexts: string[], defaultCurrency: string): GroundingProblem | null {
  const userText = userTexts.join("\n");
  const userWords = words(userText);
  switch (action.type) {
    case "expense.create":
    case "income.create": {
      const { amount_minor, currency } = action.payload;
      const { amounts } = amountsInText(userText, CURRENCY_EXPONENTS[currency] ?? 2);
      // No number at all from the user: they never asked to record money, so this is not a misread to ask about.
      if (amounts.length === 0) return { kind: "text" };
      if (!amounts.includes(amount_minor) || !currencyGrounded(currency, defaultCurrency, userText)) return { kind: "amount" };
      return null;
    }
    case "note.create": {
      const p = action.payload;
      // A link is kept exactly as the user sent it, never one the model altered or read somewhere else.
      const sent = new Set(linksIn(userText));
      if (linksIn(p.content).some((l) => !sent.has(l))) return { kind: "text" };
      return textGrounded([p.title ?? "", p.content, ...(p.tags ?? []).filter((t) => t !== "link")].join(" "), userWords) ? null : { kind: "text" };
    }
    case "task.create":
      return textGrounded(`${action.payload.title} ${action.payload.due_expression ?? ""}`, userWords) ? null : { kind: "text" };
    case "reminder.create": {
      const p = action.payload;
      if (p.recurrence_rule && !RECURRING.test(userText)) return { kind: "text" };
      return textGrounded(`${p.title} ${p.date_expression}`, userWords) ? null : { kind: "text" };
    }
    case "expense.recategorize":
      return words(action.payload.category).some((w) => userWords.some((u) => sameWord(w, u))) ? null : { kind: "text" };
    case "item.delete":
    case "item.update":
    case "item.restore":
    case "expense.confirm": {
      const p = action.payload;
      // The record must be described in the user's words, so text planted in a document cannot pick a target.
      if (p.query && !textGrounded(p.query, userWords)) return { kind: "text" };
      // The target may come from earlier messages ("delete it"), but the ask to delete must be in this message or the one
      // just before it ("delete the pharmacy receipt" + "from documents"), never only somewhere further back.
      if (action.type === "item.delete" && !DELETE.test(currentRequest(userTexts))) return { kind: "text" };
      if (!p.query && !p.all && action.type !== "expense.confirm" && !p.amount && !p.period) return { kind: "text" };
      if (p.all && !EVERY.test(userText)) return { kind: "text" };
      if (p.period && !textGrounded(p.period, userWords)) return { kind: "text" };
      const exp = (c?: string | null) => CURRENCY_EXPONENTS[currencyOf(c ?? "", defaultCurrency)] ?? 2;
      const said = (amount: string, currency?: string | null) => {
        const parsed = parseAmountWithSuffix(amount, exp(currency));
        return !!parsed && amountsInText(userText, exp(currency)).amounts.includes(parsed.minor);
      };
      if (p.amount && !said(p.amount)) return { kind: "amount" };
      const ch = "changes" in p ? p.changes : undefined;
      if (ch) {
        if (ch.amount && !said(ch.amount, ch.currency)) return { kind: "amount" };
        if (ch.currency && !currencyGrounded(currencyOf(ch.currency, defaultCurrency), defaultCurrency, userText)) return { kind: "amount" };
        for (const v of [ch.name, ch.content, ch.append, ch.when, ch.category]) if (v && !textGrounded(v, userWords)) return { kind: "text" };
        if (ch.status && !(ch.status === "done" ? DONE : REOPEN).test(userText)) return { kind: "text" };
      }
      return null;
    }
    // Keeping the user's own photo changes nothing else; a name they did not use is dropped by the agent, not refused.
    case "document.save":
    // Sending a saved file goes only to the same user who owns it, so even a request planted in a document cannot leak it.
    case "document.send":
    default:
      return null;
  }
}
