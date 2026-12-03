import Link from "next/link";
import { Archive, ArrowLeft, NotebookPen } from "lucide-react";
import { notePageSchema } from "@munshi/contracts";
import { apiGet } from "../../../lib/api";
import { FormDialog } from "../../../components/dialog";
import { SearchBar } from "../../../components/search-bar";
import { EmptyState, Input, PageHeader, buttonCls } from "../../../components/ui";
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
    <main className="space-y-6">
      <PageHeader
        title={archived ? "Archived notes" : "Notes"}
        description={archived ? "Notes you put away. Restore one to bring it back." : "Notes and links you keep here or send on WhatsApp."}
        actions={
          <>
            <Link href={archived ? "/notes" : "/notes?archived=true"} className={buttonCls()}>
              {archived ? <ArrowLeft aria-hidden="true" /> : <Archive aria-hidden="true" />}
              {archived ? "Back to notes" : "Archive"}
            </Link>
            {!archived && (
              <FormDialog label="Add note" title="Add note">
                <NoteForm />
              </FormDialog>
            )}
          </>
        }
      />

      <SearchBar q={sp.q} placeholder="Search notes">
        {archived && <input type="hidden" name="archived" value="true" />}
        <div className="w-32 flex-none">
          <Input name="tag" defaultValue={sp.tag} placeholder="Tag" aria-label="Tag" />
        </div>
      </SearchBar>

      {page.items.length === 0 ? (
        <EmptyState icon={NotebookPen} title={sp.q || sp.tag ? "No matching notes" : archived ? "No archived notes" : "No notes yet"}>
          {sp.q || sp.tag ? "Try another word or tag." : archived ? "Notes you archive show up here." : "Add one here, or message Munshi: “note: …”."}
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {page.items.map((n) => (
            <li key={n.id} className="min-w-0">
              <NoteCard note={n} />
            </li>
          ))}
        </ul>
      )}
      {page.next_cursor && (
        <Link href={`/notes?${next}`} className={buttonCls()}>
          Next page
        </Link>
      )}
    </main>
  );
}
