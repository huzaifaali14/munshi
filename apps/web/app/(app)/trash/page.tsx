import { ArrowDownLeft, CheckSquare, FileText, NotebookPen, Receipt, RotateCcw, Trash2, type LucideIcon } from "lucide-react";
import { trashListSchema, type TrashItem } from "@munshi/contracts";
import { apiGet } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { ActionButton } from "../../../components/forms";
import { Badge, EmptyState, List, PageHeader } from "../../../components/ui";

const KIND: Record<TrashItem["kind"], { label: string; icon: LucideIcon }> = {
  expense: { label: "Expense", icon: Receipt },
  income: { label: "Income", icon: ArrowDownLeft },
  note: { label: "Note", icon: NotebookPen },
  task: { label: "Task", icon: CheckSquare },
  document: { label: "Document", icon: FileText },
};

export default async function TrashPage() {
  const { items } = await apiGet("/trash", trashListSchema);
  return (
    <main className="space-y-6">
      <PageHeader title="Trash" description="Things you deleted here or on WhatsApp. They are removed for good 30 days after deletion." />
      {items.length === 0 ? (
        <EmptyState icon={Trash2} title="Trash is empty">
          Deleted expenses, income, notes, tasks and documents stay here for 30 days, so you can bring them back.
        </EmptyState>
      ) : (
        <List>
          {items.map((item) => {
            const { label, icon: Icon } = KIND[item.kind];
            return (
              <li key={`${item.kind}-${item.id}`} className="flex items-center gap-3 px-4 py-3">
                <Icon className="h-4 w-4 flex-none text-ink-muted" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{item.label}</p>
                  <p className="text-xs text-ink-muted">
                    Deleted {formatDate(item.deleted_at.slice(0, 10))} · removed for good {formatDate(item.purge_after.slice(0, 10))}
                  </p>
                </div>
                <Badge>{label}</Badge>
                <ActionButton path={`/trash/${item.kind}/${item.id}/restore`} method="POST" label={`Restore ${item.label}`} icon={<RotateCcw aria-hidden="true" />} />
              </li>
            );
          })}
        </List>
      )}
    </main>
  );
}
