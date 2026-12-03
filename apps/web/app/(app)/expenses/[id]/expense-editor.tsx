"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Trash2 } from "lucide-react";
import { CURRENCY_EXPONENTS, formatMinor, parseMajor, type Category, type ExpenseDetail } from "@munshi/contracts";
import { useConfirm } from "../../../../components/dialog";
import { Alert, Button, Field, Input, Select } from "../../../../components/ui";

function toMajor(minor: number, exponent: number): string {
  return formatMinor(minor, "", exponent).trim();
}

export function ExpenseEditor({ expense, categories, apiUrl }: { expense: ExpenseDetail; categories: Category[]; apiUrl: string }) {
  const router = useRouter();
  const ask = useConfirm();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [form, setForm] = useState({
    merchant: expense.merchant ?? "",
    transaction_date: expense.transaction_date,
    amount: toMajor(expense.amount_minor, CURRENCY_EXPONENTS[expense.currency] ?? 2),
    category_id: expense.category?.id ?? "",
    payment_method: expense.payment_method ?? "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function call(path: string, method: string, body?: unknown) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`${apiUrl}${path}`, {
        method,
        credentials: "include",
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 409) {
        setMessage({ kind: "error", text: "This record was changed elsewhere. Reload the page to see the latest version." });
        return null;
      }
      if (!res.ok) {
        setMessage({ kind: "error", text: "Something went wrong. Please check the values and try again." });
        return null;
      }
      return res;
    } catch {
      setMessage({ kind: "error", text: "Could not reach the server." });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseMajor(form.amount, CURRENCY_EXPONENTS[expense.currency] ?? 2);
    if (amount == null) return setMessage({ kind: "error", text: "Enter a valid amount, for example 4250.50." });
    if (!form.merchant.trim()) return setMessage({ kind: "error", text: "Merchant is required." });

    const res = await call(`/expenses/${expense.id}`, "PATCH", {
      version: expense.version,
      merchant: form.merchant.trim(),
      transaction_date: form.transaction_date,
      amount_minor: amount,
      category_id: form.category_id || null,
      payment_method: form.payment_method.trim() || null,
    });
    if (res) {
      setMessage({ kind: "ok", text: "Saved." });
      router.refresh();
    }
  }

  async function confirm() {
    if (await call(`/expenses/${expense.id}/confirm`, "POST")) router.refresh();
  }

  async function remove() {
    if (!(await ask({ title: "Delete this expense?", body: "It will be removed from your records and reports.", confirmLabel: "Delete expense" }))) return;
    if (await call(`/expenses/${expense.id}`, "DELETE")) {
      router.push("/expenses");
      router.refresh();
    }
  }

  return (
    <form onSubmit={save}>
      <div className="grid grid-cols-2 gap-4 p-5">
        <Field label="Merchant" className="col-span-2">
          <Input value={form.merchant} onChange={set("merchant")} maxLength={200} required />
        </Field>
        <Field label={`Amount (${expense.currency})`}>
          <Input className="tabular-nums" value={form.amount} onChange={set("amount")} inputMode="decimal" required />
        </Field>
        <Field label="Date">
          <Input type="date" value={form.transaction_date} onChange={set("transaction_date")} required />
        </Field>
        <Field label="Category">
          <Select value={form.category_id} onChange={set("category_id")}>
            <option value="">Uncategorized</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Payment method">
          <Input value={form.payment_method} onChange={set("payment_method")} maxLength={50} />
        </Field>
        {message && (
          <div className="col-span-2">
            <Alert tone={message.kind === "ok" ? "success" : "danger"} title={message.text} />
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-lg border-t bg-surface-subtle px-5 py-3">
        <Button variant="ghost" onClick={remove} disabled={busy}>
          <Trash2 aria-hidden="true" />
          Delete
        </Button>
        <div className="flex flex-wrap gap-2">
          {expense.status === "pending_review" && (
            <Button onClick={confirm} disabled={busy}>
              <Check aria-hidden="true" />
              Confirm as correct
            </Button>
          )}
          <Button type="submit" variant="primary" disabled={busy}>
            Save changes
          </Button>
        </div>
      </div>
    </form>
  );
}
