import Link from "next/link";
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
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>

      <Attention messages={failed} inbox={inbox} />

      {summary.pending_review_count > 0 && (
        <Link href="/expenses?status=pending_review" className="block rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100">
          {summary.pending_review_count} expense{summary.pending_review_count > 1 ? "s" : ""} need your review. They aren&apos;t counted below until confirmed.
        </Link>
      )}

      {summary.currencies.length === 0 ? (
        <p className="rounded-md border border-dashed border-stone-300 px-4 py-10 text-center text-sm text-stone-600">
          Nothing recorded this month yet. Send a receipt photo or a message like &ldquo;spent 500 on lunch&rdquo; to Munshi on WhatsApp.
        </p>
      ) : (
        summary.currencies.map((c) => (
          <section key={c.currency} aria-label={`${c.currency} this month`} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label={`Income · ${c.currency}`} value={formatMoney(c.income_minor, c.currency)} />
            <Stat label={`Spent · ${c.currency}`} value={formatMoney(c.net_expense_minor, c.currency)} note={c.refund_minor ? `after ${formatMoney(c.refund_minor, c.currency)} refunds` : undefined} />
            <Stat label={`Net flow · ${c.currency}`} value={formatMoney(c.net_flow_minor, c.currency)} tone={c.net_flow_minor < 0 ? "negative" : "positive"} />
          </section>
        ))
      )}

      {chartCurrency && points.length > 0 && <TrendChart currency={chartCurrency} points={points} />}

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Top categories this month">
          {topCategories.length === 0 ? (
            <Empty>No spending yet.</Empty>
          ) : (
            <ul className="space-y-2.5">
              {topCategories.map((c) => (
                <li key={`${c.category?.id ?? "none"}-${c.currency}`}>
                  <div className="flex justify-between text-sm">
                    <span>{c.category?.name ?? "Uncategorized"}</span>
                    <span className="tabular-nums">{formatMoney(c.total_minor, c.currency)}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded bg-stone-100">
                    <div className="h-1.5 rounded bg-[#2a78d6]" style={{ width: `${Math.max(2, (Math.abs(c.total_minor) / topMax) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Budgets" href="/budgets">
          {activeBudgets.length === 0 ? (
            <Empty>No budgets for this month.</Empty>
          ) : (
            <ul className="space-y-2.5">
              {activeBudgets.map((b) => (
                <li key={b.id}>
                  <div className="flex justify-between text-sm">
                    <span>{b.category.name}</span>
                    <span className={`tabular-nums ${b.utilization > 1 ? "text-red-700" : ""}`}>
                      {formatMoney(b.spent_minor, b.currency)} / {formatMoney(b.limit_minor, b.currency)}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 rounded bg-stone-100">
                    <div className={`h-1.5 rounded ${b.utilization > 1 ? "bg-red-600" : "bg-[#2a78d6]"}`} style={{ width: `${Math.min(100, Math.max(2, b.utilization * 100))}%` }} />
                  </div>
                  {b.utilization > 1 && <p className="mt-0.5 text-xs text-red-700">Over budget by {formatMoney(-b.remaining_minor, b.currency)}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent expenses" href="/expenses">
          {recent.items.length === 0 ? (
            <Empty>No expenses yet.</Empty>
          ) : (
            <ul className="divide-y divide-stone-100">
              {recent.items.map((e) => (
                <li key={e.id}>
                  <Link href={`/expenses/${e.id}`} className="flex justify-between gap-3 py-2 text-sm hover:text-stone-600">
                    <span className="truncate">
                      {e.merchant ?? "Expense"} <span className="text-stone-500">· {formatDate(e.transaction_date)}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">{formatMoney(e.amount_minor, e.currency)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Upcoming reminders" href="/tasks">
          {reminders.length === 0 ? (
            <Empty>No upcoming reminders.</Empty>
          ) : (
            <ul className="divide-y divide-stone-100">
              {reminders.map((r) => (
                <li key={r.id} className="flex justify-between gap-3 py-2 text-sm">
                  <span className="truncate">{r.title}</span>
                  <span className="shrink-0 text-stone-500">{r.next_fire_at ? new Date(r.next_fire_at).toLocaleString("en-GB", { timeZone: r.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </main>
  );
}

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "positive" | "negative" }) {
  return (
    <div className="rounded-md border border-stone-200 bg-white p-4">
      <p className="text-sm text-stone-600">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${tone === "negative" ? "text-red-700" : ""}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-stone-500">{note}</p>}
    </div>
  );
}

function Card({ title, href, children }: { title: string; href?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-md border border-stone-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-medium">{title}</h2>
        {href && (
          <Link href={href} className="text-sm text-stone-600 underline">
            View all
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-stone-500">{children}</p>;
}
