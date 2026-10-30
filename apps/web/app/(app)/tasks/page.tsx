import { reminderListSchema, taskListSchema } from "@munshi/contracts";
import { apiGet } from "../../../lib/api";
import { ReminderForm, ReminderRow, TaskForm, TaskRow } from "./task-parts";

export default async function TasksPage() {
  const [tasks, reminders] = await Promise.all([apiGet("/tasks?limit=100", taskListSchema), apiGet("/reminders?status=active&limit=100", reminderListSchema)]);
  const open = tasks.filter((t) => t.status === "open");
  const done = tasks.filter((t) => t.status === "done");

  return (
    <main className="space-y-8">
      <section className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
        <TaskForm />
        {open.length === 0 ? (
          <p className="text-sm text-stone-500">No open tasks.</p>
        ) : (
          <ul className="divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
            {open.map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </ul>
        )}
        {done.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-stone-600">Completed ({done.length})</summary>
            <ul className="mt-2 divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
              {done.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Reminders</h2>
        <p className="text-sm text-stone-600">Sent to you on WhatsApp. If WhatsApp can&apos;t deliver one, it shows up on the Overview page instead.</p>
        <ReminderForm />
        {reminders.length === 0 ? (
          <p className="text-sm text-stone-500">No active reminders.</p>
        ) : (
          <ul className="divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
            {reminders.map((r) => (
              <ReminderRow key={r.id} reminder={r} />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
