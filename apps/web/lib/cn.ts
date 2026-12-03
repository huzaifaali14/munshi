/** Joins class names. It does not resolve conflicts, so don't pass two classes for the same property. */
export const cn = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(" ");
