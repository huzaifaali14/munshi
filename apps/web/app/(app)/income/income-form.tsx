"use client";

import { useState } from "react";
import { CURRENCY_EXPONENTS, parseMajor, type Category } from "@munshi/contracts";
import { Field, Notice, useAction } from "../../../components/forms";
import { inputCls, primaryBtn } from "../../../lib/styles";

const today = () => new Date().toLocaleDateString("en-CA");

export function IncomeForm({ categories, defaultCurrency }: { categories: Category[]; defaultCurrency: string }) {
  const { busy, error, setError, run } = useAction();
  const [form, setForm] = useState({ source: "", amount: "", currency: defaultCurrency, received_on: today(), category_id: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseMajor(form.amount, CURRENCY_EXPONENTS[form.currency] ?? 2);
    if (amount == null) return setError("Enter a valid amount, for example 250000 or 1500.50.");
    await run("/income", "POST", { source: form.source.trim(), received_on: form.received_on, amount_minor: amount, currency: form.currency, category_id: form.category_id || null }, () =>
      setForm({ ...form, source: "", amount: "" }),
    );
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-3 rounded-md border border-stone-200 bg-white p-4 sm:grid-cols-6">
      <div className="col-span-2">
        <Field label="Source">
          <input className={inputCls} value={form.source} onChange={set("source")} maxLength={200} required placeholder="Employer, client…" />
        </Field>
      </div>
      <Field label="Amount">
        <input className={`${inputCls} tabular-nums`} value={form.amount} onChange={set("amount")} inputMode="decimal" required />
      </Field>
      <Field label="Currency">
        <select className={inputCls} value={form.currency} onChange={set("currency")}>
          {Object.keys(CURRENCY_EXPONENTS).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>
      <Field label="Date">
        <input type="date" className={inputCls} value={form.received_on} onChange={set("received_on")} required />
      </Field>
      <Field label="Category">
        <select className={inputCls} value={form.category_id} onChange={set("category_id")}>
          <option value="">None</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="col-span-2 flex items-end gap-3 sm:col-span-6">
        <button className={primaryBtn} disabled={busy}>
          Add income
        </button>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </form>
  );
}
