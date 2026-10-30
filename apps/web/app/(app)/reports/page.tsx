import { categoriesReportSchema, expenseSchema, formatMoney, incomeSchema, pageSchema, summaryReportSchema } from "@munshi/contracts";
import { PrintButton } from "../../../components/print-button";
import { apiGet } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { inputCls, primaryBtn } from "../../../lib/styles";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function bounds(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** Printable monthly statement: the browser's "Save as PDF" produces the file, so no server-side PDF engine is needed. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const requested = (await searchParams).month;
  const month = requested && MONTH.test(requested) ? requested : new Date().toISOString().slice(0, 7);
  const { from, to } = bounds(month);
  const range = `from=${from}&to=${to}`;

  const [summary, categories, expenses, income] = await Promise.all([
    apiGet(`/reports/summary?${range}`, summaryReportSchema),
    apiGet(`/reports/categories?${range}`, categoriesReportSchema),
    apiGet(`/expenses?${range}&status=posted&limit=100`, pageSchema(expenseSchema)),
    apiGet(`/income?${range}&limit=100`, pageSchema(incomeSchema)),
  ]);
  const title = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });

  return (
    <main className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Statement, {title}</h1>
          <p className="text-sm text-stone-600">
            {formatDate(from)} to {formatDate(to)}. Posted records only; each currency is shown on its own.
          </p>
        </div>
        <form method="get" className="flex flex-wrap items-center gap-2 print:hidden">
          <input type="month" name="month" defaultValue={month} className={`${inputCls} w-auto`} aria-label="Month" />
          <button className={primaryBtn}>Show</button>
          <a href={`${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1"}/reports/export.csv?${range}`} className="rounded-md border border-stone-300 px-3 py-2 text-sm whitespace-nowrap hover:bg-stone-100">
            CSV
          </a>
          <PrintButton />
        </form>
      </div>

      {summary.pending_review_count > 0 && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {summary.pending_review_count} receipt{summary.pending_review_count === 1 ? "" : "s"} in this month still need review and are not counted.
        </p>
      )}

      {summary.currencies.length === 0 ? (
        <p className="rounded-md border border-dashed border-stone-300 px-4 py-10 text-center text-sm text-stone-600">No posted records in {title}.</p>
      ) : (
        <>
          <section aria-label="Totals" className="grid gap-3 sm:grid-cols-2">
            {summary.currencies.map((c) => (
              <div key={c.currency} className="rounded-md border border-stone-200 bg-white p-4 break-inside-avoid">
                <p className="text-sm font-medium text-stone-600">{c.currency}</p>
                <dl className="mt-2 space-y-1 text-sm">
                  {[
                    ["Income", c.income_minor],
                    ["Expenses", c.expense_minor],
                    ["Refunds", c.refund_minor],
                    ["Net spending", c.net_expense_minor],
                    ["Net cash flow", c.net_flow_minor],
                  ].map(([label, value]) => (
                    <div key={label as string} className="flex justify-between">
                      <dt>{label}</dt>
                      <dd className="tabular-nums">{formatMoney(value as number, c.currency)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </section>

          {categories.items.length > 0 && (
            <section aria-label="Spending by category" className="break-inside-avoid">
              <h2 className="mb-2 text-lg font-semibold tracking-tight">Spending by category</h2>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-stone-300 text-left text-stone-600">
                    <th className="py-1.5 font-medium">Category</th>
                    <th className="py-1.5 font-medium">Records</th>
                    <th className="py-1.5 text-right font-medium">Net spend</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.items.map((c) => (
                    <tr key={`${c.category?.id ?? "none"}-${c.currency}`} className="border-b border-stone-100">
                      <td className="py-1.5">{c.category?.name ?? "Uncategorized"}</td>
                      <td className="py-1.5 tabular-nums">{c.transaction_count}</td>
                      <td className="py-1.5 text-right tabular-nums">{formatMoney(c.total_minor, c.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section aria-label="Transactions">
            <h2 className="mb-2 text-lg font-semibold tracking-tight">Transactions</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-stone-300 text-left text-stone-600">
                  <th className="py-1.5 font-medium">Date</th>
                  <th className="py-1.5 font-medium">Description</th>
                  <th className="py-1.5 font-medium">Category</th>
                  <th className="py-1.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ...income.items.map((i) => ({ id: i.id, date: i.received_on, name: i.source ?? "Income", category: i.category?.name, text: `+${formatMoney(i.amount_minor, i.currency)}` })),
                  ...expenses.items.map((e) => ({ id: e.id, date: e.transaction_date, name: e.merchant ?? "Expense", category: e.category?.name, text: `-${formatMoney(e.amount_minor, e.currency)}` })),
                ]
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .map((t) => (
                    <tr key={t.id} className="border-b border-stone-100 break-inside-avoid">
                      <td className="py-1.5 whitespace-nowrap">{formatDate(t.date)}</td>
                      <td className="py-1.5">{t.name}</td>
                      <td className="py-1.5">{t.category ?? "Uncategorized"}</td>
                      <td className="py-1.5 text-right tabular-nums">{t.text}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {(expenses.next_cursor || income.next_cursor) && (
              <p className="mt-2 text-sm text-stone-600">Showing the first 100 of each. Use CSV for the complete list.</p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
