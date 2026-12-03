"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { CURRENCY_EXPONENTS, formatMoney, parseMajor, type Category, type SavingsGoal } from "@munshi/contracts";
import { useCloseDialog } from "../../../components/dialog";
import { ActionButton, FormActions, useAction } from "../../../components/forms";
import { formatDate } from "../../../lib/format";
import { Badge, Button, ErrorText, Field, Input, Progress, Select } from "../../../components/ui";

const pad = (n: number) => String(n).padStart(2, "0");
function currentMonth(): { start: string; end: string } {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const ym = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  return { start: `${ym}-01`, end: `${ym}-${pad(last)}` };
}
const CURRENCIES = Object.keys(CURRENCY_EXPONENTS);

export function BudgetRowActions({ id, name }: { id: string; name: string }) {
  return (
    <ActionButton
      path={`/budgets/${id}`}
      method="DELETE"
      label={`Delete ${name} budget`}
      icon={<Trash2 aria-hidden="true" />}
      confirm={{ title: "Delete this budget?", body: "Your expenses stay as they are.", confirmLabel: "Delete budget" }}
    />
  );
}

export function BudgetForm({ categories, defaultCurrency }: { categories: Category[]; defaultCurrency: string }) {
  const { busy, error, setError, run } = useAction();
  const close = useCloseDialog();
  const month = currentMonth();
  const [form, setForm] = useState({ category_id: categories[0]?.id ?? "", limit: "", currency: defaultCurrency, start: month.start, end: month.end });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="grid grid-cols-2 gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const limit = parseMajor(form.limit, CURRENCY_EXPONENTS[form.currency] ?? 2);
        if (limit == null) return setError("Enter a valid limit, for example 50000.");
        if (!form.category_id) return setError("Choose a category.");
        const ok = await run("/budgets", "POST", { category_id: form.category_id, period_start: form.start, period_end: form.end, limit_minor: limit, currency: form.currency });
        if (ok) close();
      }}
    >
      <div className="col-span-2">
        <Field label="Category">
          <Select value={form.category_id} onChange={set("category_id")} required>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Limit">
        <Input className="tabular-nums" value={form.limit} onChange={set("limit")} inputMode="decimal" required />
      </Field>
      <Field label="Currency">
        <Select value={form.currency} onChange={set("currency")}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
      </Field>
      <Field label="From">
        <Input type="date" value={form.start} onChange={set("start")} required />
      </Field>
      <Field label="To">
        <Input type="date" value={form.end} onChange={set("end")} required />
      </Field>
      <FormActions submit="Add budget" disabled={busy} error={error && (error.includes("check") ? "That period overlaps an existing budget for this category, or a value is invalid." : error)} />
    </form>
  );
}

export function GoalForm({ defaultCurrency }: { defaultCurrency: string }) {
  const { busy, error, setError, run } = useAction();
  const close = useCloseDialog();
  const [form, setForm] = useState({ name: "", target: "", currency: defaultCurrency, date: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="grid grid-cols-2 gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const target = parseMajor(form.target, CURRENCY_EXPONENTS[form.currency] ?? 2);
        if (target == null) return setError("Enter a valid target amount.");
        const ok = await run("/savings-goals", "POST", { name: form.name.trim(), target_minor: target, currency: form.currency, target_date: form.date || null });
        if (ok) close();
      }}
    >
      <div className="col-span-2">
        <Field label="Goal">
          <Input value={form.name} onChange={set("name")} maxLength={120} required placeholder="Emergency fund" />
        </Field>
      </div>
      <Field label="Target">
        <Input className="tabular-nums" value={form.target} onChange={set("target")} inputMode="decimal" required />
      </Field>
      <Field label="Currency">
        <Select value={form.currency} onChange={set("currency")}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
      </Field>
      <Field label="Target date">
        <Input type="date" value={form.date} onChange={set("date")} />
      </Field>
      <FormActions submit="Add goal" disabled={busy} error={error} />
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
    <li className="space-y-3 rounded-lg border bg-surface px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2">
            <span className="truncate font-medium">{goal.name}</span>
            {!active && <Badge tone={goal.status === "achieved" ? "success" : "neutral"}>{goal.status === "achieved" ? "Achieved" : "Archived"}</Badge>}
          </p>
          {goal.target_date && <p className="text-[13px] text-ink-muted">Target date {formatDate(goal.target_date)}</p>}
        </div>
        <ActionButton
          path={`/savings-goals/${goal.id}`}
          method="DELETE"
          label={`Delete ${goal.name}`}
          icon={<Trash2 aria-hidden="true" />}
          confirm={{ title: "Delete this goal?", body: "The amounts you recorded for it will go too.", confirmLabel: "Delete goal" }}
        />
      </div>
      <div className="space-y-1.5">
        <div className="flex justify-between gap-3">
          <span className="tabular-nums">
            {formatMoney(goal.saved_minor, goal.currency)} <span className="text-ink-muted">of {formatMoney(goal.target_minor, goal.currency)}</span>
          </span>
          <span className="text-ink-muted tabular-nums">{pct}%</span>
        </div>
        <Progress value={goal.progress} label={`${goal.name} progress`} />
      </div>
      {active && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-32">
            <Input className="tabular-nums" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="Amount" aria-label={`Amount for ${goal.name}`} />
          </div>
          <Button disabled={busy || !amount} onClick={() => contribute(1)}>
            Add
          </Button>
          <Button variant="ghost" disabled={busy || !amount} onClick={() => contribute(-1)}>
            Withdraw
          </Button>
          {goal.progress >= 1 && (
            <Button disabled={busy} onClick={() => run(`/savings-goals/${goal.id}`, "PATCH", { version: goal.version, status: "achieved" })}>
              Mark achieved
            </Button>
          )}
        </div>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </li>
  );
}
