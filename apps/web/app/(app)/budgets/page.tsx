import { PiggyBank, Target } from "lucide-react";
import { authUserSchema, budgetListSchema, categoryListSchema, formatMoney, savingsGoalListSchema } from "@munshi/contracts";
import { FormDialog } from "../../../components/dialog";
import { EmptyState, PageHeader, Progress, SectionHeader } from "../../../components/ui";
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
    <main className="space-y-10">
      <section className="space-y-6">
        <PageHeader
          title="Budgets"
          description="Counts posted expenses minus refunds, in the budget's category and currency. Expenses awaiting review aren't included."
          actions={
            <FormDialog label="Add budget" title="Add budget">
              <BudgetForm categories={categories} defaultCurrency={me.default_currency} />
            </FormDialog>
          }
        />
        {budgets.length === 0 ? (
          <EmptyState icon={PiggyBank} title="No budgets yet">
            Add one to see how much of it you have left.
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {budgets.map((b) => {
              const over = b.utilization > 1;
              return (
                <li key={b.id} className="space-y-3 rounded-lg border bg-surface px-5 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{b.category.name}</p>
                      <p className="text-[13px] text-ink-muted">
                        {formatDate(b.period_start)} – {formatDate(b.period_end)}
                      </p>
                    </div>
                    <BudgetRowActions id={b.id} name={b.category.name} />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap justify-between gap-x-3">
                      <span className="tabular-nums">
                        {formatMoney(b.spent_minor, b.currency)} <span className="text-ink-muted">of {formatMoney(b.limit_minor, b.currency)}</span>
                      </span>
                      <span className={`tabular-nums ${over ? "font-medium text-danger" : "text-ink-muted"}`}>
                        {over ? `Over by ${formatMoney(-b.remaining_minor, b.currency)}` : `${formatMoney(b.remaining_minor, b.currency)} left`}
                      </span>
                    </div>
                    <Progress value={b.utilization} over={over} label={`${b.category.name} budget used`} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-4">
        <SectionHeader
          title="Savings goals"
          description="Goals track what you set aside. Munshi never holds or moves your money."
          actions={
            <FormDialog label="Add goal" title="Add savings goal" variant="secondary">
              <GoalForm defaultCurrency={me.default_currency} />
            </FormDialog>
          }
        />
        {goals.length === 0 ? (
          <EmptyState icon={Target} title="No savings goals yet">
            Add one, like an emergency fund, and record what you put aside.
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {goals.map((g) => (
              <GoalRow key={g.id} goal={g} />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
