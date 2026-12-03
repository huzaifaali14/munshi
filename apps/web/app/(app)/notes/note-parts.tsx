"use client";

import { useState } from "react";
import { Archive, ArchiveRestore, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import type { Note } from "@munshi/contracts";
import { useCloseDialog, useConfirm } from "../../../components/dialog";
import { FormActions, useAction } from "../../../components/forms";
import { Button, ErrorText, Field, Input, Textarea } from "../../../components/ui";

const parseTags = (text: string) => [...new Set(text.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);

export function NoteForm() {
  const { busy, error, run } = useAction();
  const close = useCloseDialog();
  const [form, setForm] = useState({ title: "", content: "", tags: "" });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await run("/notes", "POST", { title: form.title.trim() || null, content: form.content.trim(), tags: parseTags(form.tags) }, close);
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-4">
      <Field label="Note" className="col-span-2">
        <Textarea rows={5} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} maxLength={20000} required />
      </Field>
      <Field label="Title (optional)">
        <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} />
      </Field>
      <Field label="Tags, separated by commas">
        <Input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
      </Field>
      <FormActions submit="Save note" disabled={busy || !form.content.trim()} error={error} />
    </form>
  );
}

export function NoteCard({ note }: { note: Note }) {
  const { busy, error, run } = useAction();
  const ask = useConfirm();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: note.title ?? "", content: note.content, tags: note.tags.join(", ") });

  const patch = (body: object) => run(`/notes/${note.id}`, "PATCH", { version: note.version, ...body });

  return (
    <article className="flex h-full flex-col gap-3 rounded-lg border bg-surface px-5 py-4">
      {editing ? (
        <>
          <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Title" aria-label="Title" maxLength={200} />
          <Textarea rows={5} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} aria-label="Note" maxLength={20000} />
          <Input value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} placeholder="Tags" aria-label="Tags, separated by commas" />
          <div className="flex gap-2">
            <Button
              variant="primary"
              disabled={busy || !draft.content.trim()}
              onClick={async () => {
                if (await patch({ title: draft.title.trim() || null, content: draft.content.trim(), tags: parseTags(draft.tags) })) setEditing(false);
              }}
            >
              Save
            </Button>
            <Button variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex-1 space-y-1.5">
            {note.pinned && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-accent-ink">
                <Pin aria-hidden="true" className="size-3.5" />
                Pinned
              </p>
            )}
            {note.title && <h2 className="font-semibold [overflow-wrap:anywhere]">{note.title}</h2>}
            <p className="whitespace-pre-wrap text-ink-muted [overflow-wrap:anywhere]">{note.content}</p>
          </div>
          {note.tags.length > 0 && (
            <p className="flex flex-wrap gap-1.5">
              {note.tags.map((t) => (
                <a key={t} href={`/notes?tag=${encodeURIComponent(t)}`} className="rounded-sm bg-surface-subtle px-2 py-0.5 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink">
                  #{t}
                </a>
              ))}
            </p>
          )}
          <div className="-mr-2 -mb-1.5 flex items-center justify-between gap-2">
            <span className="text-xs text-ink-subtle">{new Date(note.updated_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
            <span className="flex gap-0.5">
              <IconButton label={note.pinned ? "Unpin" : "Pin"} disabled={busy} onClick={() => patch({ pinned: !note.pinned })}>
                {note.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
              </IconButton>
              <IconButton label="Edit" disabled={busy} onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" />
              </IconButton>
              <IconButton label={note.archived ? "Restore" : "Archive"} disabled={busy} onClick={() => patch({ archived: !note.archived })}>
                {note.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
              </IconButton>
              <IconButton
                label="Delete"
                disabled={busy}
                onClick={async () => {
                  if (await ask({ title: "Delete this note?", confirmLabel: "Delete note" })) void run(`/notes/${note.id}`, "DELETE");
                }}
              >
                <Trash2 aria-hidden="true" />
              </IconButton>
            </span>
          </div>
        </>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </article>
  );
}

function IconButton({ label, ...props }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <Button variant="ghost" size="icon" aria-label={label} title={label} {...props} />;
}
