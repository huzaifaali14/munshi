"use client";

import { useState } from "react";
import { CURRENCY_EXPONENTS, formatMoney, parseMajor, type Category, type SavingsGoal } from "@munshi/contracts";
import { ActionButton, Field, Notice, useAction } from "../../../components/forms";
import { dangerBtn, ghostBtn, inputCls, primaryBtn } from "../../../lib/styles";

const pad = (n: number) => String(n).padStart(2, "0");
function currentMonth(): { start: string; end: string } {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const ym = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  return { start: `${ym}-01`, end: `${ym}-${pad(last)}` };
}
const CURRENCIES = Object.keys(CURRENCY_EXPONENTS);

export function BudgetRowActions({ id }: { id: string }) {
  return <ActionButton path={`/budgets/${id}`} method="DELETE" label="Delete" confirm="Delete this budget?" className={dangerBtn} />;
}

export function BudgetForm({ categories, defaultCurrency }: { categories: Category[]; defaultCurrency: string }) {
  const { busy, error, setError, run } = useAction();
  const month = currentMonth();
  const [form, setForm] = useState({ category_id: categories[0]?.id ?? "", limit: "", currency: defaultCurrency, start: month.start, end: month.end });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="grid grid-cols-2 gap-3 rounded-md border border-stone-200 bg-white p-4 sm:grid-cols-6"
      onSubmit={async (e) => {
        e.preventDefault();
        const limit = parseMajor(form.limit, CURRENCY_EXPONENTS[form.currency] ?? 2);
        if (limit == null) return setError("Enter a valid limit, for example 50000.");
        if (!form.category_id) return setError("Choose a category.");
        const ok = await run("/budgets", "POST", { category_id: form.category_id, period_start: form.start, period_end: form.end, limit_minor: limit, currency: form.currency });
        if (ok) setForm({ ...form, limit: "" });
      }}
    >
      <div className="col-span-2">
        <Field label="Category">
          <select className={inputCls} value={form.category_id} onChange={set("category_id")} required>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Limit">
        <input className={`${inputCls} tabular-nums`} value={form.limit} onChange={set("limit")} inputMode="decimal" required />
      </Field>
      <Field label="Currency">
        <select className={inputCls} value={form.currency} onChange={set("currency")}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>
      <Field label="From">
        <input type="date" className={inputCls} value={form.start} onChange={set("start")} required />
      </Field>
      <Field label="To">
        <input type="date" className={inputCls} value={form.end} onChange={set("end")} required />
      </Field>
      <div className="col-span-2 flex items-center gap-3 sm:col-span-6">
        <button className={primaryBtn} disabled={busy}>
          Add budget
        </button>
        {error && <Notice kind="error">{error.includes("check") ? "That period overlaps an existing budget for this category, or a value is invalid." : error}</Notice>}
      </div>
    </form>
  );
}

export function GoalForm({ defaultCurrency }: { defaultCurrency: string }) {
  const { busy, error, setError, run } = useAction();
  const [form, setForm] = useState({ name: "", target: "", currency: defaultCurrency, date: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="grid grid-cols-2 gap-3 rounded-md border border-stone-200 bg-white p-4 sm:grid-cols-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const target = parseMajor(form.target, CURRENCY_EXPONENTS[form.currency] ?? 2);
        if (target == null) return setError("Enter a valid target amount.");
        const ok = await run("/savings-goals", "POST", { name: form.name.trim(), target_minor: target, currency: form.currency, target_date: form.date || null });
        if (ok) setForm({ ...form, name: "", target: "", date: "" });
      }}
    >
      <div className="col-span-2">
        <Field label="Goal">
          <input className={inputCls} value={form.name} onChange={set("name")} maxLength={120} required placeholder="Emergency fund" />
        </Field>
      </div>
      <Field label="Target">
        <input className={`${inputCls} tabular-nums`} value={form.target} onChange={set("target")} inputMode="decimal" required />
      </Field>
      <Field label="Currency">
        <select className={inputCls} value={form.currency} onChange={set("currency")}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>
      <Field label="Target date">
        <input type="date" className={inputCls} value={form.date} onChange={set("date")} />
      </Field>
      <div className="col-span-2 flex items-center gap-3 sm:col-span-5">
        <button className={primaryBtn} disabled={busy}>
          Add goal
        </button>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </form>
  );
}

export function GoalRow({ goal }: { goal: SavingsGoal }) {
  const { busy, error, setError, run } = useAction();
  const [amount, setAmount] = useState("");
  const active = goal.status === "active";
  const pct = Math.round(goal.progress * 100);

  async function contribute(sign: 1 | -1) {
    const minor = parseMajor(amount, CURRENCY_EXPONENTS[goal.currency] ?? 2);
    if (minor == null) return setError("Enter a valid amount.");
    const ok = await run(`/savings-goals/${goal.id}/contributions`, "POST", { amount_minor: sign * minor, contributed_on: new Date().toLocaleDateString("en-CA") });
    if (ok) setAmount("");
  }

  return (
    <li className="rounded-md border border-stone-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">
            {goal.name} {!active && <span className="text-sm font-normal text-stone-500">({goal.status})</span>}
          </p>
          {goal.target_date && <p className="text-sm text-stone-600">Target date {goal.target_date}</p>}
        </div>
        <ActionButton path={`/savings-goals/${goal.id}`} method="DELETE" label="Delete" confirm="Delete this goal?" className={dangerBtn} />
      </div>
      <div className="mt-3 flex justify-between text-sm">
        <span className="tabular-nums">
          {formatMoney(goal.saved_minor, goal.currency)} of {formatMoney(goal.target_minor, goal.currency)}
        </span>
        <span className="text-stone-600">{pct}%</span>
      </div>
      <div className="mt-1.5 h-2 rounded bg-stone-100" role="progressbar" aria-valuenow={Math.min(100, pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`${goal.name} progress`}>
        <div className="h-2 rounded bg-[#2a78d6]" style={{ width: `${Math.min(100, Math.max(1, pct))}%` }} />
      </div>
      {active && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input className={`${inputCls} max-w-40 tabular-nums`} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="Amount" aria-label={`Amount for ${goal.name}`} />
          <button className={ghostBtn} disabled={busy || !amount} onClick={() => contribute(1)}>
            Add
          </button>
          <button className={ghostBtn} disabled={busy || !amount} onClick={() => contribute(-1)}>
            Withdraw
          </button>
          {goal.progress >= 1 && (
            <button className={ghostBtn} disabled={busy} onClick={() => run(`/savings-goals/${goal.id}`, "PATCH", { version: goal.version, status: "achieved" })}>
              Mark achieved
            </button>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </li>
  );
}
