import { documentName, parseSaveFollowUp } from "../documents/document-name";

export type Choice = { kind: "document"; name: string | null } | { kind: "expense" } | { kind: "both" } | { kind: "ignore" };

const NUMBERED = /^(?:option\s+|number\s+)?([1-4]|one|two|three|four)[.)]?(?:\s+(.+))?$/i;
const WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4" };
const EXPENSE = /^(?:please\s+)?(?:(?:it'?s|it\s+is|this\s+is|log|save|add|as|it|this|that)\s+)*(?:an?\s+|my\s+)?(?:expenses?|receipts?|bill)[.!]?$/i;
const BOTH = /^both[.!]?$/i;
const IGNORE = /^(?:cancel|ignore|skip|discard|nothing|none|no|never ?mind|don'?t\s+save(?:\s+(?:it|this|that))?)[.!]?$/i;
const DOCUMENT = /^(?:(?:as\s+)?(?:an?\s+)?(?:docs?|documents?)|(?:please\s+)?save(?:\s+(?:it|this|that))?)[.!]?$/i;
const MAX_NAME_WORDS = 6;

/** The user's answer to the question below, or null when they wrote about something else. `numbered` answers are just a digit. */
export function parseChoice(text: string): { choice: Choice; numbered: boolean } | null {
  const t = text.trim();
  const m = t.match(NUMBERED);
  if (m) {
    const n = WORDS[m[1]!.toLowerCase()] ?? m[1]!;
    const rest = m[2]?.trim();
    if (!rest) {
      const choice: Choice = n === "1" ? { kind: "document", name: null } : n === "2" ? { kind: "expense" } : n === "3" ? { kind: "both" } : { kind: "ignore" };
      return { choice, numbered: true };
    }
    // "1 ID card" names the document; "1 coffee 500" is an expense and not an answer.
    if (n !== "1" || /\d/.test(rest) || rest.split(/\s+/).length > MAX_NAME_WORDS) return null;
    return { choice: { kind: "document", name: documentName(rest) }, numbered: true };
  }
  if (EXPENSE.test(t)) return { choice: { kind: "expense" }, numbered: false };
  if (BOTH.test(t)) return { choice: { kind: "both" }, numbered: false };
  if (IGNORE.test(t)) return { choice: { kind: "ignore" }, numbered: false };
  if (DOCUMENT.test(t)) return { choice: { kind: "document", name: null }, numbered: false };
  const keep = parseSaveFollowUp(t);
  return keep ? { choice: { kind: "document", name: keep.name }, numbered: false } : null;
}

export function choiceQuestion(count: number, kind: "photo" | "file"): string {
  const what = count > 1 ? `these ${count} files` : `this ${kind}`;
  return [
    `What should I do with ${what}?`,
    count > 1 ? "1. Save them as documents" : "1. Save it as a document",
    count > 1 ? "2. Log them as expenses" : "2. Log it as an expense",
    "3. Both",
    count > 1 ? "4. Don't save them" : "4. Don't save it",
    count > 1 ? "Reply with a number. To pick for one file only, swipe to reply to its message." : 'Reply with a number. To name the document, add it: "1 ID card".',
  ].join("\n");
}
