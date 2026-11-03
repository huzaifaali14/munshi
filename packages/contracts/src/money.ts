import { z } from "zod";

export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, "ISO 4217 code");

/** Integer minor units (e.g. PKR 4,250.00 -> 425000). Never a float. */
export const minorAmountSchema = z.number().int().positive().safe();

export const moneySchema = z.object({
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
});

export type Money = z.infer<typeof moneySchema>;

/** "PKR 4,250.00". `exponent` is the currency's number of minor-unit digits (PKR 2, JPY 0, KWD 3). */
export function formatMinor(amountMinor: number, currency: string, exponent: number): string {
  const negative = amountMinor < 0;
  const abs = Math.abs(amountMinor);
  const divisor = 10 ** exponent;
  const whole = Math.floor(abs / divisor).toLocaleString("en-US");
  const fraction = exponent > 0 ? `.${String(abs % divisor).padStart(exponent, "0")}` : "";
  return `${negative ? "-" : ""}${currency} ${whole}${fraction}`;
}

/** Minor-unit digits per supported currency; mirrors the `currencies` table seed. */
export const CURRENCY_EXPONENTS: Record<string, number> = {
  PKR: 2, USD: 2, EUR: 2, GBP: 2, AED: 2, SAR: 2, INR: 2, CAD: 2, AUD: 2, CNY: 2, TRY: 2, QAR: 2, OMR: 3, KWD: 3, BHD: 3, JPY: 0,
};

export function formatMoney(amountMinor: number, currency: string): string {
  return formatMinor(amountMinor, currency, CURRENCY_EXPONENTS[currency] ?? 2);
}

