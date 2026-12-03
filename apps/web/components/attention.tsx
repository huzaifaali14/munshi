"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ProcessedMessage, ReminderInboxItem } from "@munshi/contracts";
import { api, problem } from "../lib/client";
import { formatDate } from "../lib/format";
import { Button, Card, CardHeader, ErrorText } from "./ui";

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

  return (
    <Card aria-label="Needs attention">
      <CardHeader title="Needs your attention" description="Reminders that didn't reach WhatsApp, and messages Munshi couldn't finish." />
      {error && (
        <div className="px-5 pt-3">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      <ul className="mt-3 divide-y divide-line border-t">
        {inbox.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
            <div className="min-w-0">
              <p className="truncate font-medium">{r.title}</p>
              <p className="text-[13px] text-warning">Reminder for {formatDate(r.fire_at.slice(0, 10))}, not delivered on WhatsApp</p>
            </div>
            <Button size="sm" disabled={busy === r.id} onClick={() => run(r.id, `/reminders/inbox/${r.id}/dismiss`)}>
              Dismiss
            </Button>
          </li>
        ))}
        {messages.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
            <div className="min-w-0">
              <p className="truncate font-medium">{m.preview ?? `A ${m.message_type} message`}</p>
              <p className="text-[13px] text-warning">{ERROR_TEXT[m.error ?? ""] ?? m.error ?? "Needs review"}</p>
            </div>
            <Button size="sm" disabled={busy === m.id} onClick={() => run(m.id, `/messages/${m.id}/retry`)}>
              Retry
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
