"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { API_URL } from "../../../lib/client";
import { useCloseDialog } from "../../../components/dialog";
import { FormActions } from "../../../components/forms";

const MAX_BYTES = 10 * 1024 * 1024;

export function UploadForm() {
  const router = useRouter();
  const close = useCloseDialog();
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
      if (res.status === 415) setError("Only PDF, Word, Excel, PowerPoint, text, JPEG, PNG and WebP files are supported.");
      else if (res.status === 413) setError("That file is too large.");
      else if (res.status === 429) setError("Too many uploads. Please wait a moment.");
      else if (!res.ok) setError("Upload failed. Please try again.");
      else {
        close();
        router.refresh();
      }
    } catch {
      setError("Could not reach the server.");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <input
        ref={input}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp,.docx,.xlsx,.pptx,.txt,.csv"
        aria-label="Document file"
        className="w-full rounded-md border border-dashed border-control bg-surface-subtle p-3 text-sm text-ink-muted file:mr-3 file:h-control-sm file:cursor-pointer file:rounded-md file:border file:border-control file:bg-surface file:px-2 file:text-[13px] file:font-medium file:text-ink"
      />
      <FormActions submit={busy ? "Uploading…" : "Upload"} disabled={busy} error={error} />
    </form>
  );
}
