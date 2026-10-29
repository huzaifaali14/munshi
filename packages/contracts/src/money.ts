import { z } from "zod";

export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, "ISO 4217 code");

/** Integer minor units (e.g. PKR 4,250.00 -> 425000). Never a float. */
export const minorAmountSchema = z.number().int().positive().safe();

export const moneySchema = z.object({
  amount_minor: minorAmountSchema,
  currency: currencyCodeSchema,
});

export type Money = z.infer<typeof moneySchema>;
