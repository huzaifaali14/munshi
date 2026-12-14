/**
 * Finds saved names that fit what the user typed. Receipts print a shop as "AHMED CASH & CARRY (PVT) LTD." while people
 * type "ahmed cash and carry" or "ahmad cash n carry", so a plain "contains" search misses it.
 */

/** Words that say nothing about which shop or record it is. */
const COMMON = new Set("and the a an of at from in on to my store stores shop mart ltd pvt limited private inc co company".split(" "));

const plainWords = (text: string): string[] =>
  (text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&|\+/g, " and ")
    .replace(/['’.]/g, "")
    .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map((w) => (w === "n" ? "and" : w));

/** Letter edits between two words; stops caring past `max`. */
function edits(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  if (short < 4 || /\d/.test(a + b)) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  const allowed = short >= 7 ? 2 : 1;
  return edits(a, b, allowed) <= allowed;
}

const MIN_SHARE = 0.6;

/**
 * The names that fit best. `sure` means they differ only in spacing, case, punctuation or "&"/"and"; otherwise they are
 * a spelling guess and the user should be told which name was used. Empty when nothing is close.
 */
export function closestNames(wanted: string, names: string[]): { names: string[]; sure: boolean } {
  const all = plainWords(wanted);
  const joined = all.join("");
  if (joined.length < 2) return { names: [], sure: false };
  const padded = ` ${all.join(" ")} `;
  const read = names.map((name) => ({ name, words: plainWords(name) }));

  const sure = read.filter((n) => ` ${n.words.join(" ")} `.includes(padded) || (joined.length >= 5 && n.words.join("").includes(joined)));
  if (sure.length) return { names: sure.map((n) => n.name), sure: true };

  const telling = all.filter((w) => !COMMON.has(w));
  const look = telling.length ? telling : all;
  const scored = read
    .map((n) => ({ name: n.name, share: look.filter((w) => n.words.some((x) => sameWord(w, x))).length / look.length, whole: sameWord(joined, n.words.join("")) }))
    .filter((n) => n.whole || n.share >= MIN_SHARE);
  const best = Math.max(0, ...scored.map((n) => (n.whole ? 1 : n.share)));
  return { names: scored.filter((n) => (n.whole ? 1 : n.share) === best).map((n) => n.name), sure: false };
}
