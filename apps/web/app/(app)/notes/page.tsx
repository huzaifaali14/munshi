import Link from "next/link";
import { notePageSchema } from "@munshi/contracts";
import { apiGet } from "../../../lib/api";
import { inputCls, primaryBtn } from "../../../lib/styles";
import { NoteCard, NoteForm } from "./note-parts";

type Search = { q?: string; tag?: string; archived?: string; cursor?: string };

export default async function NotesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams({ limit: "25", archived: sp.archived === "true" ? "true" : "false" });
  for (const k of ["q", "tag", "cursor"] as const) if (sp[k]) qs.set(k, sp[k]!);
  const page = await apiGet(`/notes?${qs}`, notePageSchema);
  const archived = sp.archived === "true";
  const next = new URLSearchParams(qs);
  if (page.next_cursor) next.set("cursor", page.next_cursor);

  return (
    <main className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">{archived ? "Archived notes" : "Notes"}</h1>
        <Link href={archived ? "/notes" : "/notes?archived=true"} className="text-sm text-stone-600 underline">
          {archived ? "Back to notes" : "Archive"}
        </Link>
      </div>

      {!archived && <NoteForm />}

      <form method="get" className="flex gap-2">
        {archived && <input type="hidden" name="archived" value="true" />}
        <input name="q" defaultValue={sp.q} placeholder="Search notes" className={inputCls} />
        <input name="tag" defaultValue={sp.tag} placeholder="Tag" className={`${inputCls} max-w-32`} />
        <button className={primaryBtn}>Search</button>
      </form>

      {page.items.length === 0 ? (
        <p className="rounded-md border border-dashed border-stone-300 px-4 py-10 text-center text-sm text-stone-600">
          {sp.q || sp.tag ? "No notes match." : archived ? "No archived notes." : 'No notes yet. Add one above, or message Munshi: "note: ...".'}
        </p>
      ) : (
        <ul className="space-y-3">
          {page.items.map((n) => (
            <li key={n.id}>
              <NoteCard note={n} />
            </li>
          ))}
        </ul>
      )}
      {page.next_cursor && (
        <Link href={`/notes?${next}`} className="inline-block rounded-md border border-stone-300 px-4 py-2 text-sm hover:bg-stone-100">
          Next page
        </Link>
      )}
    </main>
  );
}
