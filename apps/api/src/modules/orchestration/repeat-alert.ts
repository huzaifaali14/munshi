import { amountsInText } from "../ai/amount-guard";

const TOKEN = /[\p{L}\p{N}]+/gu;
/** Shorter texts ("paid ali 2000") are typed by hand, and the same one twice is usually two payments. */
const MIN_TOKENS = 6;
const MOVED = /\b(?:charged|debited|credited|deducted|withdrawn|withdrawal|deposited|sent|received|transferred|transfer|paid|payment|purchase[ds]?|spent|refund(?:ed)?)\b/i;
/** What a bank writes and people rarely do: an account, a card, a reference or a full date. */
const BANK = /\b(?:a\/?c|acct?|account|card|iban|raast|wallet|bal(?:ance)?|tid|trx|txn|tx|ref(?:erence)?|transaction|atm|pos)\b|\b\d{1,2}[-/. ](?:\d{1,2}|[a-z]{3,9})[-/. ,]+\d{2,4}\b/i;
/** Words beside a pasted alert that ask for something other than saving it. */
const ASKS_OTHER = /\?|\b(?:again|another|second|twice|delete|remove|erase|undo|cancel|change|update|edit|rename|correct|move|put|mark|make|under|category|was|is|not|note|remind|task)\b/i;

/** A pasted bank, card or wallet message about money that moved. */
export const isAlert = (text: string): boolean =>
  (text.match(TOKEN)?.length ?? 0) >= MIN_TOKENS && MOVED.test(text) && BANK.test(text) && amountsInText(text, 2).amounts.length > 0;

/** The separate alerts in a message: one per paragraph, or one per line when several lines are alerts by themselves. */
export function alertsIn(text: string): string[] {
  const found = text.split(/\n\s*\n/).flatMap((part) => {
    const lines = part.split("\n").filter(isAlert);
    return lines.length > 1 ? lines : isAlert(part) ? [part] : [];
  });
  return (found.length ? found : isAlert(text) ? [text] : []).map((a) => a.trim());
}

/** "[18/12/2026, 4:08 PM] Ali: ", put before each message when several are copied from WhatsApp. */
const COPIED = /^\[[^\]\n]*\d[^\]\n]*\]\s*[^:\n]{1,40}:/gm;

/** Finds the same words and numbers in the same order, whatever the case, spacing and punctuation between them. */
const sameWords = (text: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${(text.match(TOKEN) ?? []).join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "giu");

export interface AlertSplit {
  /** Alerts in the message that were already saved, as they were written then. */
  repeated: string[];
  /** The message without them, and without second copies of an alert in the message itself. */
  rest: string;
  /** An alert was in the message more than once. */
  doubled: boolean;
}

/** Takes alerts that were saved before out of a message. Null when there is nothing to take out, or when the user asks for something about them. */
export function splitRepeats(text: string, savedAlerts: string[]): AlertSplit | null {
  const alerts = alertsIn(text);
  if (alerts.length === 0) return null;
  const repeated: string[] = [];
  let rest = text.replace(COPIED, " ");
  for (const saved of new Set(savedAlerts)) {
    // The earlier copy may have had more around it ("save this: ..."), or this one may.
    const inner = sameWords(saved).test(rest) ? saved : alerts.find((a) => sameWords(a).test(saved));
    if (!inner || !sameWords(inner).test(rest)) continue;
    repeated.push(saved);
    rest = rest.replace(sameWords(inner), " ");
  }
  let doubled = false;
  for (const a of alertsIn(rest)) {
    let copies = 0;
    rest = rest.replace(sameWords(a), (m) => (copies++ ? " " : m));
    doubled ||= copies > 1;
  }
  if (repeated.length === 0 && !doubled) return null;
  rest = /[\p{L}\p{N}]/u.test(rest) ? rest.trim() : "";
  const beside = alertsIn(rest).reduce((r, a) => r.replace(a, " "), rest);
  return ASKS_OTHER.test(beside) ? null : { repeated, rest, doubled };
}

/** Whether what is left of the message still has something to save. */
export const hasMore = (rest: string): boolean => amountsInText(rest, 2).amounts.length > 0;
