import { ArrowDownLeft, Repeat, Trash2 } from "lucide-react";
import { authUserSchema, categoryListSchema, formatMoney, incomeSchema, pageSchema, recurringListSchema } from "@munshi/contracts";
import { ActionButton } from "../../../components/forms";
import { FormDialog } from "../../../components/dialog";
import { EmptyState, List, PageHeader, SectionHeader, buttonCls } from "../../../components/ui";
import { apiGet } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { IncomeForm } from "./income-form";
import { RecurringForm, RecurringList } from "./recurring";

export default async function IncomePage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { cursor } = await searchParams;
  const [page, categories, me, recurring] = await Promise.all([
    apiGet(`/income?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, pageSchema(incomeSchema)),
    apiGet("/categories?kind=income", categoryListSchema),
    apiGet("/auth/me", authUserSchema),
    apiGet("/recurring", recurringListSchema),
  ]);

  return (
    <main className="space-y-10">
      <section className="space-y-6">
        <PageHeader
          title="Income"
          description="Money you received, from WhatsApp or added here."
          actions={
            <FormDialog label="Add income" title="Add income">
              <IncomeForm categories={categories} defaultCurrency={me.default_currency} />
            </FormDialog>
          }
        />

        {page.items.length === 0 ? (
          <EmptyState icon={ArrowDownLeft} title="No income yet">
            Add it here, or message Munshi: &ldquo;received 250000 from salary&rdquo;.
          </EmptyState>
        ) : (
          <List>
            {page.items.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{i.source ?? "Income"}</p>
                  <p className="text-[13px] text-ink-muted">
                    {formatDate(i.received_on)} · {i.category?.name ?? "Uncategorized"}
                  </p>
                </div>
                <div className="flex flex-none items-center gap-2">
                  <span className="font-medium tabular-nums">{formatMoney(i.amount_minor, i.currency)}</span>
                  <ActionButton
                    path={`/income/${i.id}`}
                    method="DELETE"
                    label={`Delete ${i.source ?? "income"}`}
                    icon={<Trash2 aria-hidden="true" />}
                    confirm={{ title: "Delete this income record?", body: "It will be removed from your records and reports.", confirmLabel: "Delete record" }}
                  />
                </div>
              </li>
            ))}
          </List>
        )}
        {page.next_cursor && (
          <a href={`/income?cursor=${encodeURIComponent(page.next_cursor)}`} className={buttonCls()}>
            Next page
          </a>
        )}
      </section>

      <section className="space-y-4" aria-label="Recurring">
        <SectionHeader
          title="Recurring"
          description="Salary, rent and other regular items are added automatically on their date."
          actions={
            <FormDialog label="Add recurring" title="Add recurring item" variant="secondary">
              <RecurringForm defaultCurrency={me.default_currency} />
            </FormDialog>
          }
        />
        {recurring.length > 0 ? (
          <RecurringList items={recurring} />
        ) : (
          <EmptyState icon={Repeat} title="No recurring items">
            Add one for anything that repeats, like salary or rent.
          </EmptyState>
        )}
      </section>
    </main>
  );
}
