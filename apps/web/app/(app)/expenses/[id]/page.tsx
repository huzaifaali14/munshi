import Link from "next/link";
import { notFound } from "next/navigation";
import { categoryListSchema, expenseDetailSchema, formatMoney } from "@munshi/contracts";
import { API, apiGet, apiGetOrNull } from "../../../../lib/api";
import { REVIEW_REASONS } from "../../../../lib/format";
import { ExpenseEditor } from "./expense-editor";

export default async function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const expense = await apiGetOrNull(`/expenses/${id}`, expenseDetailSchema);
  if (!expense) notFound();
  const categories = await apiGet("/categories?kind=expense", categoryListSchema);

  return (
    <main className="space-y-5">
      <Link href="/expenses" className="text-sm text-stone-600 hover:text-stone-900">
        ← Expenses
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{expense.merchant ?? "Expense"}</h1>

      {expense.status === "pending_review" && (
        <div className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-medium">Needs your review</p>
          {expense.review_reasons.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {expense.review_reasons.map((r) => (
                <li key={r}>{REVIEW_REASONS[r] ?? r}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <ExpenseEditor expense={expense} categories={categories} apiUrl={API} />
        <div className="space-y-4">
          {expense.receipt_id ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`${API}/receipts/${expense.receipt_id}/file`}
              alt="Receipt"
              className="max-h-[28rem] w-full rounded-md border border-stone-200 bg-white object-contain"
            />
          ) : (
            <p className="rounded-md border border-dashed border-stone-300 px-4 py-8 text-center text-sm text-stone-600">No receipt attached</p>
          )}
          {expense.items.length > 0 && (
            <table className="w-full text-sm">
              <thead className="text-left text-stone-600">
                <tr>
                  <th className="py-1 font-medium">Item</th>
                  <th className="py-1 text-right font-medium">Qty</th>
                  <th className="py-1 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {expense.items.map((i, n) => (
                  <tr key={n} className="border-t border-stone-200">
                    <td className="py-1">{i.description}</td>
                    <td className="py-1 text-right tabular-nums">{i.quantity}</td>
                    <td className="py-1 text-right tabular-nums">{formatMoney(i.total_minor, expense.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </main>
  );
}