/** "4,250.50" -> 425050. Returns null for anything that is not a plain positive amount with valid precision. */
export function parseMajor(input: string, exponent: number): number | null {
  const cleaned = input.trim().replace(/,/g, "");
  const m = cleaned.match(/^(\d+)(?:\.(\d*))?$/);
  if (!m) return null;
  const fraction = m[2] ?? "";
  if (fraction.length > exponent) return null;
  const minor = Number(m[1] + fraction.padEnd(exponent, "0"));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export interface ParsedAmount {
  minor: number;
  /** The text could be read two ways (for example "1.234" on a 2-decimal currency); a person should confirm. */
  ambiguous: boolean;
}

/**
 * Reads an amount exactly as printed on a receipt or typed by a person, without trusting a model's reading of
 * the separators. "45,256" is forty-five thousand two hundred fifty-six, never 45.256.
 *
 * - Both "." and ",": the one that appears last is the decimal mark, the other groups thousands ("1,234.50", "1.234,50").
 * - Several of the same mark, or a Lakh/Crore pattern ("12,34,567"): grouping marks.
 * - One "," followed by exactly three digits: a thousands mark, since no 2-decimal currency has three decimals
 *   (ambiguous only for 3-decimal currencies). One "," followed by one or two digits: a decimal mark.
 * - One "." followed by up to `exponent` digits: a decimal mark. Followed by exactly three digits on a currency with
 *   fewer than three decimals it can only be a thousands mark, flagged ambiguous.
 * - Anything else (negative numbers, stray text, impossible groupings) returns null instead of a guess.
 */
export function parseAmountText(input: string, exponent: number): ParsedAmount | null {
  const squeezed = input.replace(/[\u00a0\u202f'’\s]/g, "");
  if (/^[^\d]*-\d/.test(squeezed)) return null; // a negative amount is never a valid price or total
  const text = /^[.,]\d+$/.test(squeezed) ? squeezed : squeezed.replace(/^[^\d]+/, "").replace(/[^\d]+$/, "");
  if (!/^\d[\d.,]*$/.test(text) && !/^[.,]\d+$/.test(text)) return null;

  const dots = (text.match(/\./g) ?? []).length;
  const commas = (text.match(/,/g) ?? []).length;
  let ambiguous = false;
  let whole: string;
  let fraction = "";

  const groupsOk = (s: string, sep: string) => {
    const parts = s.split(sep);
    if (parts.some((g) => g === "" || !/^\d+$/.test(g))) return false;
    const [first, ...rest] = parts as [string, ...string[]];
    if (first.length > 3 && rest.length > 0) return false;
    // International (3,3,3) or Lakh style (2,2,3): every group after the first is three digits, except Lakh's inner pairs.
    const last = rest[rest.length - 1];
    if (rest.length > 0 && last!.length !== 3) return false;
    return rest.slice(0, -1).every((g) => g.length === 3 || g.length === 2);
  };

  if (dots > 0 && commas > 0) {
    const decimalMark = text.lastIndexOf(".") > text.lastIndexOf(",") ? "." : ",";
    const groupMark = decimalMark === "." ? "," : ".";
    const at = text.lastIndexOf(decimalMark);
    const intPart = text.slice(0, at);
    fraction = text.slice(at + 1);
    if (intPart.includes(decimalMark) || !groupsOk(intPart, groupMark)) return null;
    whole = intPart.split(groupMark).join("");
  } else if (commas > 0) {
    if (commas > 1) {
      if (!groupsOk(text, ",")) return null;
      whole = text.split(",").join("");
    } else {
      const [left, right] = text.split(",") as [string, string];
      if (right.length === 3) {
        if (left === "" || left.length > 3) return null;
        whole = left + right;
        ambiguous = exponent === 3;
      } else if (right.length >= 1 && right.length <= 2 && exponent > 0) {
        whole = left || "0";
        fraction = right;
      } else return null;
    }
  } else if (dots > 0) {
    if (dots > 1) {
      if (!groupsOk(text, ".")) return null;
      whole = text.split(".").join("");
    } else {
      const [left, right] = text.split(".") as [string, string];
      if (right.length === 3 && exponent < 3 && left !== "" && left.length <= 3) {
        whole = left + right; // "1.234" can only be a grouping mark here
        ambiguous = true;
      } else {
        whole = left || "0";
        fraction = right;
      }
    }
  } else {
    whole = text;
  }

  if (fraction.length > exponent) return null;
  if (fraction !== "" && !/^\d+$/.test(fraction)) return null;
  const minor = Number(whole.replace(/^0+(?=\d)/, "") + fraction.padEnd(exponent, "0"));
  return Number.isSafeInteger(minor) && minor >= 0 ? { minor, ambiguous } : null;
}

const SUFFIX_ZEROS: Record<string, number> = { k: 3, thousand: 3, lakh: 5, lac: 5, m: 6, million: 6, crore: 7 };

/** "2.5k", "45,256", "1.5 lakh" -> minor units, using the same separator rules as {@link parseAmountText}. */
export function parseAmountWithSuffix(input: string, exponent: number): ParsedAmount | null {
  const m = input.trim().match(/^(.*?)\s*(k|thousand|lakh|lac|m|million|crore)?$/i);
  if (!m) return null;
  const parsed = parseAmountText(m[1]!, exponent);
  if (!parsed) return null;
  if (!m[2]) return parsed;
  const minor = parsed.minor * 10 ** SUFFIX_ZEROS[m[2].toLowerCase()]!;
  return Number.isSafeInteger(minor) ? { minor, ambiguous: parsed.ambiguous } : null;
}

const CURRENCY_SYMBOLS: Record<string, string | null> = {
  "rs": "PKR", "rs.": "PKR", "rupee": "PKR", "rupees": "PKR", "₨": "PKR", "پاکستانی روپے": "PKR",
  "₹": "INR", "€": "EUR", "£": "GBP", "د.إ": "AED", "dhs": "AED", "dh": "AED", "sr": "SAR", "﷼": "SAR",
  // Ambiguous symbols: better to ask than to pick a country.
  "$": null, "¥": null, "kr": null, "r": null,
};

/** A currency as a model may print it ("PKR", "pkr", "Rs.", "€") -> ISO 4217 code, or null when it is missing or ambiguous. */
export function normalizeCurrencyText(text: string | null | undefined): string | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  if (/^[A-Za-z]{3}$/.test(t)) return t.toUpperCase();
  return CURRENCY_SYMBOLS[t.toLowerCase()] ?? null;
}
