"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { Reminder, Task } from "@munshi/contracts";
import { useCloseDialog, useConfirm } from "../../../components/dialog";
import { FormActions, useAction } from "../../../components/forms";
import { Badge, Button, ErrorText, Field, Input, Select } from "../../../components/ui";

/** datetime-local has no zone: it is read in the browser's zone and sent as an exact instant. */
const toInstant = (local: string) => (local ? new Date(local).toISOString() : null);
const fmt = (iso: string, tz?: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function TaskForm() {
  const { busy, error, run } = useAction();
  const close = useCloseDialog();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");

  return (
    <form
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        await run("/tasks", "POST", { title: title.trim(), due_at: toInstant(due) }, close);
      }}
    >
      <div className="col-span-full">
        <Field label="Task">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required />
        </Field>
      </div>
      <Field label="Due (optional)">
        <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
      </Field>
      <FormActions submit="Add task" disabled={busy || !title.trim()} error={error} />
    </form>
  );
}

export function TaskRow({ task }: { task: Task }) {
  const { busy, error, run } = useAction();
  const ask = useConfirm();
  const done = task.status === "done";
  const overdue = !done && task.due_at != null && Date.parse(task.due_at) < Date.now();

  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <input
        type="checkbox"
        aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
        checked={done}
        disabled={busy}
        onChange={() => run(`/tasks/${task.id}`, "PATCH", { version: task.version, status: done ? "open" : "done" })}
        className="size-4 flex-none"
      />
      <div className="min-w-0 flex-1">
        <p className={`truncate ${done ? "text-ink-subtle line-through" : "font-medium"}`}>{task.title}</p>
        {task.due_at && <p className="text-[13px] text-ink-muted">Due {fmt(task.due_at, task.timezone ?? undefined)}</p>}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
      {overdue && (
        <Badge tone="danger" dot>
          Overdue
        </Badge>
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Delete ${task.title}`}
        title="Delete"
        disabled={busy}
        onClick={async () => {
          if (await ask({ title: "Delete this task?", body: "Its reminders will be deleted too.", confirmLabel: "Delete task" })) void run(`/tasks/${task.id}`, "DELETE");
        }}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </li>
  );
}

const REPEAT = [
  ["", "Does not repeat"],
  ["FREQ=DAILY", "Every day"],
  ["FREQ=WEEKLY", "Every week"],
  ["FREQ=MONTHLY", "Every month"],
  ["FREQ=YEARLY", "Every year"],
] as const;

export function ReminderForm() {
  const { busy, error, setError, run } = useAction();
  const close = useCloseDialog();
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [repeat, setRepeat] = useState("");

  return (
    <form
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!when) return setError("Choose when to be reminded.");
        await run("/reminders", "POST", { title: title.trim(), scheduled_at: toInstant(when), recurrence_rule: repeat || null }, close);
      }}
    >
      <div className="col-span-full">
        <Field label="Remind me to">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required />
        </Field>
      </div>
      <Field label="When">
        <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required />
      </Field>
      <Field label="Repeat">
        <Select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
          {REPEAT.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      <FormActions submit="Add reminder" disabled={busy || !title.trim()} error={error} />
    </form>
  );
}

export function ReminderRow({ reminder }: { reminder: Reminder }) {
  const { busy, error, run } = useAction();
  const repeat = REPEAT.find(([v]) => v === reminder.recurrence_rule)?.[1] ?? reminder.recurrence_rule;

  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{reminder.title}</p>
        <p className="text-[13px] text-ink-muted">
          {reminder.next_fire_at ? fmt(reminder.next_fire_at, reminder.timezone) : "No date"}
          {repeat ? ` · ${repeat}` : ""}
        </p>
        {error && <ErrorText>{error}</ErrorText>}
      </div>
      <Button size="sm" aria-label={`Cancel reminder ${reminder.title}`} disabled={busy} onClick={() => run(`/reminders/${reminder.id}`, "DELETE")}>
        Cancel
      </Button>
    </li>
  );
}
