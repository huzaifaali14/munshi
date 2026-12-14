import { CURRENCY_EXPONENTS, formatMoney, parseAmountText, type IntentAction, type RouterResult } from "@munshi/contracts";

const SUFFIX_ZEROS: Record<string, number> = { k: 3, thousand: 3, lakh: 5, lac: 5, m: 6, million: 6, crore: 7 };

/**
 * Every readable number in the text, in minor units ("45,256" -> 4525600, "2.5k" -> 250000). `marked` is true when at
 * least one of them is written with a separator or a suffix: those are the forms a model can misread, so only then is
 * the proposed amount held against the text.
 */
export function amountsInText(text: string, exponent: number): { amounts: number[]; marked: boolean } {
  const amounts: number[] = [];
  let marked = false;
  // The "1." and "2)" in front of list lines count the lines; they are not amounts.
  const body = text.replace(/^([ \t]*)\(?\d{1,2}[.)](?=\s*\p{L}|\s+\S)/gmu, "$1");
  for (const m of body.matchAll(/\d[\d.,]*\d|\d/g)) {
    const raw = m[0];
    const after = body.slice((m.index ?? 0) + raw.length).match(/^\s?(k|thousand|lakh|lac|m|million|crore)\b/i);
    const parsed = parseAmountText(raw, exponent);
    if (!parsed || parsed.minor <= 0) continue; // times, dates and phone numbers do not parse as amounts
    if (after || /[.,]/.test(raw)) marked = true;
    amounts.push(after ? parsed.minor * 10 ** SUFFIX_ZEROS[after[1]!.toLowerCase()]! : parsed.minor);
  }
  return { amounts, marked };
}

/**
 * A model that reads "45,256" as 45.256 would save the wrong amount without any error. The user's own digits are the
 * ground truth: if the message writes a number with a separator or suffix and none of its numbers equals the amount the model proposed, nothing is saved and
 * the user is asked instead. Messages without such numbers (a spoken "three thousand", or a plain 1200) pass through.
 */
export function guardAmounts(text: string, result: RouterResult): RouterResult {
  for (const action of result.actions) {
    if (action.type !== "expense.create" && action.type !== "income.create") continue;
    const { amount_minor, currency } = action.payload;
    const { amounts, marked } = amountsInText(text, CURRENCY_EXPONENTS[currency] ?? 2);
    if (!marked || amounts.includes(amount_minor)) continue;
    const options = [...new Set(amounts.filter((a) => a >= 100))].map((w) => formatMoney(w, currency)).join(" or ");
    const question = `I'm not sure about the amount: I read ${formatMoney(amount_minor, currency)}, but your message says ${options}. Please send it again with the amount, for example "spent 45256 on rent".`;
    return { actions: [{ type: "clarify", payload: { question } } as IntentAction], needs_clarification: true };
  }
  return result;
}
