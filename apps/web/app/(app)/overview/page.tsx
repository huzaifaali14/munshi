import Link from "next/link";
import { Receipt } from "lucide-react";
import {
  budgetListSchema,
  categoriesReportSchema,
  expenseSchema,
  formatMoney,
  pageSchema,
  processedMessageListSchema,
  reminderInboxListSchema,
  reminderListSchema,
  summaryReportSchema,
  trendsReportSchema,
} from "@munshi/contracts";
import { Attention } from "../../../components/attention";
import { TrendChart } from "../../../components/trend-chart";
import { Alert, Card, CardHeader, EmptyState, PageHeader, Progress, buttonCls } from "../../../components/ui";
import { apiGet } from "../../../lib/api";
import { formatDate } from "../../../lib/format";

export default async function Overview() {
  const [summary, trends, categories, recent, reminders, budgets, failed, inbox] = await Promise.all([
    apiGet("/reports/summary", summaryReportSchema),
    apiGet("/reports/trends?months=6", trendsReportSchema),
    apiGet("/reports/categories", categoriesReportSchema),
    apiGet("/expenses?limit=5", pageSchema(expenseSchema)),
    apiGet("/reminders?status=active&limit=5", reminderListSchema),
    apiGet("/budgets", budgetListSchema),
    apiGet("/messages", processedMessageListSchema),
    apiGet("/reminders/inbox", reminderInboxListSchema),
  ]);

  // The chart shows the currency with the most activity; every figure stays in its own currency.
  const activity = new Map<string, number>();
  for (const t of trends.items) activity.set(t.currency, (activity.get(t.currency) ?? 0) + t.income_minor + t.net_expense_minor);
  const chartCurrency = [...activity.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const points = trends.items.filter((t) => t.currency === chartCurrency);
  const topCategories = categories.items.slice(0, 5);
  const topMax = Math.max(1, ...topCategories.map((c) => Math.abs(c.total_minor)));
  const activeBudgets = budgets.filter((b) => b.period_start <= summary.to && b.period_end >= summary.from).slice(0, 4);

  return (
    <main className="space-y-6">
      <PageHeader title="Overview" description={`${formatDate(summary.from)} to ${formatDate(summary.to)}`} />

      <Attention messages={failed} inbox={inbox} />

      {summary.pending_review_count > 0 && (
        <Alert
          tone="warning"
          title={`${summary.pending_review_count} expense${summary.pending_review_count > 1 ? "s need" : " needs"} your review`}
          action={
            <Link href="/expenses?status=pending_review" className={buttonCls("secondary", "sm")}>
              Review
            </Link>
          }
        >
          Not counted below until confirmed.
        </Alert>
      )}

      {summary.currencies.length === 0 ? (
        <EmptyState icon={Receipt} title="Nothing recorded this month">
          Send a receipt photo or a message like &ldquo;spent 500 on lunch&rdquo; to Munshi on WhatsApp.
        </EmptyState>
      ) : (
        summary.currencies.map((c) => (
          <Card key={c.currency} aria-label={`${c.currency} this month`} className="grid grid-cols-1 divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <Stat label="Income" currency={c.currency} value={formatMoney(c.income_minor, c.currency)} />
            <Stat label="Spent" currency={c.currency} value={formatMoney(c.net_expense_minor, c.currency)} note={c.refund_minor ? `after ${formatMoney(c.refund_minor, c.currency)} refunds` : undefined} />
            <Stat label="Net flow" currency={c.currency} value={formatMoney(c.net_flow_minor, c.currency)} negative={c.net_flow_minor < 0} note={c.net_flow_minor < 0 ? "spent more than came in" : undefined} />
          </Card>
        ))
      )}

      {chartCurrency && points.length > 0 && <TrendChart currency={chartCurrency} points={points} />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Top categories">
          {topCategories.length === 0 ? (
            <Empty>No spending yet this month.</Empty>
          ) : (
            <ul className="space-y-3.5">
              {topCategories.map((c) => (
                <li key={`${c.category?.id ?? "none"}-${c.currency}`} className="space-y-1.5">
                  <div className="flex justify-between gap-3">
                    <span className="truncate">{c.category?.name ?? "Uncategorized"}</span>
                    <span className="flex-none tabular-nums">{formatMoney(c.total_minor, c.currency)}</span>
                  </div>
                  <Progress value={Math.abs(c.total_minor) / topMax} label={`${c.category?.name ?? "Uncategorized"} compared with the largest category`} />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Budgets" href="/budgets">
          {activeBudgets.length === 0 ? (
            <Empty>No budgets for this month.</Empty>
          ) : (
            <ul className="space-y-3.5">
              {activeBudgets.map((b) => (
                <li key={b.id} className="space-y-1.5">
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <span>{b.category.name}</span>
                    <span className="text-ink-muted tabular-nums">
                      {formatMoney(b.spent_minor, b.currency)} of {formatMoney(b.limit_minor, b.currency)}
                    </span>
                  </div>
                  <Progress value={b.utilization} over={b.utilization > 1} label={`${b.category.name} budget used`} />
                  {b.utilization > 1 && <p className="text-xs font-medium text-danger">Over by {formatMoney(-b.remaining_minor, b.currency)}</p>}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Recent expenses" href="/expenses">
          {recent.items.length === 0 ? (
            <Empty>No expenses yet.</Empty>
          ) : (
            <ul className="-mx-2">
              {recent.items.map((e) => (
                <li key={e.id}>
                  <Link href={`/expenses/${e.id}`} className="flex items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-surface-hover">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{e.merchant ?? "Expense"}</span>
                      <span className="block text-[13px] text-ink-muted">{formatDate(e.transaction_date)}</span>
                    </span>
                    <span className="flex-none tabular-nums">{formatMoney(e.amount_minor, e.currency)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Upcoming reminders" href="/tasks">
          {reminders.length === 0 ? (
            <Empty>No upcoming reminders.</Empty>
          ) : (
            <ul className="space-y-3.5">
              {reminders.map((r) => (
                <li key={r.id}>
                  <p className="truncate font-medium">{r.title}</p>
                  <p className="text-[13px] text-ink-muted">{r.next_fire_at ? new Date(r.next_fire_at).toLocaleString("en-GB", { timeZone: r.timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </main>
  );
}

function Stat({ label, currency, value, note, negative }: { label: string; currency: string; value: string; note?: string; negative?: boolean }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <p className="text-xs font-medium text-ink-muted">
        {label} <span className="text-ink-subtle">{currency}</span>
      </p>
      <p className={`mt-1 text-2xl font-semibold tracking-[-0.015em] tabular-nums ${negative ? "text-danger" : ""}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-ink-subtle">{note}</p>}
    </div>
  );
}

function Panel({ title, href, children }: { title: string; href?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader
        title={title}
        action={
          href && (
            <Link href={href} className="text-[13px] font-medium text-accent-ink hover:underline">
              View all
            </Link>
          )
        }
      />
      <div className="px-5 pt-3 pb-4">{children}</div>
    </Card>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-ink-subtle">{children}</p>;
}
