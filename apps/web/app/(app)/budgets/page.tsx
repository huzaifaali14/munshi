import { authUserSchema, budgetListSchema, categoryListSchema, formatMoney, savingsGoalListSchema } from "@munshi/contracts";
import { apiGet } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { BudgetForm, BudgetRowActions, GoalForm, GoalRow } from "./budget-parts";

export default async function BudgetsPage() {
  const [budgets, goals, categories, me] = await Promise.all([
    apiGet("/budgets", budgetListSchema),
    apiGet("/savings-goals", savingsGoalListSchema),
    apiGet("/categories?kind=expense", categoryListSchema),
    apiGet("/auth/me", authUserSchema),
  ]);

  return (
    <main className="space-y-8">
      <section className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Budgets</h1>
        <p className="text-sm text-stone-600">Spending counts posted expenses minus refunds in the budget&apos;s category and currency. Expenses awaiting review aren&apos;t included.</p>
        <BudgetForm categories={categories} defaultCurrency={me.default_currency} />
        {budgets.length === 0 ? (
          <p className="text-sm text-stone-500">No budgets yet.</p>
        ) : (
          <ul className="space-y-3">
            {budgets.map((b) => {
              const over = b.utilization > 1;
              return (
                <li key={b.id} className="rounded-md border border-stone-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{b.category.name}</p>
                      <p className="text-sm text-stone-600">
                        {formatDate(b.period_start)} – {formatDate(b.period_end)}
                      </p>
                    </div>
                    <BudgetRowActions id={b.id} />
                  </div>
                  <div className="mt-3 flex justify-between text-sm">
                    <span className="tabular-nums">
                      {formatMoney(b.spent_minor, b.currency)} of {formatMoney(b.limit_minor, b.currency)}
                    </span>
                    <span className={over ? "font-medium text-red-700" : "text-stone-600"}>
                      {over ? `Over by ${formatMoney(-b.remaining_minor, b.currency)}` : `${formatMoney(b.remaining_minor, b.currency)} left`}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 rounded bg-stone-100" role="progressbar" aria-valuenow={Math.round(b.utilization * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${b.category.name} budget used`}>
                    <div className={`h-2 rounded ${over ? "bg-red-600" : "bg-[#2a78d6]"}`} style={{ width: `${Math.min(100, Math.max(1, b.utilization * 100))}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Savings goals</h2>
        <p className="text-sm text-stone-600">Goals track what you set aside. Munshi never holds or moves your money.</p>
        <GoalForm defaultCurrency={me.default_currency} />
        {goals.length === 0 ? (
          <p className="text-sm text-stone-500">No savings goals yet.</p>
        ) : (
          <ul className="space-y-3">
            {goals.map((g) => (
              <GoalRow key={g.id} goal={g} />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
