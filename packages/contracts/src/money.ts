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
