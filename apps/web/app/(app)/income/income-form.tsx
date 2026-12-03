"use client";

import { useState } from "react";
import { CURRENCY_EXPONENTS, parseMajor, type Category } from "@munshi/contracts";
import { useCloseDialog } from "../../../components/dialog";
import { FormActions, useAction } from "../../../components/forms";
import { Field, Input, Select } from "../../../components/ui";

const today = () => new Date().toLocaleDateString("en-CA");

export function IncomeForm({ categories, defaultCurrency }: { categories: Category[]; defaultCurrency: string }) {
  const { busy, error, setError, run } = useAction();
  const close = useCloseDialog();
  const [form, setForm] = useState({ source: "", amount: "", currency: defaultCurrency, received_on: today(), category_id: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseMajor(form.amount, CURRENCY_EXPONENTS[form.currency] ?? 2);
    if (amount == null) return setError("Enter a valid amount, for example 250000 or 1500.50.");
    await run("/income", "POST", { source: form.source.trim(), received_on: form.received_on, amount_minor: amount, currency: form.currency, category_id: form.category_id || null }, close);
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-4">
      <div className="col-span-2">
        <Field label="Source">
          <Input value={form.source} onChange={set("source")} maxLength={200} required placeholder="Employer, client…" />
        </Field>
      </div>
      <Field label="Amount">
        <Input className="tabular-nums" value={form.amount} onChange={set("amount")} inputMode="decimal" required />
      </Field>
      <Field label="Currency">
        <Select value={form.currency} onChange={set("currency")}>
          {Object.keys(CURRENCY_EXPONENTS).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
      </Field>
      <Field label="Date">
        <Input type="date" value={form.received_on} onChange={set("received_on")} required />
      </Field>
      <Field label="Category">
        <Select value={form.category_id} onChange={set("category_id")}>
          <option value="">None</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <FormActions submit="Add income" disabled={busy} error={error} />
    </form>
  );
}
