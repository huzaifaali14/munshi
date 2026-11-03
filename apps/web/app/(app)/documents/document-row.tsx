"use client";

import { useState } from "react";
import { DOCUMENT_TYPES, type DocumentRecord } from "@munshi/contracts";
import { ActionButton, Notice, useAction } from "../../../components/forms";
import { API_URL } from "../../../lib/client";
import { formatDate } from "../../../lib/format";
import { dangerBtn, ghostBtn, inputCls, primaryBtn } from "../../../lib/styles";

const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function DocumentRow({ doc }: { doc: DocumentRecord }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ title: doc.title, document_type: doc.document_type ?? "", expiry_date: doc.expiry_date ?? "" });
  const { busy, error, run } = useAction();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    await run(`/documents/${doc.id}`, "PATCH", { title: form.title.trim(), document_type: form.document_type || null, expiry_date: form.expiry_date || null }, () => setEditing(false));
  }

  if (editing) {
    return (
      <form onSubmit={save} className="grid gap-3 px-4 py-3 sm:grid-cols-4">
        <input className={`${inputCls} sm:col-span-2`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} required aria-label="Title" />
        <select className={inputCls} value={form.document_type} onChange={(e) => setForm({ ...form, document_type: e.target.value as typeof form.document_type })} aria-label="Type">
          <option value="">No type</option>
          {DOCUMENT_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <input type="date" className={inputCls} value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} aria-label="Expiry date" />
        <div className="flex items-center gap-2 sm:col-span-4">
          <button className={primaryBtn} disabled={busy}>
            Save
          </button>
          <button type="button" className={ghostBtn} onClick={() => setEditing(false)}>
            Cancel
          </button>
          {error && <Notice kind="error">{error}</Notice>}
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="truncate font-medium">{doc.title}</p>
        <p className="text-sm text-stone-600">
          {[doc.document_type, size(doc.size_bytes), doc.expiry_date ? `expires ${formatDate(doc.expiry_date)}` : null].filter(Boolean).join(" · ")}
          {doc.expiry_source === "ai" && <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800">date read by AI, please check</span>}
          {doc.analysis_status === "pending" && <span className="ml-2 text-xs text-stone-500">reading…</span>}
          {doc.analysis_status === "failed" && <span className="ml-2 text-xs text-red-700">couldn't read this file</span>}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <a href={`${API_URL}/documents/${doc.id}/file`} className={ghostBtn}>
          Download
        </a>
        {(doc.analysis_status === "failed" || doc.analysis_status === "skipped") && <ActionButton path={`/documents/${doc.id}/rescan`} method="POST" label="Read again" className={ghostBtn} />}
        <button className={ghostBtn} onClick={() => setEditing(true)}>
          Edit
        </button>
        <ActionButton path={`/documents/${doc.id}`} method="DELETE" label="Delete" confirm="Delete this document?" className={dangerBtn} />
      </div>
    </div>
  );
}
