"use client";

import { useState } from "react";
import type { Note } from "@munshi/contracts";
import { Field, Notice, useAction } from "../../../components/forms";
import { dangerBtn, ghostBtn, inputCls, primaryBtn } from "../../../lib/styles";

const parseTags = (text: string) => [...new Set(text.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);

export function NoteForm() {
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({ title: "", content: "", tags: "" });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await run("/notes", "POST", { title: form.title.trim() || null, content: form.content.trim(), tags: parseTags(form.tags) }, () => setForm({ title: "", content: "", tags: "" }));
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-md border border-stone-200 bg-white p-4">
      <Field label="Note">
        <textarea className={inputCls} rows={3} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} maxLength={20000} required />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title (optional)">
          <input className={inputCls} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} />
        </Field>
        <Field label="Tags (comma separated)">
          <input className={inputCls} value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
        </Field>
      </div>
      <div className="flex items-center gap-3">
        <button className={primaryBtn} disabled={busy || !form.content.trim()}>
          Save note
        </button>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </form>
  );
}

export function NoteCard({ note }: { note: Note }) {
  const { busy, error, run } = useAction();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: note.title ?? "", content: note.content, tags: note.tags.join(", ") });

  const patch = (body: object) => run(`/notes/${note.id}`, "PATCH", { version: note.version, ...body });

  return (
    <article className={`rounded-md border bg-white p-4 ${note.pinned ? "border-amber-300" : "border-stone-200"}`}>
      {editing ? (
        <div className="space-y-2">
          <input className={inputCls} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Title" maxLength={200} />
          <textarea className={inputCls} rows={4} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} maxLength={20000} />
          <input className={inputCls} value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} placeholder="Tags" />
          <div className="flex gap-2">
            <button
              className={primaryBtn}
              disabled={busy || !draft.content.trim()}
              onClick={async () => {
                if (await patch({ title: draft.title.trim() || null, content: draft.content.trim(), tags: parseTags(draft.tags) })) setEditing(false);
              }}
            >
              Save
            </button>
            <button className={ghostBtn} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          {note.pinned && <p className="mb-1 text-xs font-medium text-amber-800">Pinned</p>}
          {note.title && <h2 className="font-medium">{note.title}</h2>}
          <p className="whitespace-pre-wrap text-sm text-stone-800">{note.content}</p>
          {note.tags.length > 0 && (
            <p className="mt-2 flex flex-wrap gap-1.5">
              {note.tags.map((t) => (
                <a key={t} href={`/notes?tag=${encodeURIComponent(t)}`} className="rounded bg-stone-100 px-2 py-0.5 text-xs text-stone-700 hover:bg-stone-200">
                  #{t}
                </a>
              ))}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button className={ghostBtn} disabled={busy} onClick={() => patch({ pinned: !note.pinned })}>
              {note.pinned ? "Unpin" : "Pin"}
            </button>
            <button className={ghostBtn} disabled={busy} onClick={() => setEditing(true)}>
              Edit
            </button>
            <button className={ghostBtn} disabled={busy} onClick={() => patch({ archived: !note.archived })}>
              {note.archived ? "Restore" : "Archive"}
            </button>
            <button
              className={dangerBtn}
              disabled={busy}
              onClick={() => {
                if (window.confirm("Delete this note?")) void run(`/notes/${note.id}`, "DELETE");
              }}
            >
              Delete
            </button>
            <span className="ml-auto text-xs text-stone-500">{new Date(note.updated_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
          </div>
        </>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </article>
  );
}
