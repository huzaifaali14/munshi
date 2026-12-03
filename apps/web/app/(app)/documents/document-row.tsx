"use client";

import { useState } from "react";
import { Download, FileText, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { DOCUMENT_TYPES, type DocumentRecord } from "@munshi/contracts";
import { ActionButton, useAction } from "../../../components/forms";
import { API_URL } from "../../../lib/client";
import { formatDate } from "../../../lib/format";
import { Badge, Button, ErrorText, Field, Input, Select, buttonCls } from "../../../components/ui";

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
      <form onSubmit={save} className="grid grid-cols-1 gap-3 bg-surface-subtle px-4 py-4 sm:grid-cols-4">
        <Field label="Title" className="sm:col-span-2">
          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} required />
        </Field>
        <Field label="Type">
          <Select value={form.document_type} onChange={(e) => setForm({ ...form, document_type: e.target.value as typeof form.document_type })}>
            <option value="">No type</option>
            {DOCUMENT_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </Field>
        <Field label="Expiry date">
          <Input type="date" value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} />
        </Field>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
          <Button type="submit" variant="primary" disabled={busy}>
            Save
          </Button>
          <Button variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
          {error && <ErrorText>{error}</ErrorText>}
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <span className="hidden size-9 flex-none place-items-center rounded-md border bg-surface-subtle text-ink-muted sm:grid">
        <FileText aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="truncate font-medium">{doc.title}</p>
        <p className="text-[13px] text-ink-muted">{[doc.document_type, size(doc.size_bytes), doc.expiry_date ? `expires ${formatDate(doc.expiry_date)}` : null].filter(Boolean).join(" · ")}</p>
      </div>
      <div className="flex flex-wrap gap-1.5 empty:hidden">
        {doc.expiry_source === "ai" && <Badge tone="warning">Date read by AI, please check</Badge>}
        {doc.analysis_status === "pending" && <Badge dot>Reading…</Badge>}
        {doc.analysis_status === "failed" && <Badge tone="danger">Couldn&apos;t read this file</Badge>}
      </div>
      <div className="flex flex-none items-center gap-0.5">
        {(doc.analysis_status === "failed" || doc.analysis_status === "skipped") && <ActionButton path={`/documents/${doc.id}/rescan`} method="POST" label={`Read ${doc.title} again`} icon={<RefreshCw aria-hidden="true" />} />}
        <a href={`${API_URL}/documents/${doc.id}/file`} aria-label={`Download ${doc.title}`} title="Download" className={buttonCls("ghost", "icon")}>
          <Download aria-hidden="true" />
        </a>
        <Button variant="ghost" size="icon" aria-label={`Edit ${doc.title}`} title="Edit" onClick={() => setEditing(true)}>
          <Pencil aria-hidden="true" />
        </Button>
        <ActionButton
          path={`/documents/${doc.id}`}
          method="DELETE"
          label={`Delete ${doc.title}`}
          icon={<Trash2 aria-hidden="true" />}
          confirm={{ title: "Delete this document?", body: `“${doc.title}” will be removed from your documents.`, confirmLabel: "Delete document" }}
        />
      </div>
    </div>
  );
}
