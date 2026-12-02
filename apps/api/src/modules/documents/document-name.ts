const LEAD = /^(?:(?:it|this|that|is|its|it's|that's|under|as|to|in|into|on|my|the|a|an)(?=\s|$)\s*)+/i;

/** The name inside the user's words: "id front document" -> "id front", "under documents" -> null. */
export function documentName(words: string): string | null {
  const name = words
    .replace(/\b(?:documents?|docs?)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LEAD, "")
    .replace(/^[\s:,.-]+|[\s:,.-]+$/g, "");
  return name || null;
}

const AS_DOCUMENT = /^(?:please\s+)?(?:(?:it'?s|it\s+is|this\s+is|that'?s|that\s+is)\s+(?:an?\s+|my\s+)?|(?:save|store|keep|put|add)\s+(?:it\s+|this\s+|that\s+)?(?:(?:under|in|into|to|as)\s+)?(?:an?\s+|my\s+|the\s+)?)(?:documents?|docs?)[.!]?$/i;
const SAVE_AS = /^(?:please\s+)?save\s+(?:it\s+|this\s+|that\s+)?as\s+(.+)$/i;

/** "it's a document", "save it under documents", "save as ID card": sent after a photo, they ask to keep it in the vault. */
export function parseSaveFollowUp(text: string): { name: string | null } | null {
  const t = text.trim();
  if (AS_DOCUMENT.test(t)) return { name: null };
  const m = t.match(SAVE_AS);
  if (!m || /\b(?:notes?|tasks?|reminders?|expenses?|income|receipts?)\b/i.test(m[1]!)) return null;
  return { name: documentName(m[1]!) };
}
