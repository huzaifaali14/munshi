"use client";

import { useState } from "react";
import { CURRENCY_EXPONENTS, formatMoney, parseMajor, type Recurring } from "@munshi/contracts";
import { ActionButton, Field, Notice, useAction } from "../../../components/forms";
import { formatDate } from "../../../lib/format";
import { dangerBtn, ghostBtn, inputCls, primaryBtn } from "../../../lib/styles";

const FREQ_LABEL: Record<string, string> = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" };

function describe(rrule: string): string {
  const m = rrule.match(/^FREQ=(\w+)(?:;INTERVAL=(\d+))?$/);
  if (!m) return rrule;
  const unit = FREQ_LABEL[m[1]!] ?? m[1]!.toLowerCase();
  const n = Number(m[2] ?? 1);
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
}

const today = () => new Date().toLocaleDateString("en-CA");

export function RecurringForm({ defaultCurrency }: { defaultCurrency: string }) {
  const { busy, error, setError, run } = useAction();
  const [form, setForm] = useState({ type: "income", label: "", amount: "", currency: defaultCurrency, freq: "MONTHLY", interval: "1", start_on: today() });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseMajor(form.amount, CURRENCY_EXPONENTS[form.currency] ?? 2);
    const interval = Number(form.interval);
    if (amount == null) return setError("Enter a valid amount, for example 250000 or 1500.50.");
    if (!Number.isInteger(interval) || interval < 1 || interval > 365) return setError("Repeat interval must be a whole number from 1 to 365.");
    const rrule = interval === 1 ? `FREQ=${form.freq}` : `FREQ=${form.freq};INTERVAL=${interval}`;
    await run("/recurring", "POST", { type: form.type, label: form.label.trim(), amount_minor: amount, currency: form.currency, rrule, start_on: form.start_on }, () =>
      setForm({ ...form, label: "", amount: "" }),
    );
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-3 rounded-md border border-stone-200 bg-white p-4 sm:grid-cols-6">
      <Field label="Type">
        <select className={inputCls} value={form.type} onChange={set("type")}>
          <option value="income">Income</option>
          <option value="expense">Expense</option>
        </select>
      </Field>
      <div className="col-span-2">
        <Field label="Name">
          <input className={inputCls} value={form.label} onChange={set("label")} maxLength={200} required placeholder="Salary, rent…" />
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
      <Field label="First date">
        <input type="date" className={inputCls} value={form.start_on} onChange={set("start_on")} required />
      </Field>
      <Field label="Repeats">
        <select className={inputCls} value={form.freq} onChange={set("freq")}>
          <option value="DAILY">Daily</option>
          <option value="WEEKLY">Weekly</option>
          <option value="MONTHLY">Monthly</option>
          <option value="YEARLY">Yearly</option>
        </select>
      </Field>
      <Field label="Every N">
        <input className={`${inputCls} tabular-nums`} value={form.interval} onChange={set("interval")} inputMode="numeric" />
      </Field>
      <div className="col-span-2 flex items-end gap-3 sm:col-span-4">
        <button className={primaryBtn} disabled={busy}>
          Add recurring
        </button>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </form>
  );
}

export function RecurringList({ items }: { items: Recurring[] }) {
  return (
    <ul className="divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
      {items.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-medium">
              {r.label} {!r.active && <span className="text-sm font-normal text-stone-500">(paused)</span>}
            </p>
            <p className="text-sm text-stone-600">
              {describe(r.rrule)} · {r.type} · next {formatDate(r.next_run_on)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="font-medium tabular-nums">{formatMoney(r.amount_minor, r.currency)}</span>
            <ActionButton path={`/recurring/${r.id}`} method="PATCH" body={{ active: !r.active }} label={r.active ? "Pause" : "Resume"} className={ghostBtn} />
            <ActionButton path={`/recurring/${r.id}`} method="DELETE" label="Delete" confirm="Delete this recurring rule? Past entries stay." className={dangerBtn} />
          </div>
        </li>
      ))}
    </ul>
  );
}
