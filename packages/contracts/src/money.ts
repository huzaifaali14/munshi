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
