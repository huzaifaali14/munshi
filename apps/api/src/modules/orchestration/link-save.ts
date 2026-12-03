const URL_RE = /\bhttps?:\/\/[^\s<>"]+/gi;
const KEEP = /^(?:please\s+)?(?:(?:save|store|keep|add|bookmark)(?=\s|$)|(?:it'?s|this\s+is)(?=\s+an?\s+(?:doc|link)))\s*(.*)$/is;
const FILLER = /^(?:(?:it|this|that|these|the|an?|my|as|in|into|to|under|for\s+me|for\s+later|later|please|links?|urls?|videos?|articles?|page|post|site|website|docs?|documents?|notes?|bookmarks?)(?=$|[\s:.,!-])[\s:.,!-]*)+/i;
/** The message asks for something other than keeping a link, or for something on top of it: left to the agent. */
const OTHER_REQUEST = /\b(?:tasks?|todos?|remind(?:ers?)?|expenses?|income|receipts?|photos?|pictures?|images?|spent|paid|and|then|also)\b/i;
const MAX_NAME = 80;

/** Links in the text, exactly as written apart from punctuation that ends a sentence. */
export function linksIn(text: string): string[] {
  return [...new Set((text.match(URL_RE) ?? []).map((u) => u.replace(/[.,!?;:'")\]]+$/, "")))];
}

/** The message is only a link, with no words saying what to do with it. */
export const isBareLink = (text: string): boolean => linksIn(text).length > 0 && text.replace(URL_RE, "").trim() === "";

/** "save this link as docs <url>", "save it as Upwork tips" (sent after a link): what to call it, or null if it is something else. */
export function parseLinkSave(text: string): { name: string | null } | null {
  const m = text.replace(URL_RE, " ").replace(/\s+/g, " ").trim().match(KEEP);
  if (!m) return null;
  const rest = m[1]!;
  if (OTHER_REQUEST.test(rest)) return null;
  // Without a link in the message, only words that point back at one ("save it", "save as X") count: "save 500" is not about a link.
  if (linksIn(text).length === 0 && rest && !/^(?:it|this|that|as|in|under|to|the\s+(?:link|url|video|article|page|post)|links?|docs?|an?\s+(?:doc|link))/i.test(rest)) return null;
  const name = rest.replace(FILLER, "").replace(/^[\s:.,!-]+|[\s:.,!-]+$/g, "").slice(0, MAX_NAME);
  return { name: name || null };
}

/**
 * A model asked to keep a link may retype it wrongly or invent a title. When the note's link is not one the user sent, and
 * the user's latest message with links has exactly one, that link is used. Links and the tag do not need the user's words.
 */
export function fixLinkNote(note: { content: string; title?: string | null; tags?: string[] }, userTexts: string[]): void {
  const latest = [...userTexts].reverse().map(linksIn).find((l) => l.length > 0);
  if (!latest || linksIn(note.content).length !== 1) return;
  const link = linksIn(note.content)[0]!;
  const sent = userTexts.flatMap(linksIn);
  if (!sent.includes(link)) {
    if (latest.length !== 1) return;
    note.content = note.content.replace(link, () => latest[0]!);
  }
  if (!(note.tags ?? []).includes("link")) note.tags = [...(note.tags ?? []), "link"];
}
