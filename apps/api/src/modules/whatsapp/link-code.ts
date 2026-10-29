import { randomBytes } from "node:crypto";

export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 31 chars, no 0/O/1/I/L
export const CODE_LENGTH = 8;

export function generateLinkCode(randomByte: () => number = () => randomBytes(1)[0]!): string {
  let out = "";
  while (out.length < CODE_LENGTH) {
    const b = randomByte();
    // Rejection sampling keeps the distribution uniform.
    if (b < 256 - (256 % CODE_ALPHABET.length)) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  }
  return out;
}

export function extractLinkCode(text: string): string | null {
  const m = text.toUpperCase().match(new RegExp(`\\b([${CODE_ALPHABET}]{${CODE_LENGTH}})\\b`));
  return m ? m[1]! : null;
}
