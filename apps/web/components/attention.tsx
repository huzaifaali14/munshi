"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ProcessedMessage, ReminderInboxItem } from "@munshi/contracts";
import { api, problem } from "../lib/client";
import { formatDate } from "../lib/format";

const ERROR_TEXT: Record<string, string> = {
  ai_limit: "Daily scan limit reached",
  ai_not_configured: "Receipt scanning isn't set up",
  missing_total: "Couldn't read the total",
  unreadable: "Couldn't read the receipt",
  unsupported_currency: "Unsupported currency",
  unsupported_type: "Unsupported file type",
  too_large: "File too large",
  download_failed: "Couldn't download the file",
  router_invalid: "Couldn't understand the message",
  action_failed: "Part of the message failed",
};

/** Things that need the user: failed WhatsApp messages (retryable) and reminders WhatsApp could not deliver. */
export function Attention({ messages, inbox }: { messages: ProcessedMessage[]; inbox: ReminderInboxItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(id: string, path: string) {
    setBusy(id);
    setError(null);
    const res = await api(path, "POST");
    setBusy(null);
    if (!res.ok) return setError(problem(res.status));
    router.refresh();
  }

  if (messages.length === 0 && inbox.length === 0) return null;
  const btn = "rounded-md border border-stone-300 px-2.5 py-1 text-xs hover:bg-stone-100 disabled:opacity-50";

  return (
    <section aria-label="Needs attention" className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-medium">Needs your attention</h2>
      {error && <p className="text-red-700">{error}</p>}
      <ul className="space-y-2">
        {inbox.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3">
            <span>
              Reminder: <strong>{r.title}</strong> <span className="text-amber-800">({formatDate(r.fire_at.slice(0, 10))}, not delivered on WhatsApp)</span>
            </span>
            <button className={btn} disabled={busy === r.id} onClick={() => run(r.id, `/reminders/inbox/${r.id}/dismiss`)}>
              Dismiss
            </button>
          </li>
        ))}
        {messages.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="font-medium">{m.preview ?? `A ${m.message_type} message`}</span>{" "}
              <span className="text-amber-800">· {ERROR_TEXT[m.error ?? ""] ?? m.error ?? "Needs review"}</span>
            </span>
            <button className={btn} disabled={busy === m.id} onClick={() => run(m.id, `/messages/${m.id}/retry`)}>
              Retry
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
