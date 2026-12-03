import Link from "next/link";
import { ArrowLeft, Receipt } from "lucide-react";
import { notFound } from "next/navigation";
import { categoryListSchema, expenseDetailSchema, formatMoney } from "@munshi/contracts";
import { Alert, Card, CardHeader, EmptyState, PageHeader, TD, TH, Table } from "../../../../components/ui";
import { API, apiGet, apiGetOrNull } from "../../../../lib/api";
import { REVIEW_REASONS, formatDate } from "../../../../lib/format";
import { ExpenseEditor } from "./expense-editor";

export default async function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const expense = await apiGetOrNull(`/expenses/${id}`, expenseDetailSchema);
  if (!expense) notFound();
  const categories = await apiGet("/categories?kind=expense", categoryListSchema);

  return (
    <main className="space-y-6">
      <div className="space-y-3">
        <Link href="/expenses" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-muted hover:text-ink">
          <ArrowLeft aria-hidden="true" className="size-4" />
          Expenses
        </Link>
        <PageHeader title={expense.merchant ?? "Expense"} description={`${formatMoney(expense.amount_minor, expense.currency)} on ${formatDate(expense.transaction_date)}`} />
      </div>

      {expense.status === "pending_review" && (
        <Alert tone="warning" title="Needs your review">
          {expense.review_reasons.length > 0 ? (
            <ul className="list-disc pl-4">
              {expense.review_reasons.map((r) => (
                <li key={r}>{REVIEW_REASONS[r] ?? r}</li>
              ))}
            </ul>
          ) : (
            "Check the details, then confirm."
          )}
        </Alert>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Details" />
          <ExpenseEditor expense={expense} categories={categories} apiUrl={API} />
        </Card>
        <div className="space-y-6">
          {expense.receipt_id ? (
            <Card>
              <CardHeader title="Receipt" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`${API}/receipts/${expense.receipt_id}/file`} alt="Receipt" className="max-h-[32rem] w-full object-contain p-5" />
            </Card>
          ) : (
            <EmptyState icon={Receipt} title="No receipt attached">
              This expense was added without a photo.
            </EmptyState>
          )}
          {expense.items.length > 0 && (
            <Table>
              <thead>
                <tr className="border-b">
                  <TH>Item</TH>
                  <TH className="text-right">Qty</TH>
                  <TH className="text-right">Total</TH>
                </tr>
              </thead>
              <tbody>
                {expense.items.map((i, n) => (
                  <tr key={n} className="border-b last:border-b-0">
                    <TD>{i.description}</TD>
                    <TD className="text-right">{i.quantity}</TD>
                    <TD className="text-right">{formatMoney(i.total_minor, expense.currency)}</TD>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      </div>
    </main>
  );
}
