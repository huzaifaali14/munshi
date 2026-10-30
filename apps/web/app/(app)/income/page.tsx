import { authUserSchema, categoryListSchema, formatMoney, incomeSchema, pageSchema } from "@munshi/contracts";
import { ActionButton } from "../../../components/forms";
import { dangerBtn } from "../../../lib/styles";
import { apiGet } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { IncomeForm } from "./income-form";

export default async function IncomePage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { cursor } = await searchParams;
  const [page, categories, me] = await Promise.all([
    apiGet(`/income?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, pageSchema(incomeSchema)),
    apiGet("/categories?kind=income", categoryListSchema),
    apiGet("/auth/me", authUserSchema),
  ]);

  return (
    <main className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Income</h1>
      <IncomeForm categories={categories} defaultCurrency={me.default_currency} />

      {page.items.length === 0 ? (
        <p className="rounded-md border border-dashed border-stone-300 px-4 py-10 text-center text-sm text-stone-600">
          No income recorded yet. Add it above, or message Munshi: &ldquo;received 250000 from salary&rdquo;.
        </p>
      ) : (
        <ul className="divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
          {page.items.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{i.source ?? "Income"}</p>
                <p className="text-sm text-stone-600">
                  {formatDate(i.received_on)} · {i.category?.name ?? "Uncategorized"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span className="font-medium tabular-nums">{formatMoney(i.amount_minor, i.currency)}</span>
                <ActionButton path={`/income/${i.id}`} method="DELETE" label="Delete" confirm="Delete this income record?" className={dangerBtn} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {page.next_cursor && (
        <a href={`/income?cursor=${encodeURIComponent(page.next_cursor)}`} className="inline-block rounded-md border border-stone-300 px-4 py-2 text-sm hover:bg-stone-100">
          Next page
        </a>
      )}
    </main>
  );
}
