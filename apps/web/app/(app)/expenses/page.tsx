import Link from "next/link";
import { Download, Receipt } from "lucide-react";
import { categoryListSchema, expenseSchema, formatMoney, pageSchema } from "@munshi/contracts";
import { Alert, Badge, Button, EmptyState, Input, PageHeader, Select, TD, TH, Table, buttonCls } from "../../../components/ui";
import { API, apiGet } from "../../../lib/api";
import { STATUS_LABEL, formatDate } from "../../../lib/format";

const FILTERS = ["q", "status", "category_id", "from", "to"] as const;
type Filters = Partial<Record<(typeof FILTERS)[number] | "cursor", string>>;

const TONE = { posted: "neutral", pending_review: "warning", void: "neutral" } as const;

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const key of [...FILTERS, "cursor"] as const) if (sp[key]) qs.set(key, sp[key]!);
  qs.set("limit", "25");

  const [page, categories, pending] = await Promise.all([
    apiGet(`/expenses?${qs}`, pageSchema(expenseSchema)),
    apiGet("/categories?kind=expense", categoryListSchema),
    apiGet("/expenses?status=pending_review&limit=1", pageSchema(expenseSchema)),
  ]);

  const nextQs = new URLSearchParams(qs);
  if (page.next_cursor) nextQs.set("cursor", page.next_cursor);
  const filtered = FILTERS.some((k) => sp[k]);

  return (
    <main className="space-y-6">
      <PageHeader
        title="Expenses"
        description="Everything you spent, from WhatsApp messages and receipts."
        actions={
          <a href={`${API}/reports/export.csv?${new URLSearchParams({ type: "expense", ...(sp.from ? { from: sp.from } : {}), ...(sp.to ? { to: sp.to } : {}) })}`} className={buttonCls()}>
            <Download aria-hidden="true" />
            Export CSV
          </a>
        }
      />

      {pending.items.length > 0 && sp.status !== "pending_review" && (
        <Alert
          tone="warning"
          title="Some expenses need your review"
          action={
            <Link href="/expenses?status=pending_review" className={buttonCls("secondary", "sm")}>
              Review
            </Link>
          }
        />
      )}

      <form className="grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))_auto]" method="get">
        <Input name="q" defaultValue={sp.q} placeholder="Search merchant" aria-label="Search merchant" className="col-span-2 lg:col-span-1" />
        <Select name="status" defaultValue={sp.status ?? ""} aria-label="Status">
          <option value="">Any status</option>
          <option value="posted">Posted</option>
          <option value="pending_review">Needs review</option>
        </Select>
        <Select name="category_id" defaultValue={sp.category_id ?? ""} aria-label="Category">
          <option value="">Any category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Input type="date" name="from" defaultValue={sp.from} aria-label="From date" />
        <Input type="date" name="to" defaultValue={sp.to} aria-label="To date" />
        <div className="col-span-2 flex gap-2 lg:col-span-1">
          <Button type="submit">Filter</Button>
          {filtered && (
            <Link href="/expenses" className={buttonCls("ghost")}>
              Clear
            </Link>
          )}
        </div>
      </form>

      {page.items.length === 0 ? (
        <EmptyState icon={Receipt} title={filtered ? "No matching expenses" : "No expenses yet"}>
          {filtered ? "Try other filters, or clear them." : "Send a receipt photo to Munshi on WhatsApp. If your number isn't linked yet, link it in Settings."}
        </EmptyState>
      ) : (
        <Table className="table-fixed">
          <thead>
            <tr className="border-b">
              <TH>Merchant</TH>
              <TH className="hidden w-[22%] text-left md:table-cell">Category</TH>
              <TH className="hidden w-32 text-left md:table-cell">Date</TH>
              <TH className="hidden w-36 text-left md:table-cell">Status</TH>
              <TH className="w-36 text-right">Amount</TH>
            </tr>
          </thead>
          <tbody>
            {page.items.map((e) => (
              <tr key={e.id} className="relative border-b last:border-b-0 hover:bg-surface-hover">
                <TD>
                  <Link href={`/expenses/${e.id}`} className="block truncate font-medium after:absolute after:inset-0">
                    {e.merchant ?? "Expense"}
                  </Link>
                  <span className="block truncate text-[13px] text-ink-muted md:hidden">
                    {formatDate(e.transaction_date)} · {e.category?.name ?? "Uncategorized"}
                  </span>
                  {e.status !== "posted" && (
                    <span className="mt-1 block md:hidden">
                      <Badge tone={TONE[e.status]} dot>
                        {STATUS_LABEL[e.status]}
                      </Badge>
                    </span>
                  )}
                </TD>
                <TD className="hidden truncate text-ink-muted md:table-cell">{e.category?.name ?? "Uncategorized"}</TD>
                <TD className="hidden text-ink-muted md:table-cell">{formatDate(e.transaction_date)}</TD>
                <TD className="hidden md:table-cell">
                  <Badge tone={TONE[e.status]} dot>
                    {STATUS_LABEL[e.status]}
                  </Badge>
                </TD>
                <TD className="text-right font-medium">{formatMoney(e.amount_minor, e.currency)}</TD>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {page.next_cursor && (
        <Link href={`/expenses?${nextQs}`} className={buttonCls()}>
          Next page
        </Link>
      )}
    </main>
  );
}
