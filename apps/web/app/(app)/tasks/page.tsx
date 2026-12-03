import { Bell, ListTodo } from "lucide-react";
import { reminderListSchema, taskListSchema } from "@munshi/contracts";
import { FormDialog } from "../../../components/dialog";
import { EmptyState, List, PageHeader, SectionHeader } from "../../../components/ui";
import { apiGet } from "../../../lib/api";
import { ReminderForm, ReminderRow, TaskForm, TaskRow } from "./task-parts";

export default async function TasksPage() {
  const [tasks, reminders] = await Promise.all([apiGet("/tasks?limit=100", taskListSchema), apiGet("/reminders?status=active&limit=100", reminderListSchema)]);
  const open = tasks.filter((t) => t.status === "open");
  const done = tasks.filter((t) => t.status === "done");

  return (
    <main className="space-y-10">
      <section className="space-y-6">
        <PageHeader
          title="Tasks"
          description="Things to do, with a due date if they have one."
          actions={
            <FormDialog label="Add task" title="Add task">
              <TaskForm />
            </FormDialog>
          }
        />
        {open.length === 0 ? (
          <EmptyState icon={ListTodo} title="No open tasks">
            Add one here, or message Munshi: &ldquo;add a task to call the bank&rdquo;.
          </EmptyState>
        ) : (
          <List>
            {open.map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </List>
        )}
        {done.length > 0 && (
          <details className="space-y-3">
            <summary className="w-fit text-[13px] font-medium text-ink-muted hover:text-ink">Completed ({done.length})</summary>
            <List>
              {done.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </List>
          </details>
        )}
      </section>

      <section className="space-y-4">
        <SectionHeader
          title="Reminders"
          description="Sent to you on WhatsApp. If WhatsApp can't deliver one, it shows up on the Overview page instead."
          actions={
            <FormDialog label="Add reminder" title="Add reminder" variant="secondary">
              <ReminderForm />
            </FormDialog>
          }
        />
        {reminders.length === 0 ? (
          <EmptyState icon={Bell} title="No active reminders">
            Add one here, or message Munshi: &ldquo;remind me to call mom at 6pm&rdquo;.
          </EmptyState>
        ) : (
          <List>
            {reminders.map((r) => (
              <ReminderRow key={r.id} reminder={r} />
            ))}
          </List>
        )}
      </section>
    </main>
  );
}
