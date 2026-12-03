"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { CURRENCY_EXPONENTS, formatMoney, parseMajor, type Recurring } from "@munshi/contracts";
import { useCloseDialog } from "../../../components/dialog";
import { ActionButton, FormActions, useAction } from "../../../components/forms";
import { formatDate } from "../../../lib/format";
import { Badge, Field, Input, List, Select } from "../../../components/ui";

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
  const close = useCloseDialog();
  const [form, setForm] = useState({ type: "income", label: "", amount: "", currency: defaultCurrency, freq: "MONTHLY", interval: "1", start_on: today() });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseMajor(form.amount, CURRENCY_EXPONENTS[form.currency] ?? 2);
    const interval = Number(form.interval);
    if (amount == null) return setError("Enter a valid amount, for example 250000 or 1500.50.");
    if (!Number.isInteger(interval) || interval < 1 || interval > 365) return setError("Repeat interval must be a whole number from 1 to 365.");
    const rrule = interval === 1 ? `FREQ=${form.freq}` : `FREQ=${form.freq};INTERVAL=${interval}`;
    await run("/recurring", "POST", { type: form.type, label: form.label.trim(), amount_minor: amount, currency: form.currency, rrule, start_on: form.start_on }, close);
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-4">
      <Field label="Type">
        <Select value={form.type} onChange={set("type")}>
          <option value="income">Income</option>
          <option value="expense">Expense</option>
        </Select>
      </Field>
      <div className="col-span-2">
        <Field label="Name">
          <Input value={form.label} onChange={set("label")} maxLength={200} required placeholder="Salary, rent…" />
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
      <Field label="First date">
        <Input type="date" value={form.start_on} onChange={set("start_on")} required />
      </Field>
      <Field label="Repeats">
        <Select value={form.freq} onChange={set("freq")}>
          <option value="DAILY">Daily</option>
          <option value="WEEKLY">Weekly</option>
          <option value="MONTHLY">Monthly</option>
          <option value="YEARLY">Yearly</option>
        </Select>
      </Field>
      <Field label="Repeat every (number)">
        <Input className="tabular-nums" value={form.interval} onChange={set("interval")} inputMode="numeric" />
      </Field>
      <FormActions submit="Add recurring" disabled={busy} error={error} />
    </form>
  );
}

export function RecurringList({ items }: { items: Recurring[] }) {
  return (
    <List>
      {items.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2">
              <span className="truncate font-medium">{r.label}</span>
              {!r.active && <Badge>Paused</Badge>}
            </p>
            <p className="text-[13px] text-ink-muted">
              {describe(r.rrule)} · {r.type === "income" ? "Income" : "Expense"} · next {formatDate(r.next_run_on)}
            </p>
          </div>
          <div className="flex flex-none items-center gap-2">
            <span className="font-medium tabular-nums">{formatMoney(r.amount_minor, r.currency)}</span>
            <ActionButton path={`/recurring/${r.id}`} method="PATCH" body={{ active: !r.active }} label={r.active ? "Pause" : "Resume"} />
            <ActionButton
              path={`/recurring/${r.id}`}
              method="DELETE"
              label={`Delete ${r.label}`}
              icon={<Trash2 aria-hidden="true" />}
              confirm={{ title: "Delete this recurring item?", body: "Entries it already added will stay.", confirmLabel: "Delete item" }}
            />
          </div>
        </li>
      ))}
    </List>
  );
}
