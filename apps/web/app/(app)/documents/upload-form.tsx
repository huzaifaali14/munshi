"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { API_URL } from "../../../lib/client";
import { Notice } from "../../../components/forms";
import { primaryBtn } from "../../../lib/styles";

const MAX_BYTES = 10 * 1024 * 1024;

export function UploadForm() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const file = input.current?.files?.[0];
    if (!file) return setError("Choose a file first.");
    if (file.size > MAX_BYTES) return setError("That file is larger than 10 MB.");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/documents`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/octet-stream", "x-filename": encodeURIComponent(file.name) },
        body: file,
      });
      if (res.status === 415) setError("Only PDF, JPEG, PNG and WebP files are supported.");
      else if (res.status === 413) setError("That file is too large.");
      else if (res.status === 429) setError("Too many uploads. Please wait a moment.");
      else if (!res.ok) setError("Upload failed. Please try again.");
      else {
        if (input.current) input.current.value = "";
        router.refresh();
      }
    } catch {
      setError("Could not reach the server.");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-3 rounded-md border border-stone-200 bg-white p-4">
      <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-sm" aria-label="Document file" />
      <button className={primaryBtn} disabled={busy}>
        {busy ? "Uploading…" : "Upload"}
      </button>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  );
}
