import { Download, ScrollText } from "lucide-react";
import { categoriesReportSchema, expenseSchema, formatMoney, incomeSchema, pageSchema, summaryReportSchema } from "@munshi/contracts";
import { PrintButton } from "../../../components/print-button";
import { Alert, Button, EmptyState, Input, PageHeader, TD, TH, Table, buttonCls } from "../../../components/ui";
import { API, apiGet } from "../../../lib/api";
import { formatDate } from "../../../lib/format";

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
      <PageHeader
        title={`Statement, ${title}`}
        description={`${formatDate(from)} to ${formatDate(to)}. Posted records only; each currency is shown on its own.`}
        actions={
          <>
            <a href={`${API}/reports/export.csv?${range}`} className={buttonCls()}>
              <Download aria-hidden="true" />
              Export CSV
            </a>
            <PrintButton />
          </>
        }
      />
      <form method="get" className="flex items-center gap-2 print:hidden">
        <div className="w-48">
          <Input type="month" name="month" defaultValue={month} aria-label="Month" />
        </div>
        <Button type="submit">Show</Button>
      </form>

      {summary.pending_review_count > 0 && (
        <Alert tone="warning" title={`${summary.pending_review_count} receipt${summary.pending_review_count === 1 ? "" : "s"} in this month still need${summary.pending_review_count === 1 ? "s" : ""} review`}>
          Not counted in this statement.
        </Alert>
      )}

      {summary.currencies.length === 0 ? (
        <EmptyState icon={ScrollText} title={`No posted records in ${title}`}>
          Choose another month, or add income and expenses.
        </EmptyState>
      ) : (
        <>
          <section aria-label="Totals" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {summary.currencies.map((c) => (
              <div key={c.currency} className="break-inside-avoid rounded-lg border bg-surface px-5 py-4">
                <p className="font-semibold">{c.currency}</p>
                <dl className="mt-2 space-y-1.5">
                  {[
                    ["Income", c.income_minor],
                    ["Expenses", c.expense_minor],
                    ["Refunds", c.refund_minor],
                    ["Net spending", c.net_expense_minor],
                    ["Net cash flow", c.net_flow_minor],
                  ].map(([label, value], n) => (
                    <div key={label as string} className={`flex justify-between gap-3 ${n === 4 ? "border-t pt-1.5 font-semibold" : ""}`}>
                      <dt className={n === 4 ? "" : "text-ink-muted"}>{label}</dt>
                      <dd className="tabular-nums">{formatMoney(value as number, c.currency)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </section>

          {categories.items.length > 0 && (
            <section aria-label="Spending by category" className="break-inside-avoid space-y-3">
              <h2 className="text-base font-semibold tracking-[-0.01em]">Spending by category</h2>
              <Table>
                <thead>
                  <tr className="border-b">
                    <TH>Category</TH>
                    <TH className="text-right">Records</TH>
                    <TH className="text-right">Net spend</TH>
                  </tr>
                </thead>
                <tbody>
                  {categories.items.map((c) => (
                    <tr key={`${c.category?.id ?? "none"}-${c.currency}`} className="border-b last:border-b-0">
                      <TD>{c.category?.name ?? "Uncategorized"}</TD>
                      <TD className="text-right">{c.transaction_count}</TD>
                      <TD className="text-right">{formatMoney(c.total_minor, c.currency)}</TD>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </section>
          )}

          <section aria-label="Transactions" className="space-y-3">
            <h2 className="text-base font-semibold tracking-[-0.01em]">Transactions</h2>
            <Table>
              <thead>
                <tr className="border-b">
                  <TH>Date</TH>
                  <TH>Description</TH>
                  <TH>Category</TH>
                  <TH className="text-right">Amount</TH>
                </tr>
              </thead>
              <tbody>
                {[
                  ...income.items.map((i) => ({ id: i.id, date: i.received_on, name: i.source ?? "Income", category: i.category?.name, text: `+${formatMoney(i.amount_minor, i.currency)}` })),
                  ...expenses.items.map((e) => ({ id: e.id, date: e.transaction_date, name: e.merchant ?? "Expense", category: e.category?.name, text: `-${formatMoney(e.amount_minor, e.currency)}` })),
                ]
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .map((t) => (
                    <tr key={t.id} className="break-inside-avoid border-b last:border-b-0">
                      <TD className="whitespace-nowrap text-ink-muted">{formatDate(t.date)}</TD>
                      <TD>{t.name}</TD>
                      <TD className="text-ink-muted">{t.category ?? "Uncategorized"}</TD>
                      <TD className="text-right whitespace-nowrap">{t.text}</TD>
                    </tr>
                  ))}
              </tbody>
            </Table>
            {(expenses.next_cursor || income.next_cursor) && <p className="text-ink-muted">Showing the first 100 of each. Export CSV for the complete list.</p>}
          </section>
        </>
      )}
    </main>
  );
}
