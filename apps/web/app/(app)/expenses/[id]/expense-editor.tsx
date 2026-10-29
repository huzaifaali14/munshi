"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CURRENCY_EXPONENTS, formatMinor, parseMajor, type Category, type ExpenseDetail } from "@munshi/contracts";

const input = "w-full rounded-md border border-stone-300 px-3 py-2 text-sm";

function toMajor(minor: number, exponent: number): string {
  return formatMinor(minor, "", exponent).trim();
}

export function ExpenseEditor({ expense, categories, apiUrl }: { expense: ExpenseDetail; categories: Category[]; apiUrl: string }) {
  const router = useRouter();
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
    if (!window.confirm("Delete this expense?")) return;
    if (await call(`/expenses/${expense.id}`, "DELETE")) {
      router.push("/expenses");
      router.refresh();
    }
  }

  return (
    <form onSubmit={save} className="space-y-3">
      <label className="block text-sm">
        <span className="mb-1 block text-stone-600">Merchant</span>
        <input className={input} value={form.merchant} onChange={set("merchant")} maxLength={200} required />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">
          <span className="mb-1 block text-stone-600">Amount ({expense.currency})</span>
          <input className={`${input} tabular-nums`} value={form.amount} onChange={set("amount")} inputMode="decimal" required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-stone-600">Date</span>
          <input type="date" className={input} value={form.transaction_date} onChange={set("transaction_date")} required />
        </label>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block text-stone-600">Category</span>
        <select className={input} value={form.category_id} onChange={set("category_id")}>
          <option value="">Uncategorized</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        <span className="mb-1 block text-stone-600">Payment method</span>
        <input className={input} value={form.payment_method} onChange={set("payment_method")} maxLength={50} />
      </label>

      {message && (
        <p role="status" className={`rounded-md px-3 py-2 text-sm ${message.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>
          {message.text}
        </p>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <button disabled={busy} className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-50">
          Save changes
        </button>
        {expense.status === "pending_review" && (
          <button type="button" onClick={confirm} disabled={busy} className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-600 disabled:opacity-50">
            Confirm as correct
          </button>
        )}
        <button type="button" onClick={remove} disabled={busy} className="rounded-md border border-red-300 px-4 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">
          Delete
        </button>
      </div>
    </form>
  );
}
