"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { linkCodeSchema, type LinkCode, type WhatsappStatus } from "@munshi/contracts";
import { useConfirm } from "../../../components/dialog";
import { Badge, Button, Card, CardHeader, ErrorText } from "../../../components/ui";
import { api } from "../../../lib/client";

export function WhatsappCard({ initial, apiUrl }: { initial: WhatsappStatus; apiUrl: string }) {
  const router = useRouter();
  const ask = useConfirm();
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
    if (!(await ask({ title: "Unlink WhatsApp?", body: "Munshi will stop recognizing your number.", confirmLabel: "Unlink" }))) return;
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
    <Card>
      <CardHeader
        title="WhatsApp"
        description={initial.linked ? "Send receipts, notes and reminders to Munshi on WhatsApp." : "Link your WhatsApp number so Munshi knows messages are from you."}
        action={
          <Badge tone={initial.linked ? "success" : "neutral"} dot>
            {initial.linked ? "Linked" : "Not linked"}
          </Badge>
        }
      />
      <div className="space-y-4 px-5 py-4">
        {initial.linked ? (
          <>
            <label className="flex items-start gap-2.5">
              <input type="checkbox" className="mt-0.5 size-4 flex-none" checked={initial.reminder_templates} disabled={busy} onChange={(e) => void setConsent(e.target.checked)} />
              <span>
                Send reminders even when I haven&apos;t messaged in the last 24 hours
                <span className="mt-0.5 block text-[13px] text-ink-muted">WhatsApp only allows this with a pre-approved template message, so it needs your OK.</span>
              </span>
            </label>
            <Button onClick={unlink} disabled={busy}>
              Unlink
            </Button>
          </>
        ) : code ? (
          <>
            <p>
              Send this code to {code.business_number ? <strong>{code.business_number}</strong> : "Munshi"} on WhatsApp within {Math.round(code.expires_in_seconds / 60)} minutes:
            </p>
            <p className="w-fit rounded-md border bg-surface-subtle px-4 py-2 font-mono text-xl tracking-widest">{code.code}</p>
            <Button onClick={() => router.refresh()}>I sent it</Button>
          </>
        ) : (
          <Button variant="primary" onClick={generate} disabled={busy}>
            Get link code
          </Button>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </Card>
  );
}
