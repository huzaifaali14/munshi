import { env } from "../../config/env";
import { decryptString, encryptString, hmacHex, parseKey } from "./crypto";

export interface WaIdentity {
  /** Deterministic blind index for lookups. Same value as whatsapp_accounts.phone_hash. */
  hash(waId: string): string;
  encrypt(waId: string): Buffer;
  /** Digits as WhatsApp expects them in `to`. */
  decrypt(blob: Buffer): string;
}

const e164 = (waId: string) => `+${waId.replace(/^\+/, "")}`;

export function makeWaIdentity(keyBase64: string, pepper: string): WaIdentity {
  const key = parseKey(keyBase64);
  return {
    hash: (waId) => hmacHex(e164(waId), pepper),
    encrypt: (waId) => encryptString(e164(waId), key),
    decrypt: (blob) => decryptString(blob, key).replace(/^\+/, ""),
  };
}

let cached: WaIdentity | undefined;

/** Configured from the environment on first use; WhatsApp cannot run without both secrets. */
export function waIdentity(): WaIdentity {
  if (!env.PHONE_ENCRYPTION_KEY || !env.PHONE_HASH_PEPPER) throw new Error("PHONE_ENCRYPTION_KEY and PHONE_HASH_PEPPER are required for WhatsApp");
  return (cached ??= makeWaIdentity(env.PHONE_ENCRYPTION_KEY, env.PHONE_HASH_PEPPER));
}
