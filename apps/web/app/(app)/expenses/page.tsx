import Link from "next/link";
import { categoryListSchema, expenseSchema, formatMoney, pageSchema } from "@munshi/contracts";
import { API, apiGet } from "../../../lib/api";
import { STATUS_LABEL, formatDate } from "../../../lib/format";

const FILTERS = ["q", "status", "category_id", "from", "to"] as const;
type Filters = Partial<Record<(typeof FILTERS)[number] | "cursor", string>>;

const badge = {
  posted: "bg-emerald-50 text-emerald-800",
  pending_review: "bg-amber-50 text-amber-800",
  void: "bg-stone-100 text-stone-600",
} as const;

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const key of [...FILTERS, "cursor"] as const) if (sp[key]) qs.set(key, sp[key]!);
  qs.set("limit", "25");

  const [page, categories, pending] = await Promise.all([
    apiGet(`/expenses?${qs}`, pageSchema(expenseSchema)),
    apiGet("/categories?kind=expense", categoryListSchema),
    apiGet("/expenses?status=pending_review&limit=1", pageSchema(expenseSchema)),
  ]);

  const nextQs = new URLSearchParams(qs);
  if (page.next_cursor) nextQs.set("cursor", page.next_cursor);
  const filtered = FILTERS.some((k) => sp[k]);

  return (
    <main className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Expenses</h1>
        <a
          href={`${API}/reports/export.csv?${new URLSearchParams({ type: "expense", ...(sp.from ? { from: sp.from } : {}), ...(sp.to ? { to: sp.to } : {}) })}`}
          className="text-sm text-stone-600 underline"
        >
          Export CSV
        </a>
      </div>

      {pending.items.length > 0 && sp.status !== "pending_review" && (
        <Link
          href="/expenses?status=pending_review"
          className="block rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100"
        >
          Some expenses need your review. Check them now
        </Link>
      )}

      <form className="grid grid-cols-2 gap-2 sm:grid-cols-6" method="get">
        <input name="q" defaultValue={sp.q} placeholder="Search merchant" className="col-span-2 rounded-md border border-stone-300 px-3 py-2 text-sm" />
        <select name="status" defaultValue={sp.status ?? ""} className="rounded-md border border-stone-300 px-2 py-2 text-sm">
          <option value="">Any status</option>
          <option value="posted">Posted</option>
          <option value="pending_review">Needs review</option>
        </select>
        <select name="category_id" defaultValue={sp.category_id ?? ""} className="rounded-md border border-stone-300 px-2 py-2 text-sm">
          <option value="">Any category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <input type="date" name="from" defaultValue={sp.from} aria-label="From date" className="rounded-md border border-stone-300 px-2 py-2 text-sm" />
        <input type="date" name="to" defaultValue={sp.to} aria-label="To date" className="rounded-md border border-stone-300 px-2 py-2 text-sm" />
        <button className="col-span-2 rounded-md bg-stone-900 px-3 py-2 text-sm font-medium text-white hover:bg-stone-700 sm:col-span-1">Filter</button>
        {filtered && (
          <Link href="/expenses" className="self-center text-sm text-stone-600 underline">
            Clear
          </Link>
        )}
      </form>

      {page.items.length === 0 ? (
        <p className="rounded-md border border-dashed border-stone-300 px-4 py-10 text-center text-sm text-stone-600">
          {filtered ? "No expenses match these filters." : "No expenses yet. Send a receipt photo to Munshi on WhatsApp, or link your number in Settings."}
        </p>
      ) : (
        <ul className="divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
          {page.items.map((e) => (
            <li key={e.id}>
              <Link href={`/expenses/${e.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-stone-50">
                <div className="min-w-0">
                  <p className="truncate font-medium">{e.merchant ?? "Expense"}</p>
                  <p className="text-sm text-stone-600">
                    {formatDate(e.transaction_date)} · {e.category?.name ?? "Uncategorized"}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-medium tabular-nums">{formatMoney(e.amount_minor, e.currency)}</p>
                  <span className={`mt-1 inline-block rounded px-2 py-0.5 text-xs ${badge[e.status]}`}>{STATUS_LABEL[e.status]}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {page.next_cursor && (
        <Link href={`/expenses?${nextQs}`} className="inline-block rounded-md border border-stone-300 px-4 py-2 text-sm hover:bg-stone-100">
          Next page
        </Link>
      )}
    </main>
  );
}
