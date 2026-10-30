"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { linkCodeSchema, type LinkCode, type WhatsappStatus } from "@munshi/contracts";
import { api } from "../../../lib/client";

export function WhatsappCard({ initial, apiUrl }: { initial: WhatsappStatus; apiUrl: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/whatsapp/link-code`, { method: "POST", credentials: "include" });
      if (res.status === 409) return router.refresh();
      if (!res.ok) throw new Error();
      setCode(linkCodeSchema.parse(await res.json()));
    } catch {
      setError("Could not create a code. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function setConsent(granted: boolean) {
    setBusy(true);
    setError(null);
    const res = await api("/whatsapp/consents", "PATCH", { reminder_templates: granted });
    setBusy(false);
    if (!res.ok) return setError("Could not update this setting. Please try again.");
    router.refresh();
  }

  async function unlink() {
    if (!window.confirm("Unlink WhatsApp? Munshi will stop recognizing your number.")) return;
    setBusy(true);
    try {
      const res = await fetch(`${apiUrl}/whatsapp/link`, { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error();
      setCode(null);
      router.refresh();
    } catch {
      setError("Could not unlink. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-md border border-stone-200 bg-white p-5">
      <h2 className="font-medium">WhatsApp</h2>
      {initial.linked ? (
        <>
          <p className="text-sm text-emerald-800">Linked. Send receipts, notes and reminders to Munshi on WhatsApp.</p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={initial.reminder_templates}
              disabled={busy}
              onChange={(e) => void setConsent(e.target.checked)}
            />
            <span>
              Send reminders even when I haven&apos;t messaged in the last 24 hours. WhatsApp only allows this with a pre-approved template message, so it needs your OK.
            </span>
          </label>
          <button onClick={unlink} disabled={busy} className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">
            Unlink
          </button>
        </>
      ) : code ? (
        <div className="space-y-2 text-sm">
          <p>
            Send this code to {code.business_number ? <strong>{code.business_number}</strong> : "Munshi"} on WhatsApp within {Math.round(code.expires_in_seconds / 60)} minutes:
          </p>
          <p className="w-fit rounded-md bg-stone-100 px-4 py-2 font-mono text-xl tracking-widest">{code.code}</p>
          <button onClick={() => router.refresh()} className="text-stone-600 underline">
            I sent it
          </button>
        </div>
      ) : (
        <>
          <p className="text-sm text-stone-600">Link your WhatsApp number so Munshi knows messages are from you.</p>
          <button onClick={generate} disabled={busy} className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-50">
            Get link code
          </button>
        </>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
