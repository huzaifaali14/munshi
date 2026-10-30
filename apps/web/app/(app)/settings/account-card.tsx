"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { exportSchema, type ExportJob } from "@munshi/contracts";
import { Notice } from "../../../components/forms";
import { API_URL, api, problem } from "../../../lib/client";
import { dangerBtn, ghostBtn, inputCls } from "../../../lib/styles";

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
      <section className="space-y-2 rounded-md border border-stone-200 bg-white p-5">
        <h2 className="font-medium">Account deletion requested</h2>
        <p className="text-sm text-stone-700">
          You&apos;ve been signed out and Munshi no longer responds on WhatsApp. Your data will be permanently deleted
          {deleted ? ` after ${new Date(deleted).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : ""}.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-5 rounded-md border border-stone-200 bg-white p-5">
      <div className="space-y-2">
        <h2 className="font-medium">Your data</h2>
        <p className="text-sm text-stone-600">Download a copy of everything Munshi has stored for you, as a JSON file. Receipt photos stay available on each expense.</p>
        <div className="flex flex-wrap items-center gap-3">
          <button className={ghostBtn} disabled={busy} onClick={createExport}>
            Export my data
          </button>
          {job?.status === "ready" && (
            <a className="text-sm underline" href={`${API_URL}/exports/${job.id}/download`}>
              Download export (available for 7 days)
            </a>
          )}
        </div>
      </div>

      <div className="space-y-2 border-t border-stone-200 pt-4">
        <h2 className="font-medium text-red-800">Delete account</h2>
        <p className="text-sm text-stone-600">
          You&apos;ll be signed out immediately and WhatsApp unlinked. Your data is deleted permanently after a 30-day grace period. Export it first if you want a copy.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <input className={`${inputCls} max-w-48`} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder='Type DELETE' aria-label="Type DELETE to confirm" />
          <button className={dangerBtn} disabled={busy || confirm !== "DELETE"} onClick={deleteAccount}>
            Delete my account
          </button>
        </div>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </section>
  );
}
