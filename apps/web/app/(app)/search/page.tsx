import Link from "next/link";
import { Search } from "lucide-react";
import { searchResponseSchema, type SearchResult } from "@munshi/contracts";
import { apiPost } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { SearchBar } from "../../../components/search-bar";
import { EmptyState, List, PageHeader } from "../../../components/ui";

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
    <main className="space-y-6">
      <PageHeader title="Search" description="Looks through notes, tasks, expenses, income and documents." />
      <SearchBar q={q} placeholder="Notes, tasks, merchants, sources…" autoFocus />

      {q.length < 2 ? (
        <p className="text-ink-subtle">Type at least two characters.</p>
      ) : results.length === 0 ? (
        <EmptyState icon={Search} title="Nothing found">
          No records match &ldquo;{q}&rdquo;. Try another word.
        </EmptyState>
      ) : (
        GROUPS.map(([type, label]) => {
          const items = results.filter((r) => r.type === type);
          if (items.length === 0) return null;
          return (
            <section key={type} aria-label={label} className="space-y-2">
              <h2 className="text-xs font-medium text-ink-muted">{label}</h2>
              <List>
                {items.map((r) => (
                  <li key={`${r.type}-${r.id}`}>
                    <Link href={href(r)} className="block px-4 py-2.5 hover:bg-surface-hover">
                      <p className="truncate font-medium">{r.title}</p>
                      <p className="truncate text-[13px] text-ink-muted">{[r.snippet && r.snippet !== r.title ? r.snippet : null, when(r.date)].filter(Boolean).join(" · ")}</p>
                    </Link>
                  </li>
                ))}
              </List>
            </section>
          );
        })
      )}
    </main>
  );
}
