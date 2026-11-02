export type ImageMime = "image/jpeg" | "image/png" | "image/webp";

/** Detects the real type from file content; the declared MIME type is never trusted. */
export function sniffImageMime(buf: Buffer): ImageMime | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export type AudioKind = { mime: string; ext: string };

/** Voice notes are usually Ogg/Opus; the other formats are what the transcription API accepts. */
export function sniffAudio(buf: Buffer): AudioKind | null {
  if (buf.length >= 4 && buf.toString("ascii", 0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg" };
  if (buf.length >= 3 && buf.toString("ascii", 0, 3) === "ID3") return { mime: "audio/mpeg", ext: "mp3" };
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0) return { mime: "audio/mpeg", ext: "mp3" };
  if (buf.length >= 12 && buf.toString("ascii", 4, 8) === "ftyp") return { mime: "audio/mp4", ext: "m4a" };
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") return { mime: "audio/wav", ext: "wav" };
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { mime: "audio/webm", ext: "webm" };
  if (buf.length >= 4 && buf.toString("ascii", 0, 4) === "fLaC") return { mime: "audio/flac", ext: "flac" };
  return null;
}

const SAVE_CAPTION = /^\s*(?:save|file|vault|doc(?:ument)?)\b[\s:,-]*(.*)$/is;

/** A photo captioned "save ..." belongs in the vault, not the receipt reader. Returns the rest of the caption as its name. */
export function parseSaveCaption(caption: string | null): { name: string | null } | null {
  const m = caption?.match(SAVE_CAPTION);
  return m ? { name: m[1]!.trim() || null } : null;
}
