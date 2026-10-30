import Link from "next/link";
import { searchResponseSchema, type SearchResult } from "@munshi/contracts";
import { apiPost } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { inputCls, primaryBtn } from "../../../lib/styles";

const GROUPS: Array<[SearchResult["type"], string]> = [
  ["note", "Notes"],
  ["task", "Tasks"],
  ["expense", "Expenses"],
  ["income", "Income"],
  ["document", "Documents"],
];

function href(r: SearchResult): string {
  if (r.type === "expense") return `/expenses/${r.id}`;
  if (r.type === "document") return `/documents?q=${encodeURIComponent(r.title.slice(0, 60))}`;
  if (r.type === "note") return `/notes?q=${encodeURIComponent(r.title.slice(0, 60))}`;
  return r.type === "task" ? "/tasks" : "/income";
}

const when = (d: string | null) => (d ? formatDate(d.slice(0, 10)) : null);

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = (await searchParams).q?.trim() ?? "";
  const results = q.length >= 2 ? (await apiPost("/search", { q, limit: 10 }, searchResponseSchema)).results : [];

  return (
    <main className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Search</h1>
      <form method="get" className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Notes, tasks, merchants, sources…" className={inputCls} minLength={2} maxLength={200} autoFocus />
        <button className={primaryBtn}>Search</button>
      </form>

      {q.length < 2 ? (
        <p className="text-sm text-stone-600">Type at least two characters.</p>
      ) : results.length === 0 ? (
        <p className="rounded-md border border-dashed border-stone-300 px-4 py-10 text-center text-sm text-stone-600">Nothing found for &ldquo;{q}&rdquo;.</p>
      ) : (
        GROUPS.map(([type, label]) => {
          const items = results.filter((r) => r.type === type);
          if (items.length === 0) return null;
          return (
            <section key={type} aria-label={label}>
              <h2 className="mb-2 text-sm font-medium text-stone-600">{label}</h2>
              <ul className="divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
                {items.map((r) => (
                  <li key={`${r.type}-${r.id}`}>
                    <Link href={href(r)} className="block px-4 py-3 hover:bg-stone-50">
                      <p className="truncate font-medium">{r.title}</p>
                      <p className="truncate text-sm text-stone-600">{[r.snippet && r.snippet !== r.title ? r.snippet : null, when(r.date)].filter(Boolean).join(" · ")}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </main>
  );
}
