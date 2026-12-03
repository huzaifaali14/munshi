"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { exportSchema, type ExportJob } from "@munshi/contracts";
import { Download } from "lucide-react";
import { Alert, Button, Card, CardHeader, ErrorText, Field, Input } from "../../../components/ui";
import { API_URL, api, problem } from "../../../lib/client";

export function AccountCard() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<ExportJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState("");
  const [deleted, setDeleted] = useState<string | null>(null);

  async function createExport() {
    setBusy(true);
    setError(null);
    const res = await api("/exports", "POST");
    setBusy(false);
    const parsed = res.ok ? exportSchema.safeParse(res.data) : null;
    if (!parsed?.success) return setError(problem(res.status));
    setJob(parsed.data);
  }

  async function deleteAccount() {
    setBusy(true);
    setError(null);
    const res = await api<{ purge_after: string }>("/account/delete", "POST", { confirm: "DELETE" });
    setBusy(false);
    if (!res.ok) return setError(problem(res.status));
    setDeleted(res.data?.purge_after ?? "");
    setTimeout(() => router.push("/"), 4000);
  }

  if (deleted !== null) {
    return (
      <Alert title="Account deletion requested">
        You&apos;ve been signed out and Munshi no longer responds on WhatsApp. Your data will be permanently deleted
        {deleted ? ` after ${new Date(deleted).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : ""}.
      </Alert>
    );
  }

  return (
    <>
      <Card>
        <CardHeader title="Your data" description="A copy of everything Munshi has stored for you, as a JSON file. Receipt photos stay available on each expense." />
        <div className="flex flex-wrap items-center gap-3 px-5 py-4">
          <Button disabled={busy} onClick={createExport}>
            Export my data
          </Button>
          {job?.status === "ready" && (
            <a className="inline-flex items-center gap-1.5 font-medium text-accent-ink hover:underline" href={`${API_URL}/exports/${job.id}/download`}>
              <Download aria-hidden="true" className="size-4" />
              Download export (available for 7 days)
            </a>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Delete account" description="You'll be signed out immediately and WhatsApp unlinked. Your data is deleted permanently after a 30-day grace period. Export it first if you want a copy." />
        <div className="flex flex-wrap items-end gap-3 px-5 py-4">
          <Field label="Type DELETE to confirm" className="w-48">
            <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </Field>
          <Button variant="danger" disabled={busy || confirm !== "DELETE"} onClick={deleteAccount}>
            Delete my account
          </Button>
        </div>
      </Card>
      {error && <ErrorText>{error}</ErrorText>}
    </>
  );
}
